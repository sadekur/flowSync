import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../config/db";
import type { AuthTokenPurpose } from "../generated/prisma/client";
import { ApiError } from "../middleware/errorHandler";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "../utils/jwt";
import type { LoginInput, RegisterInput, ResetPasswordInput } from "../validators/auth.validators";
import { appUrl, env } from "../config/env";
import { isRateLimited } from "../utils/rateLimit";
import { sendMail } from "../utils/mailer";
import { passwordResetEmail, verifyEmailEmail } from "../utils/emails";
import type { SafeUser } from "../utils/dto";
import { logger } from "../utils/logger";
import { generateEmailedToken, hashToken } from "../utils/tokens";
import { acceptInvite, type JoinedWorkspace } from "./invite.service";

// 12 everywhere real. The test suite registers a few users per test, and
// bcryptjs (pure JS) takes ~0.8 s per hash at 12, so NODE_ENV=test — set only
// by backend/tests/setup/env.ts — uses the minimum cost instead.
const PASSWORD_SALT_ROUNDS = env.NODE_ENV === "test" ? 4 : 12;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
}

export interface AuthResult {
  user: SafeUser;
  tokens: AuthTokens;
}

export interface RegisterResult extends AuthResult {
  /** Set when the account was created through a workspace invite that worked. */
  joinedWorkspace: JoinedWorkspace | null;
  /** Why the invite didn't work, when one was given. The account exists either way. */
  inviteError: string | null;
}

function issueTokens(user: SafeUser): AuthTokens {
  return {
    accessToken: signAccessToken({ sub: user.id }),
    refreshToken: signRefreshToken({ sub: user.id, tokenVersion: user.tokenVersion }),
    csrfToken: crypto.randomBytes(32).toString("hex"),
  };
}

export async function register(input: RegisterInput): Promise<RegisterResult> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw new ApiError(409, "Email already in use");
  }

  const passwordHash = await bcrypt.hash(input.password, PASSWORD_SALT_ROUNDS);
  let user = await prisma.user.create({ data: { name: input.name, email: input.email, passwordHash } });

  // Signing up from an invite link: the invite's token came from the inbox,
  // so accepting it also verifies the address and no verification email is
  // needed. The account is already created, so a failed invite is reported
  // alongside it rather than failing the registration.
  let joinedWorkspace: JoinedWorkspace | null = null;
  let inviteError: string | null = null;
  if (input.inviteToken) {
    try {
      joinedWorkspace = await acceptInvite(input.inviteToken, user.id);
      user = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    } catch (err) {
      inviteError = err instanceof ApiError ? err.message : "The invite couldn't be accepted.";
      if (!(err instanceof ApiError)) logger.error("Accepting an invite at registration failed", err);
    }
  }

  if (!joinedWorkspace) {
    try {
      await sendVerificationEmail(user);
    } catch (err) {
      // The account is created either way; the banner's resend button is the
      // retry.
      logger.error("Verification email failed to send", err);
    }
  }

  return { user, tokens: issueTokens(user), joinedWorkspace, inviteError };
}

export async function login(input: LoginInput): Promise<AuthResult> {
  // The one query that reads the hash. Responses go through toUserDto, which drops it.
  const user = await prisma.user.findUnique({ where: { email: input.email }, omit: { passwordHash: false } });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    throw new ApiError(401, "Invalid email or password");
  }

  return { user, tokens: issueTokens(user) };
}

export async function refresh(refreshToken: string): Promise<AuthResult> {
  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw new ApiError(401, "Invalid or expired refresh token");
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || user.tokenVersion !== (payload.tokenVersion ?? 0)) {
    throw new ApiError(401, "Invalid or expired refresh token");
  }

  return { user, tokens: issueTokens(user) };
}

const RESET_TOKEN_TTL_MINUTES = 30;
// Per email address, checked before the user lookup so the 429 says nothing
// about whether an account exists.
const RESET_REQUEST_LIMIT = 3;
const RESET_REQUEST_WINDOW_SECONDS = 60 * 60;

/**
 * Creates a single-use token for `purpose` and returns the raw value to email.
 * One live token per user and purpose: a new one retires the previous one.
 * Also clears out everyone's expired tokens, since Postgres has no TTL index.
 */
async function issueEmailedToken(userId: string, purpose: AuthTokenPurpose, ttlMs: number): Promise<string> {
  const token = generateEmailedToken();
  await prisma.$transaction([
    prisma.authToken.deleteMany({ where: { OR: [{ userId, purpose }, { expiresAt: { lte: new Date() } }] } }),
    prisma.authToken.create({
      data: { userId, purpose, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlMs) },
    }),
  ]);
  return token;
}

