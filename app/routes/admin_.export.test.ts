import type { LoaderFunctionArgs } from "@remix-run/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  findMany: vi.fn(),
}));
vi.mock("~/session.server", () => ({ getUser: mocks.getUser }));
// The database is mocked; every export source reads through findMany.
vi.mock("~/db.server", () => ({
  prisma: new Proxy(
    {},
    { get: () => ({ findMany: mocks.findMany }) },
  ),
}));

import { loader as pageLoader } from "./admin_.export";
import { loader as csvLoader } from "./admin_.export.csv";

const csvUrl =
  "http://localhost/admin/export/csv?type=access&start=2026-01-01&end=2026-01-02";

const call = (
  loader: (args: LoaderFunctionArgs) => Promise<unknown>,
  url: string,
) => loader({ request: new Request(url) } as LoaderFunctionArgs);

const caught = async (promise: Promise<unknown>) =>
  (await promise.catch((e) => e)) as Response;

const makeUser = (roles: string, mustChangePassword = false) => ({
  id: "user-1",
  email: "a@b.com",
  roles,
  mustChangePassword,
});

beforeEach(() => {
  mocks.getUser.mockReset();
  mocks.findMany.mockReset();
  mocks.findMany.mockResolvedValue([]);
});

describe.each([
  ["export page", () => call(pageLoader, "http://localhost/admin/export")],
  ["csv download", () => call(csvLoader, csvUrl)],
])("%s", (_name, run) => {
  it("lets an admin with their own password in", async () => {
    mocks.getUser.mockResolvedValue(makeUser("admin"));

    const res = await run();
    // The page returns null; the download returns a Response.
    expect(res === null || (res as Response).status === 200).toBe(true);
  });

  it("sends an account with a reset password to change it first", async () => {
    mocks.getUser.mockResolvedValue(makeUser("super admin", true));

    const res = await caught(run() as Promise<unknown>);

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(
      "/change-password?redirectTo=%2Fadmin%2Fexport",
    );
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("still refuses staff, even with a reset password", async () => {
    mocks.getUser.mockResolvedValue(makeUser("staff", true));

    const res = await caught(run() as Promise<unknown>);

    expect(res.status).toBe(403);
  });

  it("still refuses signed-out visitors", async () => {
    mocks.getUser.mockResolvedValue(null);

    const res = await caught(run() as Promise<unknown>);

    expect(res.status).toBe(403);
  });
});
