import { prisma } from "~/db.server";

const POLICY_ID = "default";
const DEFAULT_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function getRetentionDays() {
  const policy = await prisma.retentionPolicy.findUnique({
    where: { id: POLICY_ID },
  });
  return policy?.retentionDays ?? DEFAULT_RETENTION_DAYS;
}

export async function setRetentionDays(days: number) {
  return prisma.retentionPolicy.upsert({
    where: { id: POLICY_ID },
    update: { retentionDays: days },
    create: { id: POLICY_ID, retentionDays: days },
  });
}

export function retentionCutoff(days: number, now = new Date()) {
  return new Date(now.getTime() - days * DAY_MS);
}

export async function purgeOldLogs(now = new Date()) {
  const days = await getRetentionDays();
  const cutoff = retentionCutoff(days, now);

  const [access, adminLogin, audit, machineUsage] = await prisma.$transaction([
    prisma.accessLog.deleteMany({ where: { scannedAt: { lt: cutoff } } }),
    prisma.adminLog.deleteMany({ where: { loggedAt: { lt: cutoff } } }),
    prisma.adminAuditLog.deleteMany({ where: { occurredAt: { lt: cutoff } } }),
    prisma.machineUsageLog.deleteMany({ where: { startedAt: { lt: cutoff } } }),
  ]);

  return {
    cutoff,
    access: access.count,
    adminLogin: adminLogin.count,
    audit: audit.count,
    machineUsage: machineUsage.count,
  };
}