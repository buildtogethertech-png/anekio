import { prisma } from "./prisma";
import { can, type AccessUser } from "./permissions";
import { orgHasFeature } from "./org-features";
import { currentTenantOrg } from "./tenant-context";
import { publicOrigin } from "./utils";
import {
  ANEKIO_TEMPLATES,
  SCHOOL_TEMPLATE_NAMES,
  connectWhatsApp,
  disconnectWhatsApp,
  listWhatsAppTemplates,
  sendWhatsAppTemplate,
  submitAnekioTemplates,
  whatsAppPaymentStatus,
  whatsappCloudConfig,
} from "./whatsapp-cloud";

/**
 * WhatsApp from the school's own number (Beta, switched on per school in Anekio Admin).
 * The school connects its number once from Settings → WhatsApp; Anekio's templates are then
 * sent to Meta on the school's own account, and the school pays Meta for its messages.
 */

function need(user: AccessUser, key: string) {
  if (!can(user, key)) throw new Error("No access.");
}

const TEMPLATE_LABEL: Record<string, string> = {
  fee_due_reminder: "Fee reminder",
  fee_due_reminder_upi: "Fee reminder (UPI)",
  fee_overdue_reminder: "Overdue fee",
  fee_payment_received: "Payment received",
  student_absent_alert: "Absent alert",
  school_notice: "School notice",
};

/** "5-A", or "5" when the class has no section. */
export function classLabel(c: { name: string; section: string }) {
  return c.section && c.section !== "—" ? `${c.name}-${c.section}` : c.name;
}

async function ownConnection() {
  const orgId = currentTenantOrg();
  if (!orgId) return null;
  return prisma.whatsAppConnection.findFirst({ where: { orgId, status: "CONNECTED" }, orderBy: { updatedAt: "desc" } });
}

/** The school's connected number, only when the Beta is on for this school. */
export async function schoolWhatsApp() {
  if (!(await orgHasFeature("whatsapp"))) return null;
  return ownConnection();
}

const approvedCache = new Map<string, { at: number; approved: Set<string> }>();

async function approvedTemplates(connectionId: string, fresh = false) {
  const hit = approvedCache.get(connectionId);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.approved;
  const list = await listWhatsAppTemplates(connectionId).catch(() => []);
  const approved = new Set(list.filter((t) => t.status === "APPROVED").map((t) => `${t.name}:${t.language}`));
  approvedCache.set(connectionId, { at: Date.now(), approved });
  return approved;
}

/** Send one Anekio template from the school's number, in English, or Hindi when only that is approved. */
export async function sendSchoolTemplate(input: { template: string; phone?: string | null; params: string[]; tag?: string }) {
  const connection = await schoolWhatsApp();
  if (!connection) throw new Error("Connect the school's WhatsApp in Settings → WhatsApp first.");
  const approved = await approvedTemplates(connection.id);
  const language = approved.has(`${input.template}:en`) ? "en" : approved.has(`${input.template}:hi`) ? "hi" : "";
  if (!language) throw new Error(`Meta has not approved the "${TEMPLATE_LABEL[input.template] || input.template}" message yet. It usually takes a few minutes to a day.`);
  return sendWhatsAppTemplate({ phone: input.phone, template: input.template, language, params: input.params, orgId: connection.orgId, tag: input.tag });
}

async function schoolName() {
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { name: true } });
  return config?.name || "School";
}

/** Fee reminder / pay link from the school's number. */
export async function sendSchoolFeeDue(input: {
  phone?: string | null;
  parentName: string;
  studentName: string;
  classLabel: string;
  range: string;
  amount: number;
  payUrl: string;
}) {
  return sendSchoolTemplate({
    template: "fee_due_reminder",
    phone: input.phone,
    params: [input.parentName, await schoolName(), input.studentName, input.classLabel || "-", input.range, String(input.amount), input.payUrl],
  });
}

