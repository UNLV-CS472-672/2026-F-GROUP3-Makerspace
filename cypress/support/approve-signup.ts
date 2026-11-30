// Use this to approve an email for sign-up, the same thing a super admin does
// on the admin page. /join only creates accounts for approved emails.
// Examples:
//   npx tsx ./cypress/support/approve-signup.ts username@example.com

import { installGlobals } from "@remix-run/node";

import { prisma } from "~/db.server";

installGlobals();

async function approveSignup(email: string) {
  if (!email) {
    throw new Error("email required to approve a sign-up");
  }

  if (!email.endsWith("@example.com")) {
    throw new Error("All test emails must end in @example.com");
  }

  // Approvals are stored lowercase, matching what /join looks up.
  const approved = email.toLowerCase();

  try {
    await prisma.allowedSignup.upsert({
      where: { email: approved },
      update: {},
      create: { email: approved, invitedByEmail: "cypress@example.com" },
    });
  } finally {
    await prisma.$disconnect();
  }
}

approveSignup(process.argv[2]);
