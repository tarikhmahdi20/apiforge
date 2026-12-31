-- AlterTable
ALTER TABLE "Collection" ADD COLUMN     "auth" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "postScript" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "preScript" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "CollectionFolder" ADD COLUMN     "auth" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "postScript" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "preScript" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "TestRun" ADD COLUMN     "collectionId" TEXT,
ADD COLUMN     "scheduleId" TEXT;

-- CreateTable
CREATE TABLE "Schedule" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cron" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "collectionId" TEXT,
    "suiteId" TEXT,
    "environmentId" TEXT,
    "options" JSONB NOT NULL DEFAULT '{}',
    "webhookUrl" TEXT NOT NULL DEFAULT '',
    "notifyOn" TEXT NOT NULL DEFAULT 'failure',
    "keepRuns" INTEGER NOT NULL DEFAULT 100,
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PermissionPlan" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "requestIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "identities" JSONB NOT NULL DEFAULT '[]',
    "expected" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermissionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Schedule_enabled_nextRunAt_idx" ON "Schedule"("enabled", "nextRunAt");

-- CreateIndex
CREATE INDEX "Schedule_workspaceId_idx" ON "Schedule"("workspaceId");

-- CreateIndex
CREATE INDEX "PermissionPlan_workspaceId_idx" ON "PermissionPlan"("workspaceId");

-- CreateIndex
CREATE INDEX "TestRun_scheduleId_createdAt_idx" ON "TestRun"("scheduleId", "createdAt");

-- AddForeignKey
ALTER TABLE "TestRun" ADD CONSTRAINT "TestRun_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionPlan" ADD CONSTRAINT "PermissionPlan_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

