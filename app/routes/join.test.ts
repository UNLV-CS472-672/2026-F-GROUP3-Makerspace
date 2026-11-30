import {
  redirect,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "@remix-run/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The account model and the session are mocked: these tests are about the
// sign-up rules, not about Postgres or cookies.
const mocks = vi.hoisted(() => ({
  createUserFromInvite: vi.fn(),
  createUserSession: vi.fn(),
  getUserId: vi.fn(),
}));
vi.mock("~/models/user.server", () => ({
  createUserFromInvite: mocks.createUserFromInvite,
}));
vi.mock("~/session.server", () => ({
  createUserSession: mocks.createUserSession,
  getUserId: mocks.getUserId,
}));

import { action, loader } from "./join";

const signUp = (fields: Record<string, string>) =>
  action({
    request: new Request("http://localhost/join", {
      method: "POST",
      body: new URLSearchParams(fields),
    }),
  } as ActionFunctionArgs);

const valid = { email: "new.staff@unlv.nevada.edu", password: "longenough1" };

const errorsOf = async (res: Response) =>
  ((await res.json()) as { errors: Record<string, string | null> }).errors;

describe("join action", () => {
  beforeEach(() => {
    mocks.createUserFromInvite.mockReset();
    mocks.createUserSession.mockReset();
    mocks.createUserSession.mockImplementation(({ redirectTo }) =>
      redirect(redirectTo),
    );
    mocks.createUserFromInvite.mockResolvedValue({
      status: "created",
      user: { id: "user-1" },
    });
  });

  it("creates an account and signs in an approved email", async () => {
    const res = (await signUp(valid)) as Response;

    expect(res.status).toBe(302);
    expect(mocks.createUserFromInvite).toHaveBeenCalledWith(
      "new.staff@unlv.nevada.edu",
      "longenough1",
    );
    expect(mocks.createUserSession).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        remember: false,
        redirectTo: "/",
      }),
    );
  });

  it("matches approvals case-insensitively and ignores stray spaces", async () => {
    await signUp({ ...valid, email: "  New.Staff@UNLV.nevada.edu " });

    expect(mocks.createUserFromInvite).toHaveBeenCalledWith(
      "new.staff@unlv.nevada.edu",
      "longenough1",
    );
  });

  it("refuses an email a super admin has not approved", async () => {
    mocks.createUserFromInvite.mockResolvedValue({ status: "not-invited" });

    const res = (await signUp(valid)) as Response;

    expect(res.status).toBe(403);
    expect((await errorsOf(res)).email).toMatch(/not been approved/);
    expect(mocks.createUserSession).not.toHaveBeenCalled();
  });

  it("reports an email that already has an account", async () => {
    mocks.createUserFromInvite.mockResolvedValue({ status: "exists" });

    const res = (await signUp(valid)) as Response;

    expect(res.status).toBe(400);
    expect((await errorsOf(res)).email).toMatch(/already exists/);
    expect(mocks.createUserSession).not.toHaveBeenCalled();
  });

  it.each([[""], ["nope"]])("rejects the invalid email %j", async (email) => {
    const res = (await signUp({ ...valid, email })) as Response;

    expect(res.status).toBe(400);
    expect((await errorsOf(res)).email).toBe("Email is invalid");
    expect(mocks.createUserFromInvite).not.toHaveBeenCalled();
  });

  it.each([
    ["", /required/],
    ["short1", /at least 10/],
    ["onlylettershere", /letter and one number/],
    ["12345678901", /letter and one number/],
    [`${"a".repeat(80)}1`, /too long/],
  ])("rejects the password %j", async (password, message) => {
    const res = (await signUp({ ...valid, password })) as Response;

    expect(res.status).toBe(400);
    expect((await errorsOf(res)).password).toMatch(message);
    expect(mocks.createUserFromInvite).not.toHaveBeenCalled();
  });

  it("only follows a redirect that stays on the site", async () => {
    await signUp({ ...valid, redirectTo: "//evil.example.com" });

    expect(mocks.createUserSession).toHaveBeenCalledWith(
      expect.objectContaining({ redirectTo: "/" }),
    );
  });
});

describe("join loader", () => {
  it("sends a signed-in user to the scanner", async () => {
    mocks.getUserId.mockResolvedValue("user-1");

    const res = (await loader({
      request: new Request("http://localhost/join"),
    } as LoaderFunctionArgs)) as Response;

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/");
  });
});
