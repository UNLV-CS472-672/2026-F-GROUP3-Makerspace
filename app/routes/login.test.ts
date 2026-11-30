import { redirect, type ActionFunctionArgs } from "@remix-run/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyLogin: vi.fn(),
  createUserSession: vi.fn(),
  getUserId: vi.fn(),
  adminLogCreate: vi.fn(),
}));
// Every login attempt is recorded in the database; the database is mocked.
vi.mock("~/db.server", () => ({
  prisma: { adminLog: { create: mocks.adminLogCreate } },
}));
vi.mock("~/models/user.server", () => ({ verifyLogin: mocks.verifyLogin }));
vi.mock("~/session.server", () => ({
  createUserSession: mocks.createUserSession,
  getUserId: mocks.getUserId,
}));

import { action } from "./login";

const logIn = (fields: Record<string, string>) =>
  action({
    request: new Request("http://localhost/login", {
      method: "POST",
      body: new URLSearchParams(fields),
    }),
  } as ActionFunctionArgs);

const valid = { email: "staff@unlv.nevada.edu", password: "longenough1" };

describe("login action", () => {
  beforeEach(() => {
    mocks.verifyLogin.mockReset();
    mocks.adminLogCreate.mockReset();
    mocks.adminLogCreate.mockResolvedValue({});
    mocks.createUserSession.mockReset();
    mocks.createUserSession.mockImplementation(({ redirectTo }) =>
      redirect(redirectTo),
    );
    mocks.verifyLogin.mockResolvedValue({ id: "user-1" });
  });

  it("signs in a valid account", async () => {
    const res = (await logIn({ ...valid, redirectTo: "/admin" })) as Response;

    expect(res.status).toBe(302);
    expect(mocks.createUserSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", redirectTo: "/admin" }),
    );
  });

  it("looks the account up by its lowercase email", async () => {
    await logIn({ ...valid, email: "  Staff@UNLV.nevada.edu " });

    expect(mocks.verifyLogin).toHaveBeenCalledWith(
      "staff@unlv.nevada.edu",
      "longenough1",
    );
  });

  it("rejects wrong credentials", async () => {
    mocks.verifyLogin.mockResolvedValue(null);

    const res = (await logIn(valid)) as Response;

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      errors: { email: "Invalid email or password" },
    });
    expect(mocks.createUserSession).not.toHaveBeenCalled();
  });

  it("records successful and failed attempts in the login log", async () => {
    await logIn(valid);
    expect(mocks.adminLogCreate).toHaveBeenLastCalledWith({
      data: { email: valid.email, success: true, userId: "user-1" },
    });

    mocks.verifyLogin.mockResolvedValue(null);
    await logIn(valid);
    expect(mocks.adminLogCreate).toHaveBeenLastCalledWith({
      data: { email: valid.email, success: false, userId: undefined },
    });
  });

  it("rejects an invalid email without checking the password", async () => {
    const res = (await logIn({ ...valid, email: "nope" })) as Response;

    expect(res.status).toBe(400);
    expect(mocks.verifyLogin).not.toHaveBeenCalled();
  });
});
