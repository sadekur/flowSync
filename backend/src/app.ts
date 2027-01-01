// Pulls in the req.userId / req.workspace / … augmentation for anything that
// type-checks from an entry file (Vercel's builder starts at vercel.ts and
// would never see a .d.ts nothing imports).
/// <reference path="./types/express.d.ts" />
import express, { type Express } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./config/env";
import { healthRouter } from "./routes/health.routes";
import { authRouter } from "./routes/auth.routes";
import { workspaceRouter } from "./routes/workspace.routes";
import { projectRouter } from "./routes/project.routes";
import { taskRouter } from "./routes/task.routes";
import { messageRouter } from "./routes/message.routes";
import { notificationRouter } from "./routes/notification.routes";
import { inviteRouter } from "./routes/invite.routes";
import { agentRouter } from "./routes/agent.routes";
import { mcpRouter } from "./routes/mcp.routes";
import { notFound } from "./middleware/notFound";
import { errorHandler } from "./middleware/errorHandler";

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: "same-site" },
    }),
  );

  app.use(
    cors({
      // false = no cross-origin access at all (same-origin deploys).
      origin: env.CORS_ORIGIN ?? false,
      credentials: true,
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));

  app.use("/api", healthRouter);
  app.use("/api", authRouter);
  app.use("/api", workspaceRouter);
  app.use("/api", projectRouter);
  app.use("/api", taskRouter);
  app.use("/api", messageRouter);
  app.use("/api", notificationRouter);
  app.use("/api", inviteRouter);
  app.use("/api", agentRouter);
  app.use("/api", mcpRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
