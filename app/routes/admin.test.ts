import {
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "@remix-run/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as sessionModule from "~/session.server";

/* AI Usage: Claude AI was used to help write tests that mocked
            the database and session, and to generate test cases for form data
            validation and database interactions.
*/
vi.hoisted(() => {
  process.env.SESSION_SECRET ??= "test-secret";
});

// The whole database is mocked, so these tests never touch a real Postgres.
const db = vi.hoisted(() => ({
  student: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
  machine: {
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  certification: {
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  machineCategory: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
  },
  machineRequirement: { create: vi.fn() },
  studentCertification: { create: vi.fn(), delete: vi.fn() },
  user: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  allowedSignup: { findMany: vi.fn(), create: vi.fn(), delete: vi.fn() },
  adminAuditLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("~/db.server", () => ({ prisma: db }));

import { action, loader } from "./admin";

interface MockUser {
  id: string;
  email: string;
  roles: string;
  mustChangePassword: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const makeUser = (overrides: Partial<MockUser> = {}): MockUser => ({
  id: "user-1",
  email: "test@example.com",
  roles: "",
  mustChangePassword: false,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const allWrites = [
  db.student.create,
  db.student.update,
  db.student.updateMany,
  db.student.delete,
  db.machine.create,
  db.machine.update,
  db.machine.delete,
  db.certification.create,
  db.certification.update,
  db.certification.delete,
  db.machineCategory.create,
  db.machineRequirement.create,
  db.studentCertification.create,
  db.studentCertification.delete,
  db.user.update,
  db.user.delete,
  db.allowedSignup.create,
  db.allowedSignup.delete,
];

// Reset every mock explicitly (instead of relying on restoreAllMocks, whose
// behaviour for vi.fn() differs between Vitest versions), then set defaults.
beforeEach(() => {
  vi.restoreAllMocks();
  for (const model of Object.values(db)) {
    if (typeof model === "function") continue;
    for (const fn of Object.values(model)) fn.mockReset();
  }
  // The transaction callback just runs against the same mocked database.
  db.$transaction.mockReset();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) =>
    run(db),
  );

  db.student.findMany.mockResolvedValue([]);
  db.machine.findMany.mockResolvedValue([]);
  db.certification.findMany.mockResolvedValue([]);
  db.machineCategory.findMany.mockResolvedValue([]);

  db.student.create.mockResolvedValue({});
  db.student.update.mockResolvedValue({});
  db.student.updateMany.mockResolvedValue({ count: 1 });
  db.student.findUnique.mockResolvedValue({
    id: "s1",
    name: "Maria Sanchez",
    rebelCardId: null,
  });
  // No scan-number clashes unless a test says so.
  db.student.findFirst.mockResolvedValue(null);
  db.machine.update.mockResolvedValue({});
  db.certification.update.mockResolvedValue({});
  db.studentCertification.create.mockResolvedValue({});
  db.studentCertification.delete.mockResolvedValue({});
  db.machine.create.mockResolvedValue({});
  db.certification.create.mockResolvedValue({});
  db.machineCategory.findFirst.mockResolvedValue(null);
  db.machineCategory.aggregate.mockResolvedValue({ _max: { sortOrder: 3 } });
  db.machineCategory.create.mockResolvedValue({ id: "cat-new" });
  db.machineRequirement.create.mockResolvedValue({});
  db.student.delete.mockResolvedValue({});
  db.machine.delete.mockResolvedValue({});
  db.certification.delete.mockResolvedValue({});

  db.user.findMany.mockResolvedValue([]);
  // No existing account unless a test says so.
  db.user.findUnique.mockResolvedValue(null);
  db.user.update.mockResolvedValue({});
  db.user.delete.mockResolvedValue({});
  db.allowedSignup.findMany.mockResolvedValue([]);
  db.allowedSignup.create.mockResolvedValue({});
  db.allowedSignup.delete.mockResolvedValue({});
  db.adminAuditLog.create.mockResolvedValue({});
});

describe("admin loader", () => {
  it("redirects unauthenticated users to login", async () => {
    // unauthenticated user is handled before the role check
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(null);

    const request = new Request("http://localhost/admin");
    // requireStaff throws the redirect, so catch it to inspect the response
    const thrown = (await loader({ request } as LoaderFunctionArgs).catch(
      (e) => e,
    )) as Response;

    expect(thrown).toBeInstanceOf(Response);
    expect(thrown.status).toBe(302);
    expect(thrown.headers.get("Location")).toBe("/login?redirectTo=%2Fadmin");
    expect(db.student.findMany).not.toHaveBeenCalled();
  });

  it("throws a 403 when a user has no role", async () => {
    // empty or missing role must be denied
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({
        id: "user-2",
        email: "norole@example.com",
        roles: "",
      }),
    );

    const request = new Request("http://localhost/admin");

    await expect(
      loader({ request } as LoaderFunctionArgs),
    ).rejects.toMatchObject({
      status: 403,
    });
    expect(db.student.findMany).not.toHaveBeenCalled();
    expect(db.machine.findMany).not.toHaveBeenCalled();
  });

  it("allows staff users to view the admin page", async () => {
    // staff is allowed
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({
        id: "user-3",
        email: "staff@example.com",
        roles: "staff",
      }),
    );

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    expect(result).not.toBeInstanceOf(Response);

    if (!(result instanceof Response)) {
      expect(result).toMatchObject({
        success: true,
        user: {
          id: "user-3",
          email: "staff@example.com",
          roles: "staff",
        },
      });
    }
  });

  it("returns the student roster for staff users", async () => {
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({ id: "user-7", email: "staff2@example.com", roles: "staff" }),
    );
    db.student.findMany.mockResolvedValue([
      {
        id: "s1",
        name: "Maria Sanchez",
        nsheId: "2001234567",
        rebelCardId: "1001234567",
        email: "m.sanchez@unlv.nevada.edu",
        certifications: [
          { certification: { id: "c1", name: "Laser Safety" } },
          { certification: { id: "c2", name: "Welding" } },
        ],
      },
    ]);

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    expect(result).toMatchObject({
      students: [
        {
          id: "s1",
          name: "Maria Sanchez",
          nshe: "2001234567",
          rebel: "1001234567",
          email: "m.sanchez@unlv.nevada.edu",
          certs: 2,
          held: [
            { id: "c1", name: "Laser Safety" },
            { id: "c2", name: "Welding" },
          ],
        },
      ],
    });
  });

  it("returns an empty RebelCard value for students without a card", async () => {
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({ id: "user-8", email: "staff3@example.com", roles: "staff" }),
    );
    db.student.findMany.mockResolvedValue([
      {
        id: "s2",
        name: "No Card",
        nsheId: "2007770001",
        rebelCardId: null,
        email: "no.card@unlv.nevada.edu",
        certifications: [],
      },
    ]);

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    expect(result).toMatchObject({
      students: [{ id: "s2", rebel: "", certs: 0, held: [] }],
    });
  });

  it("returns an empty email value for students without an email", async () => {
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({ id: "user-8", email: "staff3@example.com", roles: "staff" }),
    );
    db.student.findMany.mockResolvedValue([
      {
        id: "s3",
        name: "No Email",
        nsheId: "2007770002",
        rebelCardId: null,
        email: null,
        certifications: [],
      },
    ]);

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    // The page searches and prints this value, so it must never be null.
    expect(result).toMatchObject({
      students: [{ id: "s3", email: "", certs: 0 }],
    });
  });

  it("returns machines, certifications and categories", async () => {
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({ roles: "staff" }),
    );
    db.machine.findMany.mockResolvedValue([
      {
        id: "m1",
        name: "Prusa MK4",
        isActive: true,
        categoryId: "cat-1",
        category: { name: "3D Printing" },
        requirements: [
          { certification: { name: "Safety B" } },
          { certification: { name: "Safety A" } },
        ],
      },
      {
        id: "m2",
        name: "Bandsaw",
        isActive: false,
        categoryId: "cat-2",
        category: { name: "Woodworking" },
        requirements: [],
      },
    ]);
    db.certification.findMany.mockResolvedValue([
      {
        id: "c1",
        name: "Safety A",
        description: null,
        _count: { students: 4, requiredBy: 2 },
      },
    ]);
    db.machineCategory.findMany.mockResolvedValue([
      { id: "cat-1", name: "3D Printing" },
    ]);

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    expect(result).toMatchObject({
      machines: [
        {
          id: "m1",
          name: "Prusa MK4",
          category: "3D Printing",
          categoryId: "cat-1",
          active: true,
          requires: ["Safety A", "Safety B"],
        },
        { id: "m2", categoryId: "cat-2", active: false, requires: [] },
      ],
      certifications: [
        {
          id: "c1",
          name: "Safety A",
          description: "",
          students: 4,
          machines: 2,
        },
      ],
      categories: [{ id: "cat-1", name: "3D Printing" }],
    });
  });

  it.each([
    ["staff", false],
    ["admin", true],
    ["super admin", true],
  ])("sets canDelete for %s to %s", async (roles, canDelete) => {
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(makeUser({ roles }));

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    expect(result).toMatchObject({ canDelete });
  });

  it("allows admin users to view the admin page", async () => {
    // admin is allowed
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({
        id: "user-4",
        email: "admin@example.com",
        roles: "admin",
      }),
    );

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    expect(result).not.toBeInstanceOf(Response);

    if (!(result instanceof Response)) {
      expect(result).toMatchObject({
        success: true,
        user: {
          id: "user-4",
          email: "admin@example.com",
          roles: "admin",
        },
      });
    }
  });

  it("allows super admin users to view the admin page", async () => {
    // super admin is allowed
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({
        id: "user-5",
        email: "superadmin@example.com",
        roles: "super admin",
      }),
    );

    const request = new Request("http://localhost/admin");
    const result = await loader({ request } as LoaderFunctionArgs);

    expect(result).not.toBeInstanceOf(Response);

    if (!(result instanceof Response)) {
      expect(result).toMatchObject({
        success: true,
        user: {
          id: "user-5",
          email: "superadmin@example.com",
          roles: "super admin",
        },
      });
    }
  });

  it("throws a 403 for non-authorized roles", async () => {
    // non-authorized role is denied; student is not a role in this schema
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({
        id: "user-6",
        email: "guest@example.com",
        roles: "guest",
      }),
    );

    const request = new Request("http://localhost/admin");

    await expect(
      loader({ request } as LoaderFunctionArgs),
    ).rejects.toMatchObject({
      status: 403,
    });
  });
});

