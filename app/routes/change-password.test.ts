import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  verifyLogin: vi.fn(),
  setUserPassword: vi.fn(),
}));
vi.mock("~/session.server", () => ({ getUser: mocks.getUser }));
vi.mock("~/models/user.server", () => ({
  verifyLogin: mocks.verifyLogin,
  setUserPassword: mocks.setUserPassword,
}));

import { action, loader } from "./change-password";

const user = {
  id: "user-1",
  email: "staff@unlv.nevada.edu",
  mustChangePassword: false,
};

const submit = (fields: Record<string, string>) =>
  action({
    request: new Request("http://localhost/change-password", {
      method: "POST",
      body: new URLSearchParams(fields),
    }),
  } as ActionFunctionArgs);

const valid = {
  currentPassword: "Old-password-1",
  newPassword: "Brand-new-pass-2",
  confirmPassword: "Brand-new-pass-2",
};

const errorsOf = async (res: unknown) =>
  ((await (res as Response).json()) as { errors: Record<string, string> })
    .errors;

describe("change password", () => {
  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.verifyLogin.mockReset();
    mocks.setUserPassword.mockReset();
    mocks.getUser.mockResolvedValue(user);
    mocks.verifyLogin.mockResolvedValue({ id: "user-1" });
    mocks.setUserPassword.mockResolvedValue({});
  });

  describe("loader", () => {
    const load = () =>
      loader({
        request: new Request("http://localhost/change-password"),
      } as LoaderFunctionArgs);

    it("sends signed-out visitors to log in first", async () => {
      mocks.getUser.mockResolvedValue(null);

      await expect(load()).rejects.toMatchObject({ status: 302 });
    });

    it("says whether a reset password must be replaced", async () => {
      mocks.getUser.mockResolvedValue({ ...user, mustChangePassword: true });
      const res = await load();

      expect(await res.json()).toEqual({ mustChange: true });
    });
  });

  describe("action", () => {
    it("refuses signed-out posts", async () => {
      mocks.getUser.mockResolvedValue(null);

      await expect(submit(valid)).rejects.toMatchObject({ status: 302 });
      expect(mocks.setUserPassword).not.toHaveBeenCalled();
    });

    it("sets the new password for the signed-in user and clears the flag", async () => {
      const res = await submit(valid);

      expect(mocks.verifyLogin).toHaveBeenCalledWith(
        "staff@unlv.nevada.edu",
        "Old-password-1",
      );
      expect(mocks.setUserPassword).toHaveBeenCalledWith(
        "user-1",
        "Brand-new-pass-2",
        false,
      );
      expect((res as Response).status).toBe(302);
      expect((res as Response).headers.get("Location")).toBe("/admin");
    });

    it("only follows a redirect that stays on the site", async () => {
      const res = (await submit({
        ...valid,
        redirectTo: "//evil.example.com",
      })) as Response;

      expect(res.headers.get("Location")).toBe("/admin");
    });

    it("rejects a wrong current password", async () => {
      mocks.verifyLogin.mockResolvedValue(null);
      const res = await submit(valid);

      expect((res as Response).status).toBe(400);
      expect((await errorsOf(res)).currentPassword).toMatch(/incorrect/);
      expect(mocks.setUserPassword).not.toHaveBeenCalled();
    });

    it("requires the current password", async () => {
      const res = await submit({ ...valid, currentPassword: "" });

      expect((await errorsOf(res)).currentPassword).toMatch(/required/);
      expect(mocks.verifyLogin).not.toHaveBeenCalled();
      expect(mocks.setUserPassword).not.toHaveBeenCalled();
    });

    it.each([
      ["short1", /at least 10/],
      ["onlyletterspassword", /letter and one number/],
      [`${"a".repeat(80)}1`, /too long/],
    ])("rejects the weak new password %j", async (newPassword, message) => {
      const res = await submit({
        ...valid,
        newPassword,
        confirmPassword: newPassword,
      });

      expect((await errorsOf(res)).newPassword).toMatch(message);
      expect(mocks.setUserPassword).not.toHaveBeenCalled();
    });

    it("rejects a new password that matches the current one", async () => {
      const res = await submit({
        ...valid,
        newPassword: valid.currentPassword,
        confirmPassword: valid.currentPassword,
      });

      expect((await errorsOf(res)).newPassword).toMatch(/different/);
      expect(mocks.setUserPassword).not.toHaveBeenCalled();
    });

    it("rejects a confirmation that does not match", async () => {
      const res = await submit({
        ...valid,
        confirmPassword: "Something-else-3",
      });

      expect((await errorsOf(res)).confirmPassword).toMatch(/do not match/);
      expect(mocks.setUserPassword).not.toHaveBeenCalled();
    });

    it("keeps spaces in the password as typed", async () => {
      await submit({
        ...valid,
        newPassword: "  spaced out pass 1  ",
        confirmPassword: "  spaced out pass 1  ",
      });

      expect(mocks.setUserPassword).toHaveBeenCalledWith(
        "user-1",
        "  spaced out pass 1  ",
        false,
      );
    });
  });
});
