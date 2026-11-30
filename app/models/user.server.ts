import type { Password, User } from "@prisma/client";
import bcrypt from "bcryptjs";

import { prisma } from "~/db.server";

export type { User } from "@prisma/client";

export async function getUserById(id: User["id"]) {
  return prisma.user.findUnique({ where: { id } });
}

export async function getUserByEmail(email: User["email"]) {
  return prisma.user.findUnique({ where: { email } });
}

export async function createUser(email: User["email"], password: string) {
  const hashedPassword = await bcrypt.hash(password, 10);

  return prisma.user.create({
    data: {
      email,
      password: {
        create: {
          hash: hashedPassword,
        },
      },
    },
  });
}

// Sign-up is invite-only: an account is created only if a super admin has put
// this email on the allow-list, and the invite is consumed in the same
// transaction. If creating the account fails, the delete rolls back too, so an
// invite is never lost and can never be used twice.
export async function createUserFromInvite(
  email: User["email"],
  password: string,
) {
  const hashedPassword = await bcrypt.hash(password, 10);

  try {
    return await prisma.$transaction(async (tx) => {
      const consumed = await tx.allowedSignup.deleteMany({ where: { email } });
      if (consumed.count === 0) return { status: "not-invited" as const };

      const user = await tx.user.create({
        data: { email, password: { create: { hash: hashedPassword } } },
      });
      return { status: "created" as const, user };
    });
  } catch (error) {
    // P2002 = unique violation: an account with this email already exists.
    if ((error as { code?: unknown }).code === "P2002") {
      return { status: "exists" as const };
    }
    throw error;
  }
}

export async function deleteUserByEmail(email: User["email"]) {
  return prisma.user.delete({ where: { email } });
}

export async function verifyLogin(
  email: User["email"],
  password: Password["hash"],
) {
  const userWithPassword = await prisma.user.findUnique({
    where: { email },
    include: {
      password: true,
    },
  });

  if (!userWithPassword || !userWithPassword.password) {
    return null;
  }

  const isValid = await bcrypt.compare(
    password,
    userWithPassword.password.hash,
  );

  if (!isValid) {
    return null;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { password: _password, ...userWithoutPassword } = userWithPassword;

  return userWithoutPassword;
}

// Sets an account's password in one step. `mustChangePassword` is true when a
// super admin chose it (the person must pick their own at next use) and false
// when the owner chose it. Creates the password row if the account somehow has
// none. Throws Prisma P2025 if the account does not exist.
export async function setUserPassword(
  userId: User["id"],
  password: string,
  mustChangePassword: boolean,
) {
  const hash = await bcrypt.hash(password, 10);

  return prisma.user.update({
    where: { id: userId },
    data: {
      mustChangePassword,
      password: { upsert: { create: { hash }, update: { hash } } },
    },
  });
}
