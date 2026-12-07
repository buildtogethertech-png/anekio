import { prisma } from "./prisma";
import { currentTenantOrg } from "./tenant-context";

/** Beta features Anekio Admin can switch on for one school at a time. */
export const ORG_FEATURES = [
  { key: "whatsapp", label: "WhatsApp from the school's own number", hint: "Settings → WhatsApp: connect the school's number; reminders, receipts and absent alerts go from it." },
] as const;

export type OrgFeature = (typeof ORG_FEATURES)[number]["key"];

export function parseOrgFeatures(raw?: string | null): OrgFeature[] {
  try {
    const list = JSON.parse(raw || "[]");
    if (!Array.isArray(list)) return [];
    return ORG_FEATURES.map((f) => f.key).filter((key) => list.includes(key));
  } catch {
    return [];
  }
}

export async function orgHasFeature(feature: OrgFeature, orgId: string | null | undefined = currentTenantOrg()) {
  if (!orgId) return false;
  const org = await prisma.saasOrg.findUnique({ where: { id: orgId }, select: { features: true } });
  return parseOrgFeatures(org?.features).includes(feature);
}

export async function setOrgFeature(orgId: string, feature: string, on: boolean, actorEmail: string) {
  const def = ORG_FEATURES.find((f) => f.key === feature);
  if (!def) throw new Error("Unknown feature.");
  const org = await prisma.saasOrg.findUnique({ where: { id: orgId }, select: { features: true } });
  if (!org) throw new Error("Organisation not found.");
  const current = new Set(parseOrgFeatures(org.features));
  if (on) current.add(def.key);
  else current.delete(def.key);
  await prisma.saasOrg.update({ where: { id: orgId }, data: { features: JSON.stringify([...current]) } });
  await prisma.saasAuditEvent.create({
    data: { orgId, actorEmail, action: on ? "FEATURE_ON" : "FEATURE_OFF", entityType: "FEATURE", entityId: def.key, detail: def.label },
  });
}
