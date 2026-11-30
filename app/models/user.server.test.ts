import { beforeEach, describe, expect, it, vi } from "vitest";

// The database is mocked; the transaction callback runs against the same mock.
const db = vi.hoisted(() => ({
  allowedSignup: { deleteMany: vi.fn() },
  user: { create: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("~/db.server", () => ({ prisma: db }));

import { createUserFromInvite, setUserPassword } from "./user.server";

describe("createUserFromInvite", () => {
  beforeEach(() => {
    db.allowedSignup.deleteMany.mockReset();
    db.user.create.mockReset();
    db.$transaction.mockReset();
    db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) =>
      run(db),
    );
    db.allowedSignup.deleteMany.mockResolvedValue({ count: 1 });
    db.user.create.mockResolvedValue({ id: "user-1", email: "a@b.com" });
  });

  it("uses up the invite and creates the account", async () => {
    const result = await createUserFromInvite("a@b.com", "longenough1");

    expect(result).toMatchObject({
      status: "created",
      user: { id: "user-1" },
    });
    expect(db.allowedSignup.deleteMany).toHaveBeenCalledWith({
      where: { email: "a@b.com" },
    });
    // Roles are left to the database default ("staff"); sign-up never picks one.
    expect(db.user.create.mock.calls[0][0].data).not.toHaveProperty("roles");
  });

  it("stores a hash, never the password itself", async () => {
    await createUserFromInvite("a@b.com", "longenough1");

    const { hash } = db.user.create.mock.calls[0][0].data.password.create;
    expect(hash).not.toBe("longenough1");
    expect(hash).toMatch(/^\$2[aby]\$/);
  });

  it("creates nothing when the email was not approved", async () => {
    db.allowedSignup.deleteMany.mockResolvedValue({ count: 0 });

    expect(await createUserFromInvite("a@b.com", "longenough1")).toEqual({
      status: "not-invited",
    });
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it("reports an email that already has an account", async () => {
    db.user.create.mockRejectedValue({ code: "P2002" });

    expect(await createUserFromInvite("a@b.com", "longenough1")).toEqual({
      status: "exists",
    });
  });

  it("rethrows unexpected database errors", async () => {
    db.user.create.mockRejectedValue(new Error("db down"));

    await expect(
      createUserFromInvite("a@b.com", "longenough1"),
    ).rejects.toThrow("db down");
  });
});

describe("setUserPassword", () => {
  beforeEach(() => {
    db.user.update.mockReset();
    db.user.update.mockResolvedValue({});
  });

  const callOf = () =>
    db.user.update.mock.calls[0][0] as {
      where: { id: string };
      data: {
        mustChangePassword: boolean;
        password: {
          upsert: { create: { hash: string }; update: { hash: string } };
        };
      };
    };

  it("stores only a hash, for an existing or a missing password row", async () => {
    await setUserPassword("user-1", "Temporary-pass-123", true);

    const { where, data } = callOf();
    expect(where).toEqual({ id: "user-1" });
    expect(data.password.upsert.update.hash).toBe(
      data.password.upsert.create.hash,
    );
    expect(data.password.upsert.update.hash).not.toContain(
      "Temporary-pass-123",
    );
    expect(data.password.upsert.update.hash).toMatch(/^\$2[aby]\$/);
  });

  it.each([[true], [false]])(
    "records whether the person must change it: %s",
    async (mustChange) => {
      await setUserPassword("user-1", "Temporary-pass-123", mustChange);

      expect(callOf().data.mustChangePassword).toBe(mustChange);
    },
  );

  it("passes database errors on to the caller", async () => {
    db.user.update.mockRejectedValue({ code: "P2025" });

    await expect(
      setUserPassword("gone", "Temporary-pass-123", true),
    ).rejects.toEqual({ code: "P2025" });
  });
});
