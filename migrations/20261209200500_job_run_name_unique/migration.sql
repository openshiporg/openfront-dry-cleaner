-- One row per job name: the row is the lease that stops two runs overlapping.
-- DropIndex
DROP INDEX "JobRun_name_idx";

-- CreateIndex
CREATE UNIQUE INDEX "JobRun_name_key" ON "JobRun"("name");
