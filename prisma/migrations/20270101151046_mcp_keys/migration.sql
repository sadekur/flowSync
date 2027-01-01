-- CreateTable
CREATE TABLE "McpKey" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "keyHash" TEXT NOT NULL,
    "timeZone" VARCHAR(64) NOT NULL,
    "lastUsedAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "McpKey_keyHash_key" ON "McpKey"("keyHash");

-- CreateIndex
CREATE INDEX "McpKey_workspaceId_userId_idx" ON "McpKey"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "McpKey_expiresAt_idx" ON "McpKey"("expiresAt");

-- AddForeignKey
ALTER TABLE "McpKey" ADD CONSTRAINT "McpKey_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

