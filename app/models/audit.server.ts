import { prisma } from "~/db.server";

export async function logAdminAction({
  actorId,
  action,
  entityType,
  entityId,
  details,
}: {
  actorId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: string | null;
}) {
  return prisma.adminAuditLog.create({
    data: { actorId, action, entityType, entityId, details },
  });
}