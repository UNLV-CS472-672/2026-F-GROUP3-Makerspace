import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { Form } from "@remix-run/react";

import { getUser } from "~/session.server";

const EXPORT_ROLES = ["admin", "super admin"];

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
  return null;
}

export default function ExportPage() {
  return (
    <div className="min-h-screen bg-[#0f0f0f] p-8 text-white">
      <h1 className="mb-6 text-xl font-bold">Export logs</h1>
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
          <input type="date" name="start" required className="mt-1 w-full rounded bg-[#c00000] px-3 py-2" />
        </label>
        <label className="block text-sm">
          End date
          <input type="date" name="end" required className="mt-1 w-full rounded bg-[#c00000] px-3 py-2" />
        </label>
        <button type="submit" className="rounded bg-[#c00000] px-5 py-2 text-sm font-semibold">
          Download CSV
        </button>
      </Form>
    </div>
  );
}