import { createHmac, timingSafeEqual } from "node:crypto";

import type { Prisma } from "@prisma/client";
import {
  json, redirect, unstable_createMemoryUploadHandler,
  unstable_parseMultipartFormData, type ActionFunctionArgs, type LoaderFunctionArgs,
} from "@remix-run/node";
import { Form, Link, useActionData, useLoaderData, useNavigation } from "@remix-run/react";

import { prisma } from "~/db.server";
import {
  activeRestrictionFilter, applyStudentImport, MAX_CSV_BYTES, MAX_NOTE_LENGTH,
  NSHE_PATTERN, parseStudentCsv, planStudentImport, readyRows, type CertificationMapping, type PlannedRow,
} from "~/models/student-import.server";
import { getUser } from "~/session.server";

const privateHeaders = { "Cache-Control": "no-store" };

function canManage(user: { roles: string } | null) {
  return Boolean(user && user.roles.split(",").some((role) => ["admin", "super admin"].includes(role.trim().toLowerCase())));
}

async function requireImporter(request: Request) {
  const user = await getUser(request);
  if (!user) throw redirect("/login?redirectTo=%2Fadmin%2Fimport");
  if (!canManage(user)) throw new Response("Forbidden", { status: 403 });
  if ("mustChangePassword" in user && user.mustChangePassword === true) {
    throw redirect("/change-password");
  }
  return user;
}

export function headers() {
  return privateHeaders;
}

export async function loader({ request }: LoaderFunctionArgs) {
  await requireImporter(request);
  const certifications = await prisma.certification.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  return json({ certifications }, { headers: privateHeaders });
}

class ImportError extends Error {}

async function checkActor(db: Prisma.TransactionClient, id: string) {
  const user = await db.user.findUnique({ where: { id } });
  if (!user || !canManage(user) || ("mustChangePassword" in user && user.mustChangePassword === true)) {
    throw new ImportError("Your account permissions changed. Sign in again.");
  }
}

async function readMapping(db: Prisma.TransactionClient, safetyId: string, me130Id: string): Promise<CertificationMapping> {
  if (safetyId && safetyId === me130Id) throw new ImportError("Choose different certification records for the two training columns.");
  const ids = [safetyId, me130Id].filter(Boolean);
  const catalog = ids.length ? await db.certification.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const safety = catalog.find((cert) => cert.id === safetyId) ?? null;
  const me130 = catalog.find((cert) => cert.id === me130Id) ?? null;
  if ((safetyId && !safety) || (me130Id && !me130)) throw new ImportError("A selected certification is no longer available. Reload the page.");
  return { safety, me130 };
}

function previewToken(actorId: string, plan: PlannedRow[]) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new ImportError("Import confirmation is not configured.");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["student-import-v1", actorId, plan]))
    .digest("hex");
}

function matchesToken(actual: string, expected: string) {
  return /^[a-f0-9]{64}$/.test(actual) &&
    timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex"));
}

async function lookupStudent(db: Prisma.TransactionClient, nsheId: string) {
  const student = await db.student.findUnique({
    where: { nsheId },
    select: {
      nsheId: true, name: true, staffNote: { select: { note: true, requiresReview: true } },
      restrictions: { where: activeRestrictionFilter(), select: { reason: true } },
    },
  });
  return student ? {
    nsheId: student.nsheId,
    name: student.name,
    note: student.staffNote?.note ?? "",
    requiresReview: student.staffNote?.requiresReview ?? false,
    restrictions: student.restrictions.map((restriction) => restriction.reason),
  } : null;
}

interface ImportResponse {
  message?: string;
  error?: string;
  preview?: {
    token: string;
    count: number;
    newStudents: number;
    notes: number;
    restrictions: number;
    certifications: number;
    safetyId: string;
    me130Id: string;
    rows: { row: number; name: string; nsheId: string; status: string; ready: boolean }[];
  };
  student?: NonNullable<Awaited<ReturnType<typeof lookupStudent>>>;
}

function reply(data: ImportResponse, status = 200) {
  return json(data, { status, headers: privateHeaders });
}

