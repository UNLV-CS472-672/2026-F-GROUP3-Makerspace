import type { Prisma } from "@prisma/client";
import { parse } from "csv-parse/sync";

export const MAX_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_NOTE_LENGTH = 1000;
export const NSHE_PATTERN = /^\d{10}$/;

interface ImportRow {
  row: number;
  name: string;
  nsheId: string;
  email: string | null;
  note: string;
  review: boolean;
  restricted: boolean;
  reason: string;
  error: string;
  safety: boolean;
  me130: boolean;
}

export interface PlannedRow extends ImportRow {
  studentId: string | null;
  addStudent: boolean;
  addNote: boolean;
  addRestriction: boolean;
  certifications: { id: string; name: string }[];
  status: string;
}

const HEADERS = [
  "first name", "last name", "nshe #", "rebel mail",
  "staff notes", "requires review", "restriction confirmed", "restriction reason",
  "safety walk through", "me 130",
];

function flag(value: string): boolean | undefined {
  if (["yes", "true", "1"].includes(value.toLowerCase())) return true;
  if (["", "no", "false", "0"].includes(value.toLowerCase())) return false;
  return undefined;
}

export function parseStudentCsv(csv: string): ImportRow[] {
  let rows: Record<string, string>[];
  try {
    rows = parse(csv, {
      columns: (headings: string[]) => {
        const keys = headings.map((h) => {
          const key = h.trim().toLowerCase();
          return ["saftey walk through", "safety walkthrough", "safety lecture"].includes(key) ? "safety walk through" : key;
        });
        for (const required of ["first name", "last name", "nshe #"]) {
          if (!keys.includes(required)) throw new Error("Missing required column");
        }
        const known = keys.filter((k) => HEADERS.includes(k));
        if (new Set(known).size !== known.length) throw new Error("Duplicate header");
        return keys.map((k) => HEADERS.includes(k) ? k : false);
      },
      bom: true,
      trim: true,
      skip_empty_lines: true,
      max_record_size: 16384,
      relax_column_count_more: true,
    }) as Record<string, string>[];
  } catch {
    throw new Error("Invalid CSV. Check the required column headings and row format.");
  }
  if (!rows.length || rows.length > 5000) {
    throw new Error("The CSV must contain between 1 and 5000 student records.");
  }

  const parsed = rows.map((row, index): ImportRow => {
    const value = (key: string) => (row[key] ?? "").trim();
    const first = value("first name");
    const last = value("last name");
    const name = [first, last].filter(Boolean).join(" ");
    const nsheId = value("nshe #");
    const email = value("rebel mail").toLowerCase() || null;
    const reason = value("restriction reason");
    const review = flag(value("requires review"));
    const restricted = flag(value("restriction confirmed"));
    const safety = flag(value("safety walk through"));
    const me130 = flag(value("me 130"));
    // A note is not a ban. Only an explicit affirmative restriction flag can
    // create a restriction. Preserve an unconfirmed reason as a staff note.
    const note = [value("staff notes"), !restricted ? reason : ""]
      .filter(Boolean).join("\n");
    let error = "";
    if (!first || !last || name.length > 100) error = "Check student name";
    else if (!NSHE_PATTERN.test(nsheId)) error = "NSHE ID must be exactly ten digits";
    else if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) error = "Invalid email";
    else if (safety === undefined || me130 === undefined) error = "Training status must be True, False, Yes, No, or blank";
    else if (review === undefined || restricted === undefined) error = "Status must be Yes, No, or blank";
    else if (note.length > MAX_NOTE_LENGTH || reason.length > MAX_NOTE_LENGTH) error = "Note or restriction reason is too long";
    else if (review && !note) error = "A review flag requires a staff note";
    else if (restricted && !reason) error = "Confirmed restriction requires a reason";
    return { row: index + 2, name, nsheId, email, note, review: review === true, restricted: restricted === true, reason, error, safety: safety === true, me130: me130 === true };
  });
  const ids = new Map<string, number>();
  const emails = new Map<string, number>();
  for (const row of parsed) {
    if (row.nsheId) ids.set(row.nsheId, (ids.get(row.nsheId) ?? 0) + 1);
    if (row.email) emails.set(row.email, (emails.get(row.email) ?? 0) + 1);
  }
  return parsed.map((row) => ({
    ...row,
    error: row.error || ((ids.get(row.nsheId) ?? 0) > 1
      ? "Duplicate NSHE ID in file; review all matching rows"
      : row.email && (emails.get(row.email) ?? 0) > 1
        ? "Duplicate email in file"
        : ""),
  }));
}

