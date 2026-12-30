-- pgvector: the "vector" type. Locally a superuser must have created it (README); Neon allows it here.
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateTable
CREATE TABLE "SearchVector" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "taskId" UUID,
    "messageId" UUID,
    "textHash" TEXT NOT NULL,
    "embedding" vector(768) NOT NULL,

    CONSTRAINT "SearchVector_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SearchVector_taskId_key" ON "SearchVector"("taskId");

-- CreateIndex
CREATE UNIQUE INDEX "SearchVector_messageId_key" ON "SearchVector"("messageId");

-- CreateIndex
CREATE INDEX "SearchVector_workspaceId_idx" ON "SearchVector"("workspaceId");

-- AddForeignKey
ALTER TABLE "SearchVector" ADD CONSTRAINT "SearchVector_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchVector" ADD CONSTRAINT "SearchVector_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchVector" ADD CONSTRAINT "SearchVector_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