export async function action({ request }: ActionFunctionArgs) {
  const user = await requireImporter(request);
  try {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_CSV_BYTES + 65536) {
      return reply({ error: "Upload exceeds the 2 MB limit." }, 413);
    }
    const form = request.headers.get("content-type")?.includes("multipart/form-data")
      ? await unstable_parseMultipartFormData(request, unstable_createMemoryUploadHandler({ maxPartSize: MAX_CSV_BYTES }))
      : await request.formData();
    const field = (key: string) => String(form.get(key) ?? "").trim();
    const intent = field("intent");

    if (intent === "preview" || intent === "import") {
      const file = form.get("csv");
      if (!file || typeof file === "string" || !file.size || file.size > MAX_CSV_BYTES ||
          !file.name.toLowerCase().endsWith(".csv") || form.getAll("csv").length !== 1) {
        return reply({ error: "Select one CSV file, up to 2 MB." }, 400);
      }
      let rows: ReturnType<typeof parseStudentCsv>;
      try {
        rows = parseStudentCsv(await file.text());
      } catch (error) {
        return reply({ error: error instanceof Error ? error.message : "Invalid CSV." }, 400);
      }
      if (intent === "preview") {
        const mapping = await readMapping(prisma, field("safetyId"), field("me130Id"));
        const plan = await planStudentImport(prisma, rows, mapping);
        const ready = readyRows(plan);
        return reply({ preview: {
          token: previewToken(user.id, plan),
          count: ready.length,
          newStudents: ready.filter((row) => row.addStudent).length,
          notes: ready.filter((row) => row.addNote).length,
          restrictions: ready.filter((row) => row.addRestriction).length,
          certifications: ready.reduce((sum, row) => sum + row.certifications.length, 0),
          safetyId: field("safetyId"),
          me130Id: field("me130Id"),
          rows: plan.map((row) => ({
            row: row.row, name: row.name, nsheId: row.nsheId, status: row.status,
            ready: row.addStudent || row.addNote || row.addRestriction || row.certifications.length > 0,
          })),
        } });
      }
      const counts = await prisma.$transaction(async (tx) => {
        await checkActor(tx, user.id);
        const mapping = await readMapping(tx, field("safetyId"), field("me130Id"));
        const plan = await planStudentImport(tx, rows, mapping);
        const ready = readyRows(plan);
        if (!ready.length || !matchesToken(field("token"), previewToken(user.id, plan))) {
          throw new ImportError("The file or database changed. Preview it again before importing.");
        }
        if (ready.some((row) => row.addRestriction) && field("confirmRestrictions") !== "on") {
          throw new ImportError("Confirm the identities and restrictions before importing.");
        }
        if (ready.some((row) => row.certifications.length > 0) && field("confirmTraining") !== "on") {
          throw new ImportError("Confirm the training records and certification mapping before importing.");
        }
        return applyStudentImport(tx, plan, user.id);
      }, { isolationLevel: "Serializable", timeout: 20000 });
      return reply({ message: "Imported " + counts.students + " students, " + counts.notes +
        " staff notes, " + counts.restrictions + " restrictions and " + counts.certifications + " certification awards. Existing roster details and awards were preserved." });
    }

    const nsheId = field("nsheId");
    if (!NSHE_PATTERN.test(nsheId)) return reply({ error: "Enter an exact ten-digit NSHE ID." }, 400);
    if (intent === "lookup") {
      const student = await lookupStudent(prisma, nsheId);
      return student ? reply({ student }) : reply({ error: "Student not found. Verify the ID before continuing." }, 404);
    }

    if (!["note", "restrict", "lift"].includes(intent)) {
      return reply({ error: "Unknown action." }, 400);
    }
    await prisma.$transaction(async (tx) => {
      await checkActor(tx, user.id);
      const student = await tx.student.findUnique({ where: { nsheId }, select: { id: true } });
      if (!student) throw new ImportError("Student not found. Verify the ID.");
      if (intent === "note") {
        const note = field("note");
        const requiresReview = field("requiresReview") === "on";
        if (note.length > MAX_NOTE_LENGTH || (requiresReview && !note)) {
          throw new ImportError("Notes must be at most 1000 characters; a review hold requires a note.");
        }
        await tx.studentStaffNote.upsert({
          where: { studentId: student.id },
          create: { studentId: student.id, note, requiresReview },
          update: { note, requiresReview },
        });
      } else {
        if (field("confirm") !== "on") throw new ImportError("Confirm the restriction change.");
        const active = { studentId: student.id, ...activeRestrictionFilter() };
        if (intent === "restrict") {
          const reason = field("reason");
          if (!reason || reason.length > MAX_NOTE_LENGTH) throw new ImportError("Enter a restriction reason (up to 1000 characters).");
          if (await tx.studentRestriction.findFirst({ where: active })) throw new ImportError("This student already has an active restriction.");
          await tx.studentRestriction.create({ data: { studentId: student.id, reason, createdById: user.id } });
        } else {
          await tx.studentRestriction.updateMany({
            where: active, data: { revokedAt: new Date(), revokedById: user.id },
          });
        }
      }
      await tx.adminAuditLog.create({ data: {
        actorId: user.id, action: "student-" + intent, entityType: "student", entityId: student.id,
      } });
    }, { isolationLevel: "Serializable" });
    const student = await lookupStudent(prisma, nsheId);
    return reply({ message: "Student access record updated.", student: student ?? undefined });
  } catch (error) {
    // Avoid logging uploaded student data, database error details or note text.
    return reply({ error: error instanceof ImportError ? error.message : "Unable to complete the request. No partial import was committed. Check the file and try again." }, 400);
  }
}