export function activeRestrictionFilter(now = new Date()) {
  return { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}

const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export interface CertificationMapping {
  safety: { id: string; name: string } | null;
  me130: { id: string; name: string } | null;
}

export async function planStudentImport(db: Prisma.TransactionClient, rows: ImportRow[], mapping: CertificationMapping = { safety: null, me130: null }): Promise<PlannedRow[]> {
  const valid = rows.filter((row) => !row.error);
  const ids = valid.map((row) => row.nsheId);
  const emails = valid.flatMap((row) => row.email ? [row.email] : []);
  const existing = ids.length ? await db.student.findMany({
    where: { OR: [
      { nsheId: { in: ids } },
      { rebelCardId: { in: ids } },
      { email: { in: emails } },
    ] },
    select: {
      id: true, nsheId: true, rebelCardId: true, email: true, name: true,
      staffNote: { select: { studentId: true, requiresReview: true } },
      certifications: { select: { certificationId: true } },
      restrictions: { where: activeRestrictionFilter(), select: { id: true }, take: 1 },
    },
  }) : [];
  const byId = new Map(existing.map((student) => [student.nsheId, student]));
  const byCard = new Map(existing.flatMap((student) => student.rebelCardId ? [[student.rebelCardId, student] as const] : []));
  const byEmail = new Map(existing.flatMap((student) => student.email ? [[student.email.toLowerCase(), student] as const] : []));

  return rows.map((row) => {
    const current = byId.get(row.nsheId);
    const result: PlannedRow = {
      ...row, studentId: current?.id ?? null,
      addStudent: false, addNote: false, addRestriction: false, certifications: [], status: "",
    };
    const cardOwner = byCard.get(row.nsheId);
    const emailOwner = row.email ? byEmail.get(row.email) : undefined;
    if (row.error) result.status = row.error;
    else if (cardOwner && cardOwner.id !== current?.id) result.status = "ID matches another student's linked card";
    else if (emailOwner && emailOwner.id !== current?.id) result.status = "Email belongs to another student";
    else if (current && normalizeName(current.name) !== normalizeName(row.name)) result.status = "Existing name differs; verify identity";
    else if (current?.email && row.email && current.email.toLowerCase() !== row.email) result.status = "Existing email differs; verify identity";
    else {
      result.addStudent = !current;
      result.addNote = !current?.staffNote && Boolean(row.note || row.review);
      result.addRestriction = row.restricted && !current?.restrictions.length;
      // Only explicit positive training flags and an administrator-selected catalog entry award training.
      // Do not award training from a row or record pending staff verification.
      if (!row.review && !current?.staffNote?.requiresReview) {
        const held = new Set(current?.certifications?.map((award) => award.certificationId) ?? []);
        result.certifications = [row.safety ? mapping.safety : null, row.me130 ? mapping.me130 : null]
          .filter((cert): cert is { id: string; name: string } => cert !== null && !held.has(cert.id));
      }
      result.status = [
        result.addStudent ? "New student" : "Existing student (unchanged)",
        result.addNote ? "Add staff note" : current?.staffNote && (row.note || row.review) ? "Existing note preserved; edit manually" : "",
        ...result.certifications.map((cert) => "Award " + cert.name),
        row.review || current?.staffNote?.requiresReview ? "Training held for review" : "",
        row.safety && !mapping.safety ? "Safety training unmapped" : "",
        row.me130 && !mapping.me130 ? "ME 130 unmapped" : "",
        result.addRestriction ? "Add confirmed restriction" : row.restricted ? "Already restricted" : "",
      ].filter(Boolean).join("; ");
    }
    return result;
  });
}

export function readyRows(plan: PlannedRow[]) {
  return plan.filter((row) => row.addStudent || row.addNote || row.addRestriction || row.certifications.length > 0);
}

export async function applyStudentImport(db: Prisma.TransactionClient, plan: PlannedRow[], actorId: string) {
  const ready = readyRows(plan);
  const newStudents = ready.filter((row) => row.addStudent);
  if (newStudents.length) {
    await db.student.createMany({
      data: newStudents.map(({ name, nsheId, email }) => ({ name, nsheId, email })),
    });
  }
  const created = newStudents.length ? await db.student.findMany({
    where: { nsheId: { in: newStudents.map((row) => row.nsheId) } },
    select: { nsheId: true, id: true },
  }) : [];
  const studentIds = new Map(created.map((student) => [student.nsheId, student.id]));
  const awards: { studentId: string; certificationId: string; awardedById: string }[] = [];
  for (const row of ready) {
    const studentId = row.studentId ?? studentIds.get(row.nsheId);
    if (!studentId) throw new Error("Student changed; preview again");
    if (row.addNote) {
      await db.studentStaffNote.create({ data: {
        studentId, note: row.note, requiresReview: row.review,
      } });
    }
    for (const cert of row.certifications) awards.push({ studentId, certificationId: cert.id, awardedById: actorId });
    if (row.addRestriction) {
      await db.studentRestriction.create({ data: {
        studentId, reason: row.reason, createdById: actorId,
      } });
    }
  }
  if (awards.length) await db.studentCertification.createMany({ data: awards });
  const counts = {
    certifications: awards.length,
    students: newStudents.length,
    notes: ready.filter((row) => row.addNote).length,
    restrictions: ready.filter((row) => row.addRestriction).length,
  };
  await db.adminAuditLog.create({ data: {
    actorId, action: "import-students", entityType: "student", details: JSON.stringify(counts),
  } });
  return counts;
}
