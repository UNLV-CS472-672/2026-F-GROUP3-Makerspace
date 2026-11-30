import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { applyStudentImport, parseStudentCsv, planStudentImport, readyRows } from "./student-import.server";

const header = "First Name,Last Name,NSHE #,Rebel Mail,Staff Notes,Requires Review,Restriction Confirmed,Restriction Reason\n";

describe("student CSV import", () => {
  it("preserves leading zeros and optional email", () => {
    const [row] = parseStudentCsv(header + "Test,Student,0123456789,,,,,\n");
    expect(row).toMatchObject({ nsheId: "0123456789", email: null, error: "" });
  });

  it("rejects all duplicate IDs and refuses to guess missing digits", () => {
    const rows = parseStudentCsv(header +
      "Test,One,0123456789,,,,,\nTest,Two,0123456789,,,,,\nTest,Three,123456789,,,,,\n");
    expect(rows[0].error).toMatch(/Duplicate NSHE/);
    expect(rows[1].error).toMatch(/Duplicate NSHE/);
    expect(rows[2].error).toMatch(/ten digits/);
  });

  it("preserves uncertain notes without turning them into bans", () => {
    const [row] = parseStudentCsv(header + "Test,Student,0123456789,,Check record,Yes,No,Unconfirmed note\n");
    expect(row).toMatchObject({
      note: "Check record\nUnconfirmed note", review: true, restricted: false, error: "",
    });
  });

  it("requires a reason for an explicitly confirmed restriction", () => {
    const [row] = parseStudentCsv(header + "Test,Student,0123456789,,,,Yes,\n");
    expect(row.error).toMatch(/requires a reason/);
  });

  it("does not overwrite an existing identity or create an ambiguous card mapping", async () => {
    const rows = parseStudentCsv(header +
      "Test,Student,0123456789,,,,,\nTest,Other,0234567890,,,,,\nTest,New,0345678901,,,,,\n");
    const db = {
      student: { findMany: vi.fn().mockResolvedValue([
        { id: "s1", nsheId: "0123456789", name: "Different Name", email: null, rebelCardId: null, staffNote: null, restrictions: [] },
        { id: "s2", nsheId: "0999999999", name: "Another Student", email: null, rebelCardId: "0234567890", staffNote: null, restrictions: [] },
      ]) },
    } as unknown as Prisma.TransactionClient;
    const plan = await planStudentImport(db, rows);
    expect(plan[0].status).toMatch(/name differs/);
    expect(plan[1].status).toMatch(/linked card/);
    expect(readyRows(plan)).toHaveLength(1);
    expect(readyRows(plan)[0].nsheId).toBe("0345678901");
  });

  it("recognizes the original safety heading and Excel boolean values", () => {
    const rows = parseStudentCsv("First Name,Last Name,NSHE #,Saftey Walk Through,ME 130\nTest,Student,0123456789,TRUE,FALSE\n");
    expect(rows[0]).toMatchObject({ safety: true, me130: false, error: "" });
  });

  it("adds only missing selected training to a matching existing student", async () => {
    const rows = parseStudentCsv("First Name,Last Name,NSHE #,Saftey Walk Through,ME 130\nTest,Student,0123456789,TRUE,TRUE\n");
    const existing = {
      id: "student-1", nsheId: "0123456789", name: "Test Student",
      email: null, rebelCardId: null, staffNote: null, restrictions: [],
      certifications: [{ certificationId: "safety" }],
    };
    const findMany = vi.fn().mockResolvedValue([existing]);
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const create = vi.fn().mockResolvedValue({});
    const db = {
      student: { findMany, createMany: vi.fn() },
      studentCertification: { createMany },
      adminAuditLog: { create },
    } as unknown as Prisma.TransactionClient;
    const mapping = {
      safety: { id: "safety", name: "Safety Walk Through" },
      me130: { id: "me130", name: "ME 130" },
    };
    const plan = await planStudentImport(db, rows, mapping);
    expect(plan[0]).toMatchObject({
      addStudent: false, certifications: [mapping.me130],
    });
    expect(readyRows(plan)).toHaveLength(1);
    expect(await applyStudentImport(db, plan, "admin-1")).toMatchObject({ students: 0, certifications: 1 });
    expect(createMany).toHaveBeenCalledWith({ data: [
      { studentId: "student-1", certificationId: "me130", awardedById: "admin-1" },
    ] });
    expect(db.student.createMany).not.toHaveBeenCalled();
    findMany.mockResolvedValue([{ ...existing, certifications: [{ certificationId: "safety" }, { certificationId: "me130" }] }]);
    expect(readyRows(await planStudentImport(db, rows, mapping))).toHaveLength(0);
  });
});
