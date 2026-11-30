import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";

import { prisma } from "~/db.server";
import { getRetentionDays, retentionCutoff } from "~/models/retention.server";
import { getUser } from "~/session.server";

const EXPORT_ROLES = ["admin", "super admin"];
const MAX_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;

interface DateRange {
  gte: Date;
  lt: Date;
}

const SOURCES = {
  access: {
    columns: ["scannedAt", "scannedValue", "success", "studentName", "studentId"],
    query: (range: DateRange) =>
      prisma.accessLog.findMany({
        where: { scannedAt: range },
        orderBy: { scannedAt: "asc" },
      }),
  },
  "admin-login": {
    columns: ["loggedAt", "email", "success", "userId"],
    query: (range: DateRange) =>
      prisma.adminLog.findMany({
        where: { loggedAt: range },
        orderBy: { loggedAt: "asc" },
      }),
  },
  "admin-audit": {
    columns: ["occurredAt", "action", "entityType", "entityId", "details", "actorId"],
    query: (range: DateRange) =>
      prisma.adminAuditLog.findMany({
        where: { occurredAt: range },
        orderBy: { occurredAt: "asc" },
      }),
  },
  "machine-usage": {
    columns: ["startedAt", "endedAt", "machineId", "studentId"],
    query: (range: DateRange) =>
      prisma.machineUsageLog.findMany({
        where: { startedAt: range },
        orderBy: { startedAt: "asc" },
      }),
  },
};

type SourceKey = keyof typeof SOURCES;

function parseDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const HEADER_LABELS: Record<string, string> = {
  scannedValue: "Scanned Number",
  studentId: "Student Record ID",
};

function toCsv(rows: Record<string, unknown>[], columns: string[]) {
  const escape = (value: unknown) => {
    if (value === null || value === undefined) return "";
    const text = value instanceof Date ? value.toISOString() : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = rows.map((row) => columns.map((c) => escape(row[c])).join(","));
  const headers = columns.map((c) => HEADER_LABELS[c] ?? c);
  return [headers.join(","), ...lines].join("\n");
}

export async function loader({ request }: LoaderFunctionArgs) {
  const user = await getUser(request);
  const roles = (user?.roles ?? "")
    .split(",")
    .map((role) => role.trim().toLowerCase());
  if (!user || !roles.some((role) => EXPORT_ROLES.includes(role))) {
    throw new Response("Forbidden", { status: 403 });
  }
  // A super admin reset this password for them, so it is not private. Nothing
  // here works until they choose their own.
  if (user.mustChangePassword) {
    throw redirect("/change-password?redirectTo=%2Fadmin%2Fexport");
  }

  const url = new URL(request.url);
  const type = url.searchParams.get("type") ?? "";
  const source = SOURCES[type as SourceKey];
  if (!source) return new Response("Unknown export type", { status: 400 });

  const start = parseDate(url.searchParams.get("start"));
  const end = parseDate(url.searchParams.get("end"));
  if (!start || !end) {
    return new Response("Start and end dates are required", { status: 400 });
  }
  const oldestDay = new Date(
    `${retentionCutoff(await getRetentionDays()).toISOString().slice(0, 10)}T00:00:00Z`,
  );
  if (start < oldestDay) {
    return new Response("Start date is past the retention period", { status: 400 });
  }
  if (end < start) {
    return new Response("End date must be on or after the start date", { status: 400 });
  }
  if ((end.getTime() - start.getTime()) / DAY_MS > MAX_DAYS) {
    return new Response(`Choose a range of ${MAX_DAYS} days or less`, { status: 400 });
  }

  // The end date is included, so the range runs up to the start of the next day.
  const rows = await source.query({ gte: start, lt: new Date(end.getTime() + DAY_MS) });
  const csv = toCsv(rows as Record<string, unknown>[], source.columns);

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="${type}-${url.searchParams.get("start")}-to-${url.searchParams.get("end")}.csv"`,
    },
  });
}