import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import { isId } from "./ids";

export interface AccessTokenPayload {
  sub: string;
}

export interface RefreshTokenPayload {
  sub: string;
  tokenVersion?: number;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
  } as SignOptions);
}

export function signRefreshToken(payload: RefreshTokenPayload): string {
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN,
  } as SignOptions);
}

// A correctly signed token can still name an id Postgres can't look up: cookies
// issued before the move from MongoDB carry ObjectIds. Treat those as invalid,
// so their holders are asked to log in instead of getting a server error.
function withValidSubject<T extends { sub: string }>(payload: T): T {
  if (!isId(payload.sub)) throw new Error("Token subject is not a valid id");
  return payload;
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return withValidSubject(jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload);
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  return withValidSubject(jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload);
}
