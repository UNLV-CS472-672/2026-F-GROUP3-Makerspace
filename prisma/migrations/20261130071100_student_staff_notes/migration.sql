-- CreateTable
CREATE TABLE "StudentStaffNote" (
    "studentId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "requiresReview" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StudentStaffNote_pkey" PRIMARY KEY ("studentId")
);

-- AddForeignKey
ALTER TABLE "StudentStaffNote" ADD CONSTRAINT "StudentStaffNote_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