/** "Payment received" with the receipt link. Never throws: collecting a fee must not fail because of WhatsApp. */
export async function notifyReceiptOnWhatsApp(receiptId: string) {
  try {
    if (!(await schoolWhatsApp())) return;
    const receipt = await prisma.feeReceipt.findUnique({
      where: { id: receiptId },
      include: {
        student: { include: { parent: { include: { user: true } } } },
        parent: { include: { user: true } },
        allocations: { include: { invoice: { include: { student: { select: { name: true } } } } } },
      },
    });
    if (!receipt || receipt.status !== "ACTIVE") return;
    const parent = receipt.parent || receipt.student.parent;
    if (!parent?.phone) return;
    const children = [...new Set(receipt.allocations.map((row) => row.invoice.student.name))];
    await sendSchoolTemplate({
      template: "fee_payment_received",
      phone: parent.phone,
      params: [
        parent.user.name || receipt.student.name,
        await schoolName(),
        children.length ? children.join(", ") : receipt.student.name,
        String(receipt.amount),
        receipt.receiptNo,
        `${publicOrigin()}/pay/r/${receipt.shareToken}`,
      ],
      tag: `receipt:${receipt.id}`,
    });
  } catch (error) {
    console.error("[whatsapp] receipt message failed", error instanceof Error ? error.message : error);
  }
}

function longDate(stamp: string) {
  const [y, m, d] = stamp.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

/** Absent alert to each absent student's parent, once per student per day. Never throws. */
export async function notifyAbsentOnWhatsApp(studentIds: string[], stamp: string) {
  try {
    if (!studentIds.length) return;
    const connection = await schoolWhatsApp();
    if (!connection) return;
    const tags = studentIds.map((id) => `absent:${id}:${stamp}`);
    const already = await prisma.whatsAppEvent.findMany({
      where: { phoneNumberId: connection.phoneNumberId, kind: "SENT", status: "sent", body: { in: tags } },
      select: { body: true },
    });
    const done = new Set(already.map((row) => row.body));
    const students = await prisma.student.findMany({
      where: { id: { in: studentIds } },
      include: { class: true, parent: { include: { user: true } } },
    });
    const config = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { name: true, phone: true } });
    for (const student of students) {
      const tag = `absent:${student.id}:${stamp}`;
      if (done.has(tag) || !student.parent?.phone) continue;
      await sendSchoolTemplate({
        template: "student_absent_alert",
        phone: student.parent.phone,
        params: [student.parent.user.name || "Parent", config?.name || "School", longDate(stamp), student.name, classLabel(student.class), config?.phone || "-"],
        tag,
      }).catch((error) => console.error("[whatsapp] absent alert failed", error instanceof Error ? error.message : error));
    }
  } catch (error) {
    console.error("[whatsapp] absent alerts failed", error instanceof Error ? error.message : error);
  }
}

function metaLinks(wabaId: string, businessId: string) {
  const business = businessId ? `&business_id=${encodeURIComponent(businessId)}` : "";
  return {
    paymentUrl: `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${encodeURIComponent(wabaId)}${business}`,
    managerUrl: `https://business.facebook.com/wa/manage/home/?waba_id=${encodeURIComponent(wabaId)}${business}`,
  };
}