/** Redeems a token and returns its user id, or null. */
async function redeemEmailedToken(token: string, purpose: AuthTokenPurpose): Promise<string | null> {
  const row = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token), purpose, expiresAt: { gt: new Date() } },
  });
  if (!row) return null;
  // The delete decides who wins: of two racing requests, only one removes the row.
  const { count } = await prisma.authToken.deleteMany({ where: { id: row.id } });
  return count === 1 ? row.userId : null;
}

/**
 * Emails a single-use reset link if an account exists. The caller answers the
 * same way either way. (Registration's 409 already reveals whether an email is
 * taken, so this doesn't try to hide the extra time a real send takes.)
 */
export async function requestPasswordReset(email: string): Promise<void> {
  if (await isRateLimited(`ratelimit:password-reset:${email}`, RESET_REQUEST_LIMIT, RESET_REQUEST_WINDOW_SECONDS)) {
    throw new ApiError(429, "Too many reset requests for this email. Try again in an hour.");
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return;
  if (!appUrl) {
    logger.error("Password reset requested but no APP_URL is configured, so no link can be built");
    return;
  }

  const token = await issueEmailedToken(user.id, "password_reset", RESET_TOKEN_TTL_MINUTES * 60_000);

  // In the URL fragment, not the query: browsers never send a fragment to any
  // server, so the token stays out of request logs and Referer headers.
  const url = `${appUrl}/reset-password#token=${token}`;
  try {
    await sendMail(passwordResetEmail(user.email, user.name, url, RESET_TOKEN_TTL_MINUTES));
  } catch (err) {
    // Same answer to the caller as a success; the failure is for the logs.
    logger.error("Password reset email failed to send", err);
  }
}

/** Returns the id of the user whose password was reset. */
export async function resetPassword(input: ResetPasswordInput): Promise<string> {
  const userId = await redeemEmailedToken(input.token, "password_reset");
  if (!userId) {
    throw new ApiError(400, "This reset link is invalid or has expired. Request a new one.");
  }

  const passwordHash = await bcrypt.hash(input.password, PASSWORD_SALT_ROUNDS);
  // Bumping tokenVersion signs out every other session: their refresh tokens
  // stop working (access tokens still live out their ~15 min).
  await prisma.user.update({ where: { id: userId }, data: { passwordHash, tokenVersion: { increment: 1 } } });
  // Somebody else may have made an AI access key while they were in the account.
  await prisma.mcpKey.deleteMany({ where: { userId } });
  // The link reached the inbox, which is all verification proves.
  await markEmailVerified(userId);
  return userId;
}

const VERIFY_TOKEN_TTL_HOURS = 24;
// Per user. Checked after "already verified", which only the account itself
// can see.
const VERIFY_RESEND_LIMIT = 3;
const VERIFY_RESEND_WINDOW_SECONDS = 60 * 60;

/** Emails a fresh verification link, retiring any earlier one. Throws if it can't be sent. */
async function sendVerificationEmail(user: SafeUser): Promise<void> {
  if (!appUrl) throw new Error("No APP_URL is configured, so no verification link can be built");
  const token = await issueEmailedToken(user.id, "email_verification", VERIFY_TOKEN_TTL_HOURS * 3_600_000);
  // In the fragment, as with reset links. The page also waits for a click
  // before redeeming it, so a mail scanner that opens (and even runs) the
  // link can't verify an address on its owner's behalf.
  const url = `${appUrl}/verify-email#token=${token}`;
  await sendMail(verifyEmailEmail(user.email, user.name, url, VERIFY_TOKEN_TTL_HOURS));
}

/** Sets emailVerifiedAt, keeping the first time if it's already set. */
async function markEmailVerified(userId: string): Promise<void> {
  await prisma.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
}

export async function resendVerificationEmail(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new ApiError(401, "User no longer exists");
  if (user.emailVerifiedAt) throw new ApiError(400, "Your email is already verified.");
  if (await isRateLimited(`ratelimit:verify-email:${user.id}`, VERIFY_RESEND_LIMIT, VERIFY_RESEND_WINDOW_SECONDS)) {
    throw new ApiError(429, "Too many emails sent. Try again in an hour.");
  }

  try {
    await sendVerificationEmail(user);
  } catch (err) {
    logger.error("Verification email failed to send", err);
    throw new ApiError(503, "We couldn't send the email just now. Try again in a few minutes.");
  }
}

export async function verifyEmail(token: string): Promise<void> {
  const userId = await redeemEmailedToken(token, "email_verification");
  if (!userId) {
    throw new ApiError(400, "This verification link is invalid or has expired. Log in to get a new one.");
  }
  await markEmailVerified(userId);
}

export async function getProfile(userId: string): Promise<SafeUser> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new ApiError(401, "User no longer exists");
  }

  return user;
}