const input = "w-full rounded border border-gray-700 bg-[#141414] px-3 py-2 text-white";
const button = "rounded bg-[#b10202] px-4 py-2 font-semibold text-white hover:bg-[#d01818] disabled:opacity-50";
const panel = "rounded border border-[#333] bg-[#1c1c1c] p-5 space-y-4";

export default function StudentImport() {
  const data = useActionData<typeof action>();
  const { certifications } = useLoaderData<typeof loader>();
  const busy = useNavigation().state !== "idle";
  const preview = data?.preview;
  const student = data?.student;
  return (
    <main className="min-h-screen bg-[#111] p-6 text-white">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex items-center justify-between border-b border-[#b10202] pb-4">
          <div><p className="text-xs tracking-widest text-gray-400">M.A.C. / ADMIN</p><h1 className="text-2xl font-bold">Student data management</h1></div>
          <Link to="/admin" className="text-sm font-semibold underline">Back to dashboard</Link>
        </header>
        {data?.error ? <p role="alert" className="rounded bg-red-950 p-3">{data.error}</p> : null}
        {data?.message ? <p role="status" className="rounded bg-gray-800 p-3">{data.message}</p> : null}
        <section className={panel}>
          <h2 className="text-lg font-semibold">Import student roster</h2>
          <p className="text-sm text-gray-300">Save the roster as CSV. Required columns: First Name, Last Name, NSHE #. Rebel Mail is optional. For notes and restrictions use Staff Notes, Requires Review, Restriction Confirmed and Restriction Reason. Excel colors do not carry over; explicitly mark confirmed restrictions Yes. Safety Walk Through (including the original Saftey spelling) and ME 130 can be mapped to existing certifications. Only positive training flags add awards.</p>
          <p className="text-sm text-gray-400">Preview first. Invalid and duplicate rows are skipped, not guessed. Existing student details and certifications are never overwritten.</p>
          <Form method="post" encType="multipart/form-data" className="space-y-4">
            <label className="block">CSV file
              <input className={input} type="file" name="csv" accept=".csv,text/csv" required />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">Safety Walk Through certification
                <select className={input} name="safetyId" defaultValue={preview?.safetyId ?? ""}>
                  <option value="">Do not import this training column</option>
                  {certifications.map((cert) => <option key={cert.id} value={cert.id}>{cert.name}</option>)}
                </select>
              </label>
              <label className="block">ME 130 certification
                <select className={input} name="me130Id" defaultValue={preview?.me130Id ?? ""}>
                  <option value="">Do not import this training column</option>
                  {certifications.map((cert) => <option key={cert.id} value={cert.id}>{cert.name}</option>)}
                </select>
              </label>
            </div>
            <p className="text-xs text-gray-400">Choose only the certification that staff confirm corresponds to the training column. If it is missing, create it in the Certifications tab first. Existing awards are not revoked; new awards use the import date.</p>
            <button className={button} name="intent" value="preview" disabled={busy}>Preview CSV</button>
            {preview ? (
              <div className="space-y-4">
                <input type="hidden" name="token" value={preview.token} />
                <p className="font-semibold">{preview.count} ready to process — {preview.newStudents} new students, {preview.notes} notes, {preview.restrictions} restrictions, {preview.certifications} new certification awards</p>
                <div className="max-h-80 overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead><tr><th className="p-2">CSV row</th><th className="p-2">Name</th><th className="p-2">NSHE</th><th className="p-2">Result</th></tr></thead>
                    <tbody>{preview.rows.map((row) => (
                      <tr key={row.row} className="border-t border-gray-700">
                        <td className="p-2">{row.row}</td><td className="p-2">{row.name}</td><td className="p-2">{row.nsheId}</td>
                        <td className="p-2">{row.ready ? "Ready: " : "Skipped: "}{row.status}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
                {preview.certifications ? (
                  <label className="block"><input type="checkbox" name="confirmTraining" /> I verified the training records and certification mappings.</label>
                ) : null}
                {preview.restrictions ? (
                  <label className="block"><input type="checkbox" name="confirmRestrictions" /> I verified the identities and confirmed restrictions.</label>
                ) : null}
                <p className="text-xs text-gray-400">If the file picker cleared, select the same CSV again. Changes require a new preview.</p>
                <button className={button} name="intent" value="import" disabled={busy || !preview.count}>Confirm import</button>
              </div>
            ) : null}
          </Form>
        </section>
        <section className={panel}>
          <h2 className="text-lg font-semibold">Staff notes &amp; access restrictions</h2>
          <Form method="post" className="flex flex-wrap items-end gap-3">
            <label className="flex-1">Student NSHE ID<input className={input} name="nsheId" pattern="[0-9]{10}" maxLength={10} required /></label>
            <button className={button} name="intent" value="lookup" disabled={busy}>Find student</button>
          </Form>
          {student ? (
            <div key={student.nsheId} className="space-y-4 border-t border-gray-700 pt-4">
              <h3 className="font-semibold">{student.name} — {student.nsheId}</h3>
              <p>{student.restrictions.length ? "Restricted" : student.requiresReview ? "Staff review required" : "No active restriction"}</p>
              {student.restrictions.map((reason, index) => <p key={index} className="rounded bg-red-950 p-2">Restriction: {reason}</p>)}
              <Form method="post" className="space-y-3">
                <input type="hidden" name="nsheId" value={student.nsheId} />
                <label className="block">Staff notes<textarea className={input} name="note" rows={4} maxLength={1000} defaultValue={student.note} /></label>
                <label className="block"><input type="checkbox" name="requiresReview" defaultChecked={student.requiresReview} /> Hold machine eligibility until staff review is complete</label>
                <p className="text-xs text-gray-400">Notes are private to authorized administrators. A note alone does not block access.</p>
                <button className={button} name="intent" value="note" disabled={busy}>Save notes</button>
              </Form>
              <Form method="post" className="space-y-3 border-t border-gray-700 pt-4">
                <input type="hidden" name="nsheId" value={student.nsheId} />
                {student.restrictions.length ? null : <label className="block">Restriction reason<textarea className={input} name="reason" rows={3} maxLength={1000} required /></label>}
                <label className="block"><input type="checkbox" name="confirm" required /> Confirm this change for the displayed student</label>
                <button className={button} name="intent" value={student.restrictions.length ? "lift" : "restrict"} disabled={busy}>
                  {student.restrictions.length ? "Lift all active restrictions" : "Restrict student"}
                </button>
              </Form>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}