interface UpdateCall {
  where: { id: string };
  data: {
    mustChangePassword: boolean;
    password: {
      upsert: { create: { hash: string }; update: { hash: string } };
    };
  };
}

describe("admin action", () => {
  interface ActionBody {
    ok: string | null;
    errors: Record<string, string>;
    overwrite: { name: string; currentCard: string } | null;
    target: string | null;
  }

  const postForm = (fields: Record<string, string>) =>
    new Request("http://localhost/admin", {
      method: "POST",
      body: new URLSearchParams(fields),
    });

  const run = async (fields: Record<string, string>) =>
    (await action({
      request: postForm(fields),
    } as ActionFunctionArgs)) as Response;

  const bodyOf = async (res: Response) => (await res.json()) as ActionBody;

  const asStaff = () =>
    vi
      .spyOn(sessionModule, "getUser")
      .mockResolvedValue(makeUser({ roles: "staff" }));

  const expectNoWrites = () => {
    for (const write of allWrites) expect(write).not.toHaveBeenCalled();
  };

  const forms: Record<string, Record<string, string>> = {
    "add-student": {
      intent: "add-student",
      fullName: "  Jane Smith ",
      nsheId: "2001112223",
      rebelCardId: "1001112223",
      studentEmail: "Jane.Smith@UNLV.nevada.edu",
    },
    "link-card": {
      intent: "link-card",
      linkNsheId: "2001112223",
      newRebelCardId: "21234567890123",
    },
    "add-machine": {
      intent: "add-machine",
      machineName: "Prusa MK4",
      machineCategoryId: "cat-1",
      newCategoryName: "",
    },
    "add-cert": {
      intent: "add-cert",
      certName: "Laser Safety",
      certDescription: "",
    },
    "link-requirement": {
      intent: "link-requirement",
      requirementMachineId: "m1",
      requirementCertId: "c1",
    },
    "delete-student": { intent: "delete-student", id: "x1" },
    "delete-machine": { intent: "delete-machine", id: "x1" },
    "delete-cert": { intent: "delete-cert", id: "x1" },
    "edit-student": {
      intent: "edit-student",
      id: "s1",
      editFullName: "  Maria Sanchez-Ruiz ",
      editNsheId: "2001234567",
      editStudentEmail: "Maria.Sanchez@UNLV.nevada.edu",
    },
    "edit-machine": {
      intent: "edit-machine",
      id: "m1",
      editMachineName: "Prusa MK4S",
      editMachineCategoryId: "cat-1",
      editMachineActive: "on",
    },
    "edit-cert": {
      intent: "edit-cert",
      id: "c1",
      editCertName: "Laser Safety II",
      editCertDescription: "",
    },
    "award-cert": {
      intent: "award-cert",
      studentId: "s1",
      awardCertId: "c1",
    },
    "revoke-cert": {
      intent: "revoke-cert",
      studentId: "s1",
      revokeCertId: "c1",
    },
    "invite-signup": {
      intent: "invite-signup",
      inviteEmail: "  New.Staff@UNLV.nevada.edu ",
    },
    "remove-invite": { intent: "remove-invite", id: "inv1" },
    "set-role": { intent: "set-role", userId: "user-9", role: "admin" },
    "remove-account": { intent: "remove-account", userId: "user-9" },
    "reset-password": {
      intent: "reset-password",
      userId: "user-9",
      newPassword: "Temporary-pass-123",
    },
  };

  describe("access control", () => {
    it.each(Object.keys(forms))("rejects signed-out posts: %s", async (key) => {
      vi.spyOn(sessionModule, "getUser").mockResolvedValue(null);

      await expect(run(forms[key])).rejects.toMatchObject({ status: 302 });
      expectNoWrites();
    });

    it.each(Object.keys(forms))(
      "rejects users without an allowed role: %s",
      async (key) => {
        vi.spyOn(sessionModule, "getUser").mockResolvedValue(
          makeUser({ roles: "guest" }),
        );

        await expect(run(forms[key])).rejects.toMatchObject({ status: 403 });
        expectNoWrites();
      },
    );

    it("rejects an unknown intent", async () => {
      asStaff();
      const res = await run({ intent: "drop-everything" });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("form");
      expectNoWrites();
    });
  });

  describe("add student", () => {
    it("returns field errors for bad input", async () => {
      asStaff();
      const res = await run({ ...forms["add-student"], nsheId: "123" });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("nsheId");
      expectNoWrites();
    });

    it("creates the student with trimmed, lowercased values", async () => {
      asStaff();
      const res = await run(forms["add-student"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "add-student" });
      expect(db.student.create).toHaveBeenCalledWith({
        data: {
          name: "Jane Smith",
          nsheId: "2001112223",
          rebelCardId: "1001112223",
          email: "jane.smith@unlv.nevada.edu",
        },
      });
    });

    it("creates a student without a RebelCard ID (stored as null)", async () => {
      asStaff();
      const res = await run({ ...forms["add-student"], rebelCardId: "" });

      expect(await bodyOf(res)).toMatchObject({ ok: "add-student" });
      expect(db.student.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ rebelCardId: null }),
      });
    });

    it.each([[""], ["   "]])(
      "creates a student without an email (%j stored as null)",
      async (studentEmail) => {
        asStaff();
        const res = await run({ ...forms["add-student"], studentEmail });

        expect(await bodyOf(res)).toMatchObject({ ok: "add-student" });
        // Never "": an empty string would collide on the unique email column.
        expect(db.student.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ email: null }),
        });
      },
    );

    it("still rejects an email that is typed but malformed", async () => {
      asStaff();
      const res = await run({ ...forms["add-student"], studentEmail: "nope" });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("studentEmail");
      expectNoWrites();
    });

    it("accepts a 14-digit library barcode as the card", async () => {
      asStaff();
      await run({ ...forms["add-student"], rebelCardId: "21234567890123" });

      expect(db.student.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ rebelCardId: "21234567890123" }),
      });
    });

    it("rejects a card containing non-digits", async () => {
      asStaff();
      const res = await run({ ...forms["add-student"], rebelCardId: "12ab" });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("rebelCardId");
      expectNoWrites();
    });

    it("rejects a name that is too long", async () => {
      asStaff();
      const res = await run({
        ...forms["add-student"],
        fullName: "x".repeat(101),
      });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("fullName");
      expectNoWrites();
    });

    it.each([
      ["nsheId", "nsheId"],
      ["rebelCardId", "rebelCardId"],
      ["email", "studentEmail"],
    ])("reports a duplicate %s on the right field", async (column, field) => {
      asStaff();
      db.student.create.mockRejectedValue({
        code: "P2002",
        meta: { target: [column] },
      });
      const res = await run(forms["add-student"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors[field]).toMatch(/already exists/);
    });

    it("rethrows unexpected database errors", async () => {
      asStaff();
      db.student.create.mockRejectedValue(new Error("db down"));

      await expect(run(forms["add-student"])).rejects.toThrow("db down");
    });
  });

  describe("link card", () => {
    const withExistingCard = () =>
      db.student.findUnique.mockResolvedValue({
        name: "Maria Sanchez",
        rebelCardId: "1001234567",
      });

    it("links a card to a student who has none", async () => {
      asStaff();
      const res = await run(forms["link-card"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "link-card" });
      expect(db.student.updateMany).toHaveBeenCalledWith({
        where: { nsheId: "2001112223", rebelCardId: null },
        data: { rebelCardId: "21234567890123" },
      });
    });

    it("returns field errors for bad input", async () => {
      asStaff();
      const res = await run({
        ...forms["link-card"],
        linkNsheId: "12",
        newRebelCardId: "abc",
      });

      expect(res.status).toBe(400);
      const { errors } = await bodyOf(res);
      expect(errors).toHaveProperty("linkNsheId");
      expect(errors).toHaveProperty("newRebelCardId");
      expectNoWrites();
    });

    it("rejects linking when no student has that NSHE ID", async () => {
      asStaff();
      db.student.findUnique.mockResolvedValue(null);
      const res = await run(forms["link-card"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.linkNsheId).toMatch(/No student/);
      expectNoWrites();
    });

    it("asks for confirmation before replacing an existing card", async () => {
      asStaff();
      withExistingCard();
      const res = await run(forms["link-card"]);

      expect(res.status).toBe(409);
      expect(await bodyOf(res)).toMatchObject({
        ok: null,
        overwrite: { name: "Maria Sanchez", currentCard: "1001234567" },
      });
      expectNoWrites();
    });

    it("replaces the card once the exact old card is confirmed", async () => {
      asStaff();
      withExistingCard();
      const res = await run({
        ...forms["link-card"],
        confirmOverwrite: "1001234567",
      });

      expect(await bodyOf(res)).toMatchObject({ ok: "link-card" });
      expect(db.student.updateMany).toHaveBeenCalledTimes(1);
      // Only replaces the exact card the staff member confirmed.
      expect(db.student.updateMany).toHaveBeenCalledWith({
        where: { nsheId: "2001112223", rebelCardId: "1001234567" },
        data: { rebelCardId: "21234567890123" },
      });
    });

    it("does not overwrite a card another staff member changed meanwhile", async () => {
      asStaff();
      withExistingCard();
      // The conditional update matches nothing: the card is no longer the
      // value this staff member saw and confirmed.
      db.student.updateMany.mockResolvedValue({ count: 0 });
      const res = await run({
        ...forms["link-card"],
        confirmOverwrite: "1001234567",
      });

      expect(res.status).toBe(400);
      const body = await bodyOf(res);
      expect(body.ok).toBeNull();
      expect(body.errors.newRebelCardId).toMatch(/changed by someone else/);
    });

    it("does not accept a confirmation for a different card", async () => {
      asStaff();
      withExistingCard();
      const res = await run({
        ...forms["link-card"],
        confirmOverwrite: "9999999999",
      });

      expect(res.status).toBe(409);
      expectNoWrites();
    });

    it("rejects linking the card the student already has", async () => {
      asStaff();
      db.student.findUnique.mockResolvedValue({
        name: "Maria Sanchez",
        rebelCardId: "21234567890123",
      });
      const res = await run(forms["link-card"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("newRebelCardId");
      expectNoWrites();
    });

    it("rejects a card that is already assigned to another student", async () => {
      asStaff();
      db.student.updateMany.mockRejectedValue({
        code: "P2002",
        meta: { target: ["rebelCardId"] },
      });
      const res = await run(forms["link-card"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.newRebelCardId).toMatch(
        /already assigned/,
      );
    });

    it("rethrows unexpected database errors", async () => {
      asStaff();
      db.student.updateMany.mockRejectedValue(new Error("db down"));

      await expect(run(forms["link-card"])).rejects.toThrow("db down");
    });
  });

  describe("add machine", () => {
    it("creates a machine in an existing category", async () => {
      asStaff();
      const res = await run(forms["add-machine"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "add-machine" });
      expect(db.machine.create).toHaveBeenCalledWith({
        data: { name: "Prusa MK4", categoryId: "cat-1" },
      });
      expect(db.machineCategory.create).not.toHaveBeenCalled();
    });

    it("requires a category from the list or a new one", async () => {
      asStaff();
      const res = await run({ ...forms["add-machine"], machineCategoryId: "" });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("machineCategoryId");
      expectNoWrites();
    });

    it("requires a machine name", async () => {
      asStaff();
      const res = await run({ ...forms["add-machine"], machineName: "  " });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("machineName");
      expectNoWrites();
    });

    it("creates a new category (next sort order) and uses it", async () => {
      asStaff();
      const res = await run({
        ...forms["add-machine"],
        machineCategoryId: "",
        newCategoryName: "  Woodworking ",
      });

      expect(await bodyOf(res)).toMatchObject({ ok: "add-machine" });
      expect(db.machineCategory.create).toHaveBeenCalledWith({
        data: { name: "Woodworking", sortOrder: 4 },
        select: { id: true },
      });
      expect(db.machine.create).toHaveBeenCalledWith({
        data: { name: "Prusa MK4", categoryId: "cat-new" },
      });
    });

    it("prefers a typed category over the dropdown", async () => {
      asStaff();
      await run({ ...forms["add-machine"], newCategoryName: "Woodworking" });

      expect(db.machine.create).toHaveBeenCalledWith({
        data: { name: "Prusa MK4", categoryId: "cat-new" },
      });
    });

    it("reuses an existing category when the typed name matches ignoring case", async () => {
      asStaff();
      db.machineCategory.findFirst.mockResolvedValue({ id: "cat-existing" });
      await run({
        ...forms["add-machine"],
        machineCategoryId: "",
        newCategoryName: "laser cutting",
      });

      expect(db.machineCategory.findFirst).toHaveBeenCalledWith({
        where: { name: { equals: "laser cutting", mode: "insensitive" } },
        select: { id: true },
      });
      expect(db.machineCategory.create).not.toHaveBeenCalled();
      expect(db.machine.create).toHaveBeenCalledWith({
        data: { name: "Prusa MK4", categoryId: "cat-existing" },
      });
    });

    it("reports a category created at the same moment by someone else", async () => {
      asStaff();
      db.machineCategory.create.mockRejectedValue({
        code: "P2002",
        meta: { target: ["name"] },
      });
      const res = await run({
        ...forms["add-machine"],
        machineCategoryId: "",
        newCategoryName: "Woodworking",
      });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("newCategoryName");
      expect(db.machine.create).not.toHaveBeenCalled();
    });

    it("reports a duplicate machine name", async () => {
      asStaff();
      db.machine.create.mockRejectedValue({
        code: "P2002",
        meta: { target: ["name"] },
      });
      const res = await run(forms["add-machine"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.machineName).toMatch(/already exists/);
    });

    it("creates the new category and the machine in one transaction", async () => {
      asStaff();
      // Give the transaction its own client so we can tell its writes apart
      // from writes made outside it.
      const tx = {
        machineCategory: {
          findFirst: vi.fn().mockResolvedValue(null),
          aggregate: vi.fn().mockResolvedValue({ _max: { sortOrder: 3 } }),
          create: vi.fn().mockResolvedValue({ id: "cat-new" }),
        },
        machine: { create: vi.fn().mockResolvedValue({}) },
      };
      db.$transaction.mockImplementation(
        (run: (client: typeof tx) => unknown) => run(tx),
      );

      await run({
        ...forms["add-machine"],
        machineCategoryId: "",
        newCategoryName: "Woodworking",
      });

      expect(db.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.machineCategory.create).toHaveBeenCalledTimes(1);
      expect(tx.machine.create).toHaveBeenCalledTimes(1);
      expect(db.machineCategory.create).not.toHaveBeenCalled();
      expect(db.machine.create).not.toHaveBeenCalled();
    });

    it("rolls the new category back when the machine name is a duplicate", async () => {
      asStaff();
      db.machine.create.mockRejectedValue({
        code: "P2002",
        meta: { target: ["name"] },
      });
      // A real transaction rolls back when its callback throws; the mock
      // lets that rejection propagate the same way.
      let rolledBack = false;
      db.$transaction.mockImplementation(
        async (run: (client: typeof db) => unknown) => {
          try {
            return await run(db);
          } catch (error) {
            rolledBack = true;
            throw error;
          }
        },
      );

      const res = await run({
        ...forms["add-machine"],
        machineCategoryId: "",
        newCategoryName: "Woodworking",
      });

      expect(db.machineCategory.create).toHaveBeenCalledTimes(1);
      expect(rolledBack).toBe(true);
      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.machineName).toMatch(/already exists/);
    });

    it("reports a category that no longer exists", async () => {
      asStaff();
      db.machine.create.mockRejectedValue({ code: "P2003" });
      const res = await run(forms["add-machine"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("machineCategoryId");
    });
  });

  describe("add certification", () => {
    it("creates a certification, storing a blank description as null", async () => {
      asStaff();
      const res = await run(forms["add-cert"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "add-cert" });
      expect(db.certification.create).toHaveBeenCalledWith({
        data: { name: "Laser Safety", description: null },
      });
    });

    it("stores a trimmed description", async () => {
      asStaff();
      await run({ ...forms["add-cert"], certDescription: "  Basics  " });

      expect(db.certification.create).toHaveBeenCalledWith({
        data: { name: "Laser Safety", description: "Basics" },
      });
    });

    it("requires a name", async () => {
      asStaff();
      const res = await run({ ...forms["add-cert"], certName: "" });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("certName");
      expectNoWrites();
    });

    it("rejects a description that is too long", async () => {
      asStaff();
      const res = await run({
        ...forms["add-cert"],
        certDescription: "x".repeat(501),
      });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("certDescription");
      expectNoWrites();
    });

    it("reports a duplicate certification name", async () => {
      asStaff();
      db.certification.create.mockRejectedValue({
        code: "P2002",
        meta: { target: ["name"] },
      });
      const res = await run(forms["add-cert"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.certName).toMatch(/already exists/);
    });
  });

  // The scanner looks a scan up as a card number first, then as an NSHE ID, so
  // a card number must never equal a different student's NSHE ID.
  describe("scan-number clashes", () => {
    it("rejects a new student whose card is another student's NSHE ID", async () => {
      asStaff();
      db.student.findFirst.mockResolvedValueOnce({ id: "other" });
      const res = await run({
        ...forms["add-student"],
        rebelCardId: "2009999999",
      });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.rebelCardId).toMatch(/NSHE ID/);
      expectNoWrites();
    });

    it("rejects a new student whose NSHE ID is another student's card", async () => {
      asStaff();
      // first lookup (card vs NSHE) finds nothing, second (NSHE vs card) hits
      db.student.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: "other" });
      const res = await run(forms["add-student"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.nsheId).toMatch(/RebelCard/);
      expectNoWrites();
    });

    it("allows a card equal to the student's own NSHE ID", async () => {
      asStaff();
      const res = await run({
        ...forms["add-student"],
        nsheId: "2001112223",
        rebelCardId: "2001112223",
      });

      expect(await bodyOf(res)).toMatchObject({ ok: "add-student" });
      // only the "NSHE ID vs other cards" lookup runs for a self-card
      expect(db.student.findFirst).toHaveBeenCalledTimes(1);
    });

    it("rejects linking a card that is another student's NSHE ID", async () => {
      asStaff();
      db.student.findFirst.mockResolvedValue({ id: "other" });
      const res = await run(forms["link-card"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.newRebelCardId).toMatch(/NSHE ID/);
      expect(db.student.findFirst).toHaveBeenCalledWith({
        where: { nsheId: "21234567890123", NOT: { id: "s1" } },
        select: { id: true },
      });
      expectNoWrites();
    });
  });

  describe("edit student", () => {
    it("saves trimmed, lowercased values without touching the card", async () => {
      asStaff();
      const res = await run(forms["edit-student"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "edit-student" });
      expect(db.student.update).toHaveBeenCalledWith({
        where: { id: "s1" },
        data: {
          name: "Maria Sanchez-Ruiz",
          nsheId: "2001234567",
          email: "maria.sanchez@unlv.nevada.edu",
        },
      });
    });

    it.each([[""], ["   "]])(
      "clears the email when the field is left blank (%j stored as null)",
      async (editStudentEmail) => {
        asStaff();
        const res = await run({ ...forms["edit-student"], editStudentEmail });

        expect(await bodyOf(res)).toMatchObject({ ok: "edit-student" });
        expect(db.student.update).toHaveBeenCalledWith({
          where: { id: "s1" },
          data: expect.objectContaining({ email: null }),
        });
      },
    );

    it("returns errors against the edited row for bad input", async () => {
      asStaff();
      const res = await run({
        ...forms["edit-student"],
        editFullName: "",
        editNsheId: "12",
        editStudentEmail: "nope",
      });

      expect(res.status).toBe(400);
      const body = await bodyOf(res);
      expect(body.target).toBe("s1");
      expect(body.errors).toHaveProperty("editFullName");
      expect(body.errors).toHaveProperty("editNsheId");
      expect(body.errors).toHaveProperty("editStudentEmail");
      expectNoWrites();
    });

    it("rejects an NSHE ID that matches another student's card", async () => {
      asStaff();
      db.student.findFirst.mockResolvedValue({ id: "other" });
      const res = await run(forms["edit-student"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("editNsheId");
      expectNoWrites();
    });

    it.each([
      ["nsheId", "editNsheId"],
      ["email", "editStudentEmail"],
    ])("reports a duplicate %s on the right field", async (column, field) => {
      asStaff();
      db.student.update.mockRejectedValue({
        code: "P2002",
        meta: { target: [column] },
      });
      const res = await run(forms["edit-student"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors[field]).toMatch(/already exists/);
    });

    it("reports a student that was deleted meanwhile", async () => {
      asStaff();
      db.student.update.mockRejectedValue({ code: "P2025" });
      const res = await run(forms["edit-student"]);

      expect(res.status).toBe(400);
      expect(await bodyOf(res)).toMatchObject({
        target: "s1",
        errors: { manage: expect.stringMatching(/no longer exists/) },
      });
    });
  });

  describe("edit machine", () => {
    it("saves the name, category and active flag", async () => {
      asStaff();
      const res = await run(forms["edit-machine"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "edit-machine" });
      expect(db.machine.update).toHaveBeenCalledWith({
        where: { id: "m1" },
        data: { name: "Prusa MK4S", categoryId: "cat-1", isActive: true },
      });
    });

    it("treats a missing checkbox as inactive", async () => {
      asStaff();
      // A browser sends nothing for an unchecked checkbox.
      const unchecked = { ...forms["edit-machine"] };
      delete unchecked.editMachineActive;
      await run(unchecked);

      expect(db.machine.update).toHaveBeenCalledWith({
        where: { id: "m1" },
        data: expect.objectContaining({ isActive: false }),
      });
    });

    it("requires a name and a category", async () => {
      asStaff();
      const res = await run({
        ...forms["edit-machine"],
        editMachineName: "",
        editMachineCategoryId: "",
      });

      expect(res.status).toBe(400);
      const { errors } = await bodyOf(res);
      expect(errors).toHaveProperty("editMachineName");
      expect(errors).toHaveProperty("editMachineCategoryId");
      expectNoWrites();
    });

    it("reports a duplicate name, a missing category and a missing machine", async () => {
      asStaff();

      db.machine.update.mockRejectedValueOnce({ code: "P2002" });
      let body = await bodyOf(await run(forms["edit-machine"]));
      expect(body.errors.editMachineName).toMatch(/already exists/);

      db.machine.update.mockRejectedValueOnce({ code: "P2003" });
      body = await bodyOf(await run(forms["edit-machine"]));
      expect(body.errors).toHaveProperty("editMachineCategoryId");

      db.machine.update.mockRejectedValueOnce({ code: "P2025" });
      body = await bodyOf(await run(forms["edit-machine"]));
      expect(body.errors).toHaveProperty("manage");
    });
  });

  describe("edit certification", () => {
    it("saves the name, storing a blank description as null", async () => {
      asStaff();
      const res = await run(forms["edit-cert"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "edit-cert" });
      expect(db.certification.update).toHaveBeenCalledWith({
        where: { id: "c1" },
        data: { name: "Laser Safety II", description: null },
      });
    });

    it("requires a name", async () => {
      asStaff();
      const res = await run({ ...forms["edit-cert"], editCertName: " " });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("editCertName");
      expectNoWrites();
    });

    it("reports a duplicate name and a missing certification", async () => {
      asStaff();

      db.certification.update.mockRejectedValueOnce({ code: "P2002" });
      let body = await bodyOf(await run(forms["edit-cert"]));
      expect(body.errors.editCertName).toMatch(/already exists/);

      db.certification.update.mockRejectedValueOnce({ code: "P2025" });
      body = await bodyOf(await run(forms["edit-cert"]));
      expect(body.errors).toHaveProperty("manage");
    });
  });

  describe("award and remove a student's certification", () => {
    it("awards the certification and records who awarded it", async () => {
      asStaff();
      const res = await run(forms["award-cert"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "award-cert" });
      expect(db.studentCertification.create).toHaveBeenCalledWith({
        data: {
          studentId: "s1",
          certificationId: "c1",
          awardedById: "user-1",
        },
      });
    });

    it("requires a certification to be chosen", async () => {
      asStaff();
      const res = await run({ ...forms["award-cert"], awardCertId: "" });

      expect(res.status).toBe(400);
      expect(await bodyOf(res)).toMatchObject({
        target: "s1",
        errors: { awardCertId: expect.any(String) },
      });
      expectNoWrites();
    });

    it("reports a certification the student already holds", async () => {
      asStaff();
      db.studentCertification.create.mockRejectedValue({
        code: "P2002",
        meta: { target: ["studentId", "certificationId"] },
      });
      const res = await run(forms["award-cert"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.awardCertId).toMatch(/already has/);
    });

    it("reports a student or certification deleted meanwhile", async () => {
      asStaff();
      db.studentCertification.create.mockRejectedValue({ code: "P2003" });
      const res = await run(forms["award-cert"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("manage");
    });

    it("removes a certification using the student/certification key", async () => {
      asStaff();
      const res = await run(forms["revoke-cert"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "revoke-cert" });
      expect(db.studentCertification.delete).toHaveBeenCalledWith({
        where: {
          studentId_certificationId: { studentId: "s1", certificationId: "c1" },
        },
      });
    });

    it("treats an already-removed certification as success", async () => {
      asStaff();
      db.studentCertification.delete.mockRejectedValue({ code: "P2025" });
      const res = await run(forms["revoke-cert"]);

      expect(res.status).toBe(200);
      expect(await bodyOf(res)).toMatchObject({ ok: "revoke-cert" });
    });

    it("rejects removing without both ids", async () => {
      asStaff();
      const res = await run({ ...forms["revoke-cert"], revokeCertId: "" });

      expect(res.status).toBe(400);
      expectNoWrites();
    });
  });

  describe("delete", () => {
    const deletes = [
      ["delete-student", db.student.delete],
      ["delete-machine", db.machine.delete],
      ["delete-cert", db.certification.delete],
    ] as const;

    const asRole = (roles: string) =>
      vi.spyOn(sessionModule, "getUser").mockResolvedValue(makeUser({ roles }));

    it.each(deletes)("forbids staff from %s", async (intent, remove) => {
      asRole("staff");

      await expect(run(forms[intent])).rejects.toMatchObject({ status: 403 });
      expect(remove).not.toHaveBeenCalled();
    });

    it.each(deletes)("lets an admin %s", async (intent, remove) => {
      asRole("admin");
      const res = await run(forms[intent]);

      expect(await bodyOf(res)).toMatchObject({ ok: intent });
      expect(remove).toHaveBeenCalledWith({ where: { id: "x1" } });
    });

    it.each(deletes)("lets a super admin %s", async (intent, remove) => {
      asRole("super admin");
      const res = await run(forms[intent]);

      expect(await bodyOf(res)).toMatchObject({ ok: intent });
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it.each(deletes)("rejects %s without an id", async (intent, remove) => {
      asRole("admin");
      const res = await run({ intent, id: "  " });

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("delete");
      expect(remove).not.toHaveBeenCalled();
    });

    it.each(deletes)(
      "treats an already-deleted row as success for %s",
      async (intent, remove) => {
        asRole("admin");
        remove.mockRejectedValue({ code: "P2025" });
        const res = await run(forms[intent]);

        expect(res.status).toBe(200);
        expect(await bodyOf(res)).toMatchObject({ ok: intent });
      },
    );

    it.each(deletes)(
      "rethrows unexpected database errors for %s",
      async (intent, remove) => {
        asRole("admin");
        remove.mockRejectedValue(new Error("db down"));

        await expect(run(forms[intent])).rejects.toThrow("db down");
      },
    );
  });

  describe("link certification to machine", () => {
    it("creates the requirement", async () => {
      asStaff();
      const res = await run(forms["link-requirement"]);

      expect(await bodyOf(res)).toMatchObject({ ok: "link-requirement" });
      expect(db.machineRequirement.create).toHaveBeenCalledWith({
        data: { machineId: "m1", certificationId: "c1" },
      });
    });

    it("requires both a machine and a certification", async () => {
      asStaff();
      const res = await run({
        intent: "link-requirement",
        requirementMachineId: "",
        requirementCertId: "",
      });

      expect(res.status).toBe(400);
      const { errors } = await bodyOf(res);
      expect(errors).toHaveProperty("requirementMachineId");
      expect(errors).toHaveProperty("requirementCertId");
      expectNoWrites();
    });

    it("reports a requirement that already exists", async () => {
      asStaff();
      db.machineRequirement.create.mockRejectedValue({
        code: "P2002",
        meta: { target: ["machineId", "certificationId"] },
      });
      const res = await run(forms["link-requirement"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors.requirementCertId).toMatch(
        /already requires/,
      );
    });

    it("reports a machine or certification that no longer exists", async () => {
      asStaff();
      db.machineRequirement.create.mockRejectedValue({ code: "P2003" });
      const res = await run(forms["link-requirement"]);

      expect(res.status).toBe(400);
      expect((await bodyOf(res)).errors).toHaveProperty("requirementMachineId");
    });
  });

  describe("account management (super admin only)", () => {
    const asRole = (roles: string) =>
      vi
        .spyOn(sessionModule, "getUser")
        .mockResolvedValue(
          makeUser({ id: "boss-1", email: "boss@example.com", roles }),
        );

    const accountIntents = [
      "invite-signup",
      "remove-invite",
      "set-role",
      "remove-account",
      "reset-password",
    ];

    describe.each(["staff", "admin"])("as %s", (role) => {
      it.each(accountIntents)("forbids %s", async (intent) => {
        asRole(role);

        await expect(run(forms[intent])).rejects.toMatchObject({
          status: 403,
        });
        expectNoWrites();
      });
    });

    describe("approving a sign-up", () => {
      it("stores the email trimmed and lowercase, with who approved it", async () => {
        asRole("super admin");
        const res = await run(forms["invite-signup"]);

        expect(await bodyOf(res)).toMatchObject({ ok: "invite-signup" });
        expect(db.allowedSignup.create).toHaveBeenCalledWith({
          data: {
            email: "new.staff@unlv.nevada.edu",
            invitedByEmail: "boss@example.com",
          },
        });
      });

      it.each([[""], ["not-an-email"], ["a@"]])(
        "rejects the invalid email %j",
        async (inviteEmail) => {
          asRole("super admin");
          const res = await run({ intent: "invite-signup", inviteEmail });

          expect(res.status).toBe(400);
          expect((await bodyOf(res)).errors).toHaveProperty("inviteEmail");
          expect(db.allowedSignup.create).not.toHaveBeenCalled();
        },
      );

      it("rejects an overly long email", async () => {
        asRole("super admin");
        const res = await run({
          intent: "invite-signup",
          inviteEmail: `${"a".repeat(250)}@x.com`,
        });

        expect(res.status).toBe(400);
        expect((await bodyOf(res)).errors.inviteEmail).toMatch(/254/);
        expect(db.allowedSignup.create).not.toHaveBeenCalled();
      });

      it("rejects an email that already has an account", async () => {
        asRole("super admin");
        db.user.findUnique.mockResolvedValue({ id: "user-9" });
        const res = await run(forms["invite-signup"]);

        expect(res.status).toBe(400);
        expect((await bodyOf(res)).errors.inviteEmail).toMatch(
          /already has an account/,
        );
        expect(db.user.findUnique).toHaveBeenCalledWith({
          where: { email: "new.staff@unlv.nevada.edu" },
          select: { id: true },
        });
        expect(db.allowedSignup.create).not.toHaveBeenCalled();
      });

      it("reports an email that is already approved", async () => {
        asRole("super admin");
        db.allowedSignup.create.mockRejectedValue({ code: "P2002" });
        const res = await run(forms["invite-signup"]);

        expect(res.status).toBe(400);
        expect((await bodyOf(res)).errors.inviteEmail).toMatch(
          /already approved/,
        );
      });

      it("rethrows unexpected database errors", async () => {
        asRole("super admin");
        db.allowedSignup.create.mockRejectedValue(new Error("db down"));

        await expect(run(forms["invite-signup"])).rejects.toThrow("db down");
      });
    });

    describe("removing an approval", () => {
      it("deletes the approval", async () => {
        asRole("super admin");
        const res = await run(forms["remove-invite"]);

        expect(await bodyOf(res)).toMatchObject({ ok: "remove-invite" });
        expect(db.allowedSignup.delete).toHaveBeenCalledWith({
          where: { id: "inv1" },
        });
      });

      it("rejects a request without an id", async () => {
        asRole("super admin");
        const res = await run({ intent: "remove-invite", id: " " });

        expect(res.status).toBe(400);
        expect((await bodyOf(res)).errors).toHaveProperty("invite");
        expect(db.allowedSignup.delete).not.toHaveBeenCalled();
      });

      it("treats an approval that is already gone as success", async () => {
        asRole("super admin");
        db.allowedSignup.delete.mockRejectedValue({ code: "P2025" });
        const res = await run(forms["remove-invite"]);

        expect(res.status).toBe(200);
        expect(await bodyOf(res)).toMatchObject({ ok: "remove-invite" });
      });

      it("rethrows unexpected database errors", async () => {
        asRole("super admin");
        db.allowedSignup.delete.mockRejectedValue(new Error("db down"));

        await expect(run(forms["remove-invite"])).rejects.toThrow("db down");
      });
    });

    describe("changing a role", () => {
      // Inside the transaction the acting user is read again; by default they
      // are still a super admin.
      beforeEach(() => {
        db.user.findUnique.mockResolvedValue({ roles: "super admin" });
      });

      it("re-checks the acting user inside a serializable transaction", async () => {
        asRole("super admin");
        await run(forms["set-role"]);

        expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
          isolationLevel: "Serializable",
        });
        expect(db.user.findUnique).toHaveBeenCalledWith({
          where: { id: "boss-1" },
          select: { roles: true },
        });
      });

      it.each([
        ["no longer a super admin", { roles: "admin" }],
        ["demoted with a differently written role", { roles: "Staff" }],
        ["deleted", null],
      ])(
        "saves nothing when the acting user was %s while saving",
        async (_label, actor) => {
          asRole("super admin");
          db.user.findUnique.mockResolvedValue(actor);

          const res = await run(forms["set-role"]);

          expect(res.status).toBe(400);
          expect(await bodyOf(res)).toMatchObject({
            target: "user-9",
            errors: { role: expect.stringMatching(/Nothing was saved/) },
          });
          expect(db.user.update).not.toHaveBeenCalled();
        },
      );

      it("still recognizes a super admin among several roles", async () => {
        asRole("super admin");
        db.user.findUnique.mockResolvedValue({ roles: "Staff, Super Admin" });

        const res = await run(forms["set-role"]);

        expect(await bodyOf(res)).toMatchObject({ ok: "set-role" });
        expect(db.user.update).toHaveBeenCalledTimes(1);
      });

      it("records saved account changes in the audit log, and only those", async () => {
        asRole("super admin");
        db.user.findUnique.mockResolvedValue({ roles: "super admin" });

        await run(forms["set-role"]);
        expect(db.adminAuditLog.create).toHaveBeenCalledWith({
          data: {
            actorId: "boss-1",
            action: "set-role",
            entityType: "account",
            entityId: "user-9",
            details: "admin",
          },
        });

        db.adminAuditLog.create.mockClear();
        await run({ ...forms["set-role"], role: "not-a-role" });
        expect(db.adminAuditLog.create).not.toHaveBeenCalled();
      });

      it("tells the user to retry when the database reports a write conflict", async () => {
        asRole("super admin");
        // P2034 is what Prisma reports when Postgres aborts one of two
        // conflicting serializable transactions.
        db.$transaction.mockRejectedValue({ code: "P2034" });

        const res = await run(forms["set-role"]);

        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({
          target: "user-9",
          errors: { role: expect.stringMatching(/same moment/) },
        });
      });

      it.each(["staff", "admin", "super admin"])(
        "lets a super admin set the role to %s",
        async (role) => {
          asRole("super admin");
          const res = await run({ ...forms["set-role"], role });

          expect(await bodyOf(res)).toMatchObject({ ok: "set-role" });
          expect(db.user.update).toHaveBeenCalledWith({
            where: { id: "user-9" },
            data: { roles: role },
          });
        },
      );

      it("normalizes the role to lowercase", async () => {
        asRole("super admin");
        await run({ ...forms["set-role"], role: " ADMIN " });

        expect(db.user.update).toHaveBeenCalledWith({
          where: { id: "user-9" },
          data: { roles: "admin" },
        });
      });

      it.each([[""], ["owner"], ["staff, admin"], ["super"]])(
        "rejects the unknown role %j",
        async (role) => {
          asRole("super admin");
          const res = await run({ ...forms["set-role"], role });

          expect(res.status).toBe(400);
          expect(await bodyOf(res)).toMatchObject({
            target: "user-9",
            errors: { role: expect.stringMatching(/valid role/) },
          });
          expect(db.user.update).not.toHaveBeenCalled();
        },
      );

      it("does not let a super admin change their own role", async () => {
        asRole("super admin");
        const res = await run({
          intent: "set-role",
          userId: "boss-1",
          role: "staff",
        });

        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({
          target: "boss-1",
          errors: { role: expect.stringMatching(/own role/) },
        });
        expect(db.user.update).not.toHaveBeenCalled();
      });

      it("rejects a request without an account", async () => {
        asRole("super admin");
        const res = await run({
          intent: "set-role",
          userId: "",
          role: "staff",
        });

        expect(res.status).toBe(400);
        expect((await bodyOf(res)).errors).toHaveProperty("role");
        expect(db.user.update).not.toHaveBeenCalled();
      });

      it("reports an account that no longer exists", async () => {
        asRole("super admin");
        db.user.update.mockRejectedValue({ code: "P2025" });
        const res = await run(forms["set-role"]);

        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({
          target: "user-9",
          errors: { role: expect.stringMatching(/no longer exists/) },
        });
      });

      it("rethrows unexpected database errors", async () => {
        asRole("super admin");
        db.user.update.mockRejectedValue(new Error("db down"));

        await expect(run(forms["set-role"])).rejects.toThrow("db down");
      });
    });

    describe("deleting an account", () => {
      beforeEach(() => {
        // The acting user, re-read inside the transaction.
        db.user.findUnique.mockResolvedValue({ roles: "super admin" });
      });

      it("deletes the account", async () => {
        asRole("super admin");
        const res = await run(forms["remove-account"]);

        expect(await bodyOf(res)).toMatchObject({ ok: "remove-account" });
        expect(db.user.delete).toHaveBeenCalledWith({
          where: { id: "user-9" },
        });
      });

      it("deletes in a serializable transaction that re-checks the actor", async () => {
        asRole("super admin");
        await run(forms["remove-account"]);

        expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
          isolationLevel: "Serializable",
        });
        expect(db.user.findUnique).toHaveBeenCalledWith({
          where: { id: "boss-1" },
          select: { roles: true },
        });
      });

      it("does not let a super admin delete their own account", async () => {
        asRole("super admin");
        const res = await run({ intent: "remove-account", userId: "boss-1" });

        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({
          target: "boss-1",
          errors: { account: expect.stringMatching(/own account/) },
        });
        expect(db.user.delete).not.toHaveBeenCalled();
      });

      it("rejects a request without an account", async () => {
        asRole("super admin");
        const res = await run({ intent: "remove-account", userId: "" });

        expect(res.status).toBe(400);
        expect((await bodyOf(res)).errors).toHaveProperty("account");
        expect(db.user.delete).not.toHaveBeenCalled();
      });

      it.each([[null], [{ roles: "admin" }], [{ roles: "staff" }]])(
        "deletes nothing if the actor is no longer a super admin: %j",
        async (actor) => {
          asRole("super admin");
          db.user.findUnique.mockResolvedValue(actor);
          const res = await run(forms["remove-account"]);

          expect(res.status).toBe(400);
          expect(await bodyOf(res)).toMatchObject({
            target: "user-9",
            errors: { account: expect.stringMatching(/Nothing was saved/) },
          });
          expect(db.user.delete).not.toHaveBeenCalled();
        },
      );

      it("treats an account that is already gone as deleted", async () => {
        asRole("super admin");
        db.user.delete.mockRejectedValue({ code: "P2025" });
        const res = await run(forms["remove-account"]);

        expect(res.status).toBe(200);
        expect(await bodyOf(res)).toMatchObject({ ok: "remove-account" });
      });

      it("asks the user to retry when two deletions conflict", async () => {
        asRole("super admin");
        db.$transaction.mockRejectedValue({ code: "P2034" });
        const res = await run(forms["remove-account"]);

        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({
          target: "user-9",
          errors: { account: expect.stringMatching(/Nothing was deleted/) },
        });
      });

      it("rethrows unexpected database errors", async () => {
        asRole("super admin");
        db.user.delete.mockRejectedValue(new Error("db down"));

        await expect(run(forms["remove-account"])).rejects.toThrow("db down");
      });
    });

    describe("audit log for account deletion and password reset", () => {
      beforeEach(() => {
        db.user.findUnique.mockResolvedValue({ roles: "super admin" });
      });

      it("logs a deleted account", async () => {
        asRole("super admin");
        await run(forms["remove-account"]);

        expect(db.adminAuditLog.create).toHaveBeenCalledWith({
          data: {
            actorId: "boss-1",
            action: "remove-account",
            entityType: "account",
            entityId: "user-9",
            details: null,
          },
        });
      });

      it("logs a password reset but never the password", async () => {
        asRole("super admin");
        await run(forms["reset-password"]);

        expect(db.adminAuditLog.create).toHaveBeenCalledTimes(1);
        const entry = db.adminAuditLog.create.mock.calls[0][0];
        expect(entry.data).toMatchObject({
          action: "reset-password",
          entityType: "account",
          entityId: "user-9",
        });
        expect(JSON.stringify(entry)).not.toContain("Temporary-pass-123");
      });

      it("logs nothing when the reset is rejected", async () => {
        asRole("super admin");
        await run({ ...forms["reset-password"], newPassword: "short" });

        expect(db.adminAuditLog.create).not.toHaveBeenCalled();
      });
    });

    describe("resetting a password", () => {
      it("stores a hash of the new password, never the password itself", async () => {
        asRole("super admin");
        const res = await run(forms["reset-password"]);

        expect(await bodyOf(res)).toMatchObject({ ok: "reset-password" });
        expect(db.user.update).toHaveBeenCalledTimes(1);
        const call = db.user.update.mock.calls[0][0] as UpdateCall;
        expect(call.where).toEqual({ id: "user-9" });
        expect(call.data.password.upsert.update.hash).toMatch(/^\$2[aby]\$/);
        expect(JSON.stringify(call)).not.toContain("Temporary-pass-123");
      });

      it("makes the person choose their own password next", async () => {
        asRole("super admin");
        await run(forms["reset-password"]);

        const call = db.user.update.mock.calls[0][0] as UpdateCall;
        expect(call.data.mustChangePassword).toBe(true);
      });

      it("does not force a super admin to change a password they chose for themselves", async () => {
        asRole("super admin");
        await run({ ...forms["reset-password"], userId: "boss-1" });

        const call = db.user.update.mock.calls[0][0] as UpdateCall;
        expect(call.where).toEqual({ id: "boss-1" });
        expect(call.data.mustChangePassword).toBe(false);
      });

      it("keeps spaces in the password as typed", async () => {
        asRole("super admin");
        const res = await run({
          ...forms["reset-password"],
          newPassword: "  spaced out pass 1  ",
        });

        expect(await bodyOf(res)).toMatchObject({ ok: "reset-password" });
        const bcrypt = await import("bcryptjs");
        const call = db.user.update.mock.calls[0][0] as UpdateCall;
        expect(
          await bcrypt.compare(
            "  spaced out pass 1  ",
            call.data.password.upsert.update.hash,
          ),
        ).toBe(true);
      });

      it.each([
        ["", /at least 10/],
        ["short1", /at least 10/],
        ["onlyletterspassword", /letter and one number/],
        ["1234567890123", /letter and one number/],
        [`${"a".repeat(80)}1`, /too long/],
      ])("rejects the weak password %j", async (newPassword, message) => {
        asRole("super admin");
        const res = await run({ ...forms["reset-password"], newPassword });

        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({
          target: "user-9",
          errors: { password: expect.stringMatching(message) },
        });
        expect(db.user.update).not.toHaveBeenCalled();
      });

      it("rejects a request without an account", async () => {
        asRole("super admin");
        const res = await run({ ...forms["reset-password"], userId: "" });

        expect(res.status).toBe(400);
        expect((await bodyOf(res)).errors).toHaveProperty("account");
        expect(db.user.update).not.toHaveBeenCalled();
      });

      it("reports an account that no longer exists", async () => {
        asRole("super admin");
        db.user.update.mockRejectedValue({ code: "P2025" });
        const res = await run(forms["reset-password"]);

        expect(res.status).toBe(400);
        expect(await bodyOf(res)).toMatchObject({
          target: "user-9",
          errors: { account: expect.stringMatching(/no longer exists/) },
        });
      });

      it("rethrows unexpected database errors", async () => {
        asRole("super admin");
        db.user.update.mockRejectedValue(new Error("db down"));

        await expect(run(forms["reset-password"])).rejects.toThrow("db down");
      });
    });
  });
});

describe("admin loader: account management", () => {
  const load = (roles: string) => {
    vi.spyOn(sessionModule, "getUser").mockResolvedValue(
      makeUser({ id: "boss-1", email: "boss@example.com", roles }),
    );
    return loader({
      request: new Request("http://localhost/admin"),
    } as LoaderFunctionArgs);
  };

  it.each(["staff", "admin"])(
    "sends %s users no account data",
    async (role) => {
      const result = await load(role);

      expect(result).toMatchObject({
        canManageAccounts: false,
        accounts: [],
        invites: [],
      });
      expect(db.user.findMany).not.toHaveBeenCalled();
      expect(db.allowedSignup.findMany).not.toHaveBeenCalled();
    },
  );

  it("sends a super admin the accounts and pending approvals", async () => {
    db.user.findMany.mockResolvedValue([
      {
        id: "user-9",
        email: "jane@example.com",
        roles: "staff",
        createdAt: new Date("2026-11-20T10:00:00Z"),
      },
    ]);
    db.allowedSignup.findMany.mockResolvedValue([
      {
        id: "inv1",
        email: "new@example.com",
        invitedByEmail: "boss@example.com",
        createdAt: new Date("2026-11-27T10:00:00Z"),
      },
    ]);

    const result = await load("super admin");

    expect(result).toMatchObject({
      canManageAccounts: true,
      accounts: [
        {
          id: "user-9",
          email: "jane@example.com",
          roles: "staff",
          created: "2026-11-20",
        },
      ],
      invites: [
        {
          id: "inv1",
          email: "new@example.com",
          invitedBy: "boss@example.com",
          created: "2026-11-27",
        },
      ],
    });
  });

  it("never sends password data", async () => {
    await load("super admin");

    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true, email: true, roles: true, createdAt: true },
      }),
    );
  });
});

describe("admin: password reset by a super admin", () => {
  const asMustChange = () =>
    vi
      .spyOn(sessionModule, "getUser")
      .mockResolvedValue(
        makeUser({ roles: "super admin", mustChangePassword: true }),
      );

  it("sends the loader to the change-password page first", async () => {
    asMustChange();

    await expect(
      loader({
        request: new Request("http://localhost/admin?tab=x"),
      } as LoaderFunctionArgs),
    ).rejects.toMatchObject({
      status: 302,
      headers: expect.objectContaining({}),
    });
  });

  it("remembers where to return to", async () => {
    asMustChange();

    try {
      await loader({
        request: new Request("http://localhost/admin?tab=x"),
      } as LoaderFunctionArgs);
      throw new Error("should have redirected");
    } catch (response) {
      expect((response as Response).headers.get("Location")).toBe(
        "/change-password?redirectTo=%2Fadmin%3Ftab%3Dx",
      );
    }
  });

  it("blocks every action until the password is changed", async () => {
    asMustChange();

    await expect(
      action({
        request: new Request("http://localhost/admin", {
          method: "POST",
          body: new URLSearchParams({
            intent: "invite-signup",
            inviteEmail: "a@b.com",
          }),
        }),
      } as ActionFunctionArgs),
    ).rejects.toMatchObject({ status: 302 });
    for (const write of allWrites) expect(write).not.toHaveBeenCalled();
  });
});