/** Everything the Settings → WhatsApp card shows. */
export async function schoolWhatsAppStatusCore(user: AccessUser) {
  need(user, "school.edit");
  const enabled = await orgHasFeature("whatsapp");
  if (!enabled) return { enabled: false as const };
  const cfg = whatsappCloudConfig();
  const signup = { appId: cfg.appId, configId: cfg.configId, graphVersion: cfg.graphVersion, ready: cfg.signupReady };
  const connection = await ownConnection();
  if (!connection) return { enabled: true as const, signup, connection: null, templates: [], payment: "unknown" as const, ready: false };
  const list = await listWhatsAppTemplates(connection.id).catch(() => null);
  const templates = SCHOOL_TEMPLATE_NAMES.map((name) => {
    const rows = (list || []).filter((t) => t.name === name);
    const of = (language: string) => rows.find((t) => t.language === language)?.status || "";
    return { name, label: TEMPLATE_LABEL[name] || name, en: of("en"), hi: of("hi") };
  });
  if (list) approvedCache.set(connection.id, { at: Date.now(), approved: new Set(list.filter((t) => t.status === "APPROVED").map((t) => `${t.name}:${t.language}`)) });
  const payment = await whatsAppPaymentStatus(connection.id);
  const approvedCount = templates.filter((t) => t.en === "APPROVED" || t.hi === "APPROVED").length;
  return {
    enabled: true as const,
    signup,
    connection: {
      id: connection.id,
      displayPhone: connection.displayPhone,
      verifiedName: connection.verifiedName,
      coexistence: connection.coexistence,
      connectedAt: connection.createdAt,
      ...metaLinks(connection.wabaId, connection.businessId),
    },
    templatesReachable: Boolean(list),
    templates,
    payment,
    ready: approvedCount > 0 && payment !== "missing",
  };
}

async function needBeta(user: AccessUser) {
  need(user, "school.edit");
  if (!(await orgHasFeature("whatsapp"))) throw new Error("WhatsApp is not switched on for this school yet.");
}

/** After Meta's Embedded Signup popup: save the number for this school and send Anekio's templates for approval. */
export async function connectSchoolWhatsAppCore(
  user: AccessUser,
  input: { code?: string; wabaId?: string; phoneNumberId?: string; businessId?: string; mode?: string; pageUrl?: string }
) {
  await needBeta(user);
  const orgId = currentTenantOrg();
  if (!orgId) throw new Error("School missing.");
  const actor = user.email || user.name || user.id;
  const row = await connectWhatsApp({ ...input, orgId }, actor);
  await prisma.whatsAppConnection.updateMany({ where: { orgId, status: "CONNECTED", id: { not: row.id } }, data: { status: "DISCONNECTED" } });
  approvedCache.delete(row.id);
  const results = await submitAnekioTemplates(row.id, SCHOOL_TEMPLATE_NAMES).catch((e) => [
    { template: "all", language: "", result: `error: ${e instanceof Error ? e.message : "failed"}` },
  ]);
  const failed = results.filter((r) => r.result.startsWith("error"));
  return { displayPhone: row.displayPhone, templatesSent: results.length - failed.length, templatesFailed: failed.length };
}

/** Send any missing or rejected templates again. */
export async function resubmitSchoolWhatsAppTemplatesCore(user: AccessUser) {
  await needBeta(user);
  const connection = await ownConnection();
  if (!connection) throw new Error("Connect WhatsApp first.");
  approvedCache.delete(connection.id);
  const results = await submitAnekioTemplates(connection.id, SCHOOL_TEMPLATE_NAMES);
  const failed = results.filter((r) => r.result.startsWith("error"));
  if (failed.length && failed.length === results.length) throw new Error(failed[0].result.slice(7));
  return { sent: results.length - failed.length, failed: failed.length };
}

export async function disconnectSchoolWhatsAppCore(user: AccessUser) {
  await needBeta(user);
  const connection = await ownConnection();
  if (!connection) return;
  await disconnectWhatsApp(connection.id, user.email || user.name || user.id);
  approvedCache.delete(connection.id);
}

/** A sample fee reminder to a phone the office types, to see it arrive. */
export async function testSchoolWhatsAppCore(user: AccessUser, input: { phone?: string }) {
  await needBeta(user);
  const sample = ANEKIO_TEMPLATES.find((t) => t.name === "fee_due_reminder")!.example;
  const sent = await sendSchoolTemplate({
    template: "fee_due_reminder",
    phone: input.phone,
    params: [user.name || sample[0], await schoolName(), sample[2], sample[3], sample[4], sample[5], `${publicOrigin()}/pay/test`],
  });
  return { from: sent.from };
}
