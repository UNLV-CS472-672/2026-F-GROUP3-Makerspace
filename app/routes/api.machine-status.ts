import { json, type LoaderFunctionArgs } from "@remix-run/node";

import { prisma } from "~/db.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const apiKey = process.env.SATELLITE_STATUS_API_KEY;
  const providedKey = request.headers.get("X-API-Key");

  if (!apiKey || !providedKey || providedKey !== apiKey) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const machineId = url.searchParams.get("machineId");

  if (!machineId) {
    return json({ error: "Missing machineId" }, { status: 400 });
  }

  const machine = await prisma.machine.findUnique({
    where: { id: machineId },
    select: {
      id: true,
      name: true,
      isActive: true,
    },
  });

  if (!machine) {
    return json({ error: "Machine not found" }, { status: 404 });
  }
  // Find any active checkout for this machine.
const activeCheckout = await prisma.machineCheckout.findFirst({
  where: {
    machineId: machine.id,
    checkedInAt: null,
  },
  select: {
    id: true,
  },
});

  return json({
  id: machine.id,
  name: machine.name,
  isActive: machine.isActive,
  checkedOut: activeCheckout !== null,
});
}