-- DropForeignKey
ALTER TABLE "MachineUsageLog" DROP CONSTRAINT "MachineUsageLog_machineId_fkey";

-- AddForeignKey
ALTER TABLE "MachineUsageLog" ADD CONSTRAINT "MachineUsageLog_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
