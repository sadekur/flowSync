-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "agentReplyToId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "Message_agentReplyToId_key" ON "Message"("agentReplyToId");

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_agentReplyToId_fkey" FOREIGN KEY ("agentReplyToId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

