import { prisma } from "./prisma";

/**
 * One-time add-ons sold on a payment link (onboarding charge, training visit, devices).
 * Prices include GST, like plans. A link keeps the add-ons priced when it was made, so later price changes
 * never change a link that was already sent. Add-ons are paid once: they are not part of the plan price
 * and a renewal never charges them again.
 */

export type AddonLine = { id: string; name: string; amount: number; qty: number };

export function parseAddons(json: string | null | undefined): AddonLine[] {
  try {
    const rows = JSON.parse(json || "[]");
    if (!Array.isArray(rows)) return [];
    return rows
      .map((r) => ({ id: String(r?.id || ""), name: String(r?.name || "").slice(0, 80), amount: Math.max(0, Math.round(Number(r?.amount) || 0)), qty: Math.max(1, Math.round(Number(r?.qty) || 1)) }))
      .filter((r) => r.name && r.amount > 0);
  } catch {
    return [];
  }
}

export function addonsTotal(lines: AddonLine[]) {
  return lines.reduce((sum, l) => sum + l.amount * l.qty, 0);
}

export function addonLineLabel(l: AddonLine) {
  return l.qty > 1 ? `${l.name} × ${l.qty}` : l.name;
}

export async function listAddons() {
  return prisma.saasAddon.findMany({ orderBy: [{ active: "desc" }, { createdAt: "asc" }] });
}

export async function createAddon(input: Record<string, unknown>, actorEmail: string) {
  const name = String(input.name ?? "").trim().slice(0, 60);
  if (!name) throw new Error("Enter the add-on name.");
  const amount = Math.round(Number(input.amount));
  if (!Number.isFinite(amount) || amount < 1) throw new Error("Enter the add-on price in ₹.");
  const perUnit = input.perUnit === "1" || input.perUnit === "on" || input.perUnit === true;
  const note = String(input.note ?? "").trim().slice(0, 120);
  const row = await prisma.saasAddon.create({ data: { name, amount, perUnit, note, createdBy: actorEmail } });
  await prisma.saasAuditEvent.create({ data: { actorEmail, action: "ADDON_CREATED", entityType: "ADDON", entityId: row.id, detail: `${name} · ₹${amount}${perUnit ? " each" : ""}` } });
  return row;
}

export async function setAddonActive(id: string, active: boolean, actorEmail: string) {
  const row = await prisma.saasAddon.update({ where: { id }, data: { active } });
  await prisma.saasAuditEvent.create({ data: { actorEmail, action: active ? "ADDON_ENABLED" : "ADDON_DISABLED", entityType: "ADDON", entityId: id, detail: row.name } });
  return row;
}

/** Add-ons ticked on the payment-link form (`addon_<id>` = on, `addonQty_<id>` = quantity), priced now. */
export async function addonsFromForm(input: Record<string, unknown>) {
  const ids = Object.keys(input)
    .filter((k) => k.startsWith("addon_") && input[k])
    .map((k) => k.slice("addon_".length));
  if (!ids.length) return [] as AddonLine[];
  const rows = await prisma.saasAddon.findMany({ where: { id: { in: ids }, active: true } });
  return rows.map((r) => {
    const qty = r.perUnit ? Math.min(500, Math.max(1, Math.round(Number(input[`addonQty_${r.id}`]) || 1))) : 1;
    return { id: r.id, name: r.name, amount: r.amount, qty };
  });
}
