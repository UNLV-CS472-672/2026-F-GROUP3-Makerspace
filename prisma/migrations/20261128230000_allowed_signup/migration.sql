-- CreateTable
CREATE TABLE "AllowedSignup" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "invitedByEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AllowedSignup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AllowedSignup_email_key" ON "AllowedSignup"("email");
