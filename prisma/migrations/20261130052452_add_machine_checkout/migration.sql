-- CreateTable
CREATE TABLE "MachineCheckout" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "checkedOutAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkedInAt" TIMESTAMP(3),

    CONSTRAINT "MachineCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MachineCheckout_studentId_idx" ON "MachineCheckout"("studentId");

-- CreateIndex
CREATE INDEX "MachineCheckout_machineId_idx" ON "MachineCheckout"("machineId");

-- AddForeignKey
ALTER TABLE "MachineCheckout" ADD CONSTRAINT "MachineCheckout_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MachineCheckout" ADD CONSTRAINT "MachineCheckout_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prevent multiple active checkouts for the same machine.
-- A checkout is active while checkedInAt is NULL.
CREATE UNIQUE INDEX "MachineCheckout_one_active_per_machine"
ON "MachineCheckout" ("machineId")
WHERE "checkedInAt" IS NULL;