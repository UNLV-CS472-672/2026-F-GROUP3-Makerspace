import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { Form, useActionData, useLoaderData } from "@remix-run/react";

import {
  getRetentionDays,
  purgeOldLogs,
  retentionCutoff,
  setRetentionDays,
} from "~/models/retention.server";
import { getUser } from "~/session.server";

const EXPORT_ROLES = ["admin", "super admin"];

async function requireExportUser(request: Request) {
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
  return user;
}

export async function loader({ request }: LoaderFunctionArgs) {
  await requireExportUser(request);
  const retentionDays = await getRetentionDays();
  const minDate = retentionCutoff(retentionDays).toISOString().slice(0, 10);
  return { retentionDays, minDate };
}

export async function action({ request }: ActionFunctionArgs) {
  await requireExportUser(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "purge") {
    const result = await purgeOldLogs();
    const total =
      result.access + result.adminLogin + result.audit + result.machineUsage;
    return json({ message: `Purged ${total} log rows past the retention period.` });
  }

  if (intent === "retention") {
    const days = Number(formData.get("retentionDays"));
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      return json(
        { error: "Enter a whole number of days from 1 to 3650." },
        { status: 400 },
      );
    }
    await setRetentionDays(days);
    return json({ message: `Logs will be kept for ${days} days.` });
  }

  return json({ error: "Unknown action" }, { status: 400 });
}

export default function ExportPage() {
  const { retentionDays, minDate } = useLoaderData<typeof loader>();
  const actionData = useActionData<{ message?: string; error?: string }>();

  return (
    <div className="min-h-screen bg-[#0f0f0f] p-8 text-white">
      <h1 className="mb-6 text-xl font-bold">Export logs</h1>
      {actionData?.message ? (
        <p className="mb-4 text-sm text-green-400">{actionData.message}</p>
      ) : null}
      {actionData?.error ? (
        <p className="mb-4 text-sm text-red-400">{actionData.error}</p>
      ) : null}
      <Form
        method="get"
        action="/admin/export/csv"
        reloadDocument
        className="max-w-md space-y-4"
      >
        <label className="block text-sm">
          Log type
          <select name="type" className="mt-1 w-full rounded bg-[#080808] px-3 py-2">
            <option value="access">Check-ins</option>
            <option value="admin-login">Admin sign-ins</option>
            <option value="admin-audit">Admin audit</option>
            <option value="machine-usage">Machine usage</option>
          </select>
        </label>
        <label className="block text-sm">
          Start date
          <input type="date" name="start" required min={minDate} className="mt-1 w-full rounded bg-[#c00000] px-3 py-2" />
        </label>
        <label className="block text-sm">
          End date
          <input type="date" name="end" required min={minDate} className="mt-1 w-full rounded bg-[#c00000] px-3 py-2" />
        </label>
        <button type="submit" className="rounded bg-[#c00000] px-5 py-2 text-sm font-semibold">
          Download CSV
        </button>
      </Form>
      <p className="mt-2 text-xs text-gray-400">
        Logs are kept for {retentionDays} days. Older dates can&apos;t be exported.
      </p>

      <section className="mt-10 max-w-md space-y-6 border-t border-gray-800 pt-6">
        <Form method="post" className="space-y-3">
          <input type="hidden" name="intent" value="retention" />
          <label className="block text-sm">
            Keep logs for (days)
            <input
              type="number"
              name="retentionDays"
              min={1}
              max={3650}
              defaultValue={retentionDays}
              required
              className="mt-1 w-full rounded bg-[#080808] px-3 py-2"
            />
          </label>
          <button
            type="submit"
            className="rounded bg-white px-5 py-2 text-sm font-semibold text-[#c00000]"
          >
            Save retention
          </button>
        </Form>

        <Form
          method="post"
          onSubmit={(e) => {
            if (!confirm("Delete all log rows past the retention period now?")) {
              e.preventDefault();
            }
          }}
        >
          <input type="hidden" name="intent" value="purge" />
          <button
            type="submit"
            className="rounded border border-white/70 px-5 py-2 text-sm font-semibold"
          >
            Purge expired logs now
          </button>
        </Form>
      </section>
    </div>
  );
}