import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "./prisma";
import { indiaWhatsAppNumber } from "./aisensy";

/**
 * WhatsApp through Meta's Cloud API directly (no AiSensy in between).
 * A number is connected once with Embedded Signup; Meta returns a business token that is kept encrypted.
 * Connections with no orgId belong to Anekio and send for every school that has not connected its own number.
 */

const GRAPH = "https://graph.facebook.com";

export function whatsappCloudConfig() {
  const appId = process.env.META_APP_ID?.trim() || "";
  const configId = process.env.META_WA_CONFIG_ID?.trim() || "";
  const appSecret = process.env.META_APP_SECRET?.trim() || "";
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || "";
  const graphVersion = process.env.META_GRAPH_VERSION?.trim() || "v23.0";
  return { appId, configId, appSecret, verifyToken, graphVersion, signupReady: Boolean(appId && configId && appSecret) };
}

function tokenKey() {
  const value = process.env.WHATSAPP_TOKEN_SECRET || process.env.APP_JWT_SECRET || process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET is missing.");
  return createHash("sha256").update(`whatsapp:${value}`).digest();
}

function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", tokenKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decrypt(value: string) {
  const [iv, tag, encrypted] = String(value || "").split(".");
  if (!iv || !tag || !encrypted) return "";
  const decipher = createDecipheriv("aes-256-gcm", tokenKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64url")), decipher.final()]).toString("utf8");
}

async function graph<T = Record<string, unknown>>(path: string, token: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}) {
  const { graphVersion } = whatsappCloudConfig();
  const url = new URL(`${GRAPH}/${graphVersion}/${path.replace(/^\//, "")}`);
  for (const [key, value] of Object.entries(init.query || {})) url.searchParams.set(key, value);
  const res = await fetch(url, {
    method: init.method || "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const raw = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok || body.error) {
    const err = (body.error || {}) as { message?: string; error_user_msg?: string; code?: number };
    throw new Error(err.error_user_msg || err.message || `Meta returned ${res.status}`);
  }
  return body as T;
}

/**
 * Embedded Signup gives a short-lived code; trade it for the business token.
 * A popup code needs no redirect_uri. When the SDK ran as a page redirect (phones, blocked popups) the code is
 * tied to the page it came from, so Meta then asks for that exact address: try the pages the browser reported.
 */
async function exchangeCode(code: string, redirectUris: string[] = []) {
  const { appId, appSecret, graphVersion } = whatsappCloudConfig();
  let lastError = "";
  // null: no redirect_uri at all; "": present but empty (what Meta's own PHP SDK sends for JS SDK codes).
  const tries: (string | null)[] = [null, "", ...new Set(redirectUris.filter(Boolean))];
  for (const redirectUri of tries) {
    const url = new URL(`${GRAPH}/${graphVersion}/oauth/access_token`);
    url.searchParams.set("client_id", appId);
    url.searchParams.set("client_secret", appSecret);
    url.searchParams.set("code", code);
    if (redirectUri !== null) url.searchParams.set("redirect_uri", redirectUri);
    const res = await fetch(url);
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: { message?: string } };
    if (res.ok && body.access_token) return body.access_token;
    lastError = body.error?.message || "Meta did not return a token. Please connect again.";
    if (!/redirect_uri/i.test(lastError)) break;
  }
  throw new Error(lastError);
}

/** Addresses the signup page could have used as redirect_uri, from what the browser sent. */
function redirectCandidates(raw: unknown) {
  const out: string[] = [];
  for (const value of String(raw || "").split("|")) {
    try {
      const url = new URL(value.trim());
      if (!/^https?:$/.test(url.protocol)) continue;
      out.push(url.href, `${url.origin}${url.pathname}`, `${url.origin}/`);
    } catch {
      /* not a URL */
    }
  }
  return out.slice(0, 6);
}

async function sharedWabaIds(token: string) {
  const { appId, appSecret } = whatsappCloudConfig();
  const body = await graph<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>("debug_token", `${appId}|${appSecret}`, {
    query: { input_token: token },
  });
  const scopes = body.data?.granular_scopes || [];
  const pick = (scope: string) => scopes.find((s) => s.scope === scope)?.target_ids || [];
  return [...new Set([...pick("whatsapp_business_management"), ...pick("whatsapp_business_messaging")])];
}

export async function connectWhatsApp(
  input: { code?: unknown; wabaId?: unknown; phoneNumberId?: unknown; businessId?: unknown; mode?: unknown; pageUrl?: unknown; orgId?: string | null },
  actorEmail: string
) {
  if (!whatsappCloudConfig().signupReady) throw new Error("Set META_APP_ID, META_WA_CONFIG_ID and META_APP_SECRET on the server first.");
  const code = String(input.code || "").trim();
  let wabaId = String(input.wabaId || "").trim();
  let phoneNumberId = String(input.phoneNumberId || "").trim();
  const coexistence = input.mode === "coexistence";
  if (!code) throw new Error("Meta did not finish the signup. Please try again.");

  const token = await exchangeCode(code, redirectCandidates(input.pageUrl));
  // The popup's session message sometimes does not arrive; the token itself says which WhatsApp account was shared.
  if (!wabaId) wabaId = (await sharedWabaIds(token))[0] || "";
  if (!wabaId) throw new Error("Meta did not share a WhatsApp account. Run Connect again and finish every step, including choosing the number.");
  if (!phoneNumberId) {
    const numbers = await graph<{ data?: { id: string }[] }>(`${wabaId}/phone_numbers`, token);
    phoneNumberId = numbers.data?.[0]?.id || "";
    if (!phoneNumberId) throw new Error("No phone number was found in the connected WhatsApp account.");
  }

  // Webhooks (delivery status, replies) only arrive once our app is subscribed to the account.
  await graph(`${wabaId}/subscribed_apps`, token, { method: "POST" });

  // A new number must be registered with a two-step PIN before it can send. Coexistence numbers stay on the app.
  let pin = "";
  if (!coexistence) {
    pin = String(randomInt(100000, 1000000));
    await graph(`${phoneNumberId}/register`, token, { method: "POST", body: { messaging_product: "whatsapp", pin } });
  }

  const info = await graph<{ display_phone_number?: string; verified_name?: string }>(phoneNumberId, token, {
    query: { fields: "display_phone_number,verified_name" },
  }).catch(() => ({} as { display_phone_number?: string; verified_name?: string }));

  const data = {
    orgId: input.orgId ?? null,
    wabaId,
    businessId: String(input.businessId || "").trim(),
    displayPhone: info.display_phone_number || "",
    verifiedName: info.verified_name || "",
    coexistence,
    encryptedToken: encrypt(token),
    encryptedPin: pin ? encrypt(pin) : "",
    status: "CONNECTED",
    lastError: "",
    connectedBy: actorEmail,
  };
  const row = await prisma.whatsAppConnection.upsert({ where: { phoneNumberId }, create: { ...data, phoneNumberId }, update: data });
  await prisma.saasAuditEvent.create({
    data: { actorEmail, action: "WHATSAPP_CONNECTED", entityType: "WHATSAPP", entityId: row.id, detail: `${row.displayPhone || phoneNumberId}${coexistence ? " · with WhatsApp Business app" : ""}` },
  });
  return row;
}

export async function disconnectWhatsApp(id: string, actorEmail: string) {
  const row = await prisma.whatsAppConnection.update({ where: { id }, data: { status: "DISCONNECTED" } });
  await prisma.saasAuditEvent.create({ data: { actorEmail, action: "WHATSAPP_DISCONNECTED", entityType: "WHATSAPP", entityId: id, detail: row.displayPhone || row.phoneNumberId } });
  return row;
}

export async function listWhatsAppConnections() {
  return prisma.whatsAppConnection.findMany({ orderBy: [{ status: "asc" }, { createdAt: "desc" }] });
}

/** The school's own connected number, else Anekio's number. */
async function senderFor(orgId?: string | null) {
  if (orgId) {
    const own = await prisma.whatsAppConnection.findFirst({ where: { orgId, status: "CONNECTED" }, orderBy: { updatedAt: "desc" } });
    if (own) return own;
  }
  return prisma.whatsAppConnection.findFirst({ where: { orgId: null, status: "CONNECTED" }, orderBy: { updatedAt: "desc" } });
}

export async function whatsappCloudReady(orgId?: string | null) {
  return Boolean(await senderFor(orgId));
}

export async function listWhatsAppTemplates(connectionId: string) {
  const row = await prisma.whatsAppConnection.findUnique({ where: { id: connectionId } });
  if (!row) return [];
  const body = await graph<{ data?: { name: string; status: string; language: string; category: string; rejected_reason?: string; components?: { type: string; text?: string }[] }[] }>(
    `${row.wabaId}/message_templates`,
    decrypt(row.encryptedToken),
    { query: { fields: "name,status,language,category,rejected_reason,components", limit: "200" } }
  );
  return (body.data || []).map((t) => ({
    name: t.name,
    status: t.status,
    language: t.language,
    category: t.category,
    rejectedReason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : "",
    text: t.components?.find((c) => c.type === "BODY")?.text || "",
  }));
}

/** `tag` is stored with the send (e.g. "absent:<studentId>:<date>") so the same alert is not sent twice. */
export async function sendWhatsAppTemplate(opts: { phone?: string | null; template: string; language: string; params?: string[]; orgId?: string | null; tag?: string }) {
  const sender = await senderFor(opts.orgId);
  if (!sender) throw new Error("No WhatsApp number is connected. Connect one in Anekio Admin → WhatsApp.");
  const to = indiaWhatsAppNumber(opts.phone);
  if (!to) throw new Error("Phone is missing or not a valid Indian number");
  const template = opts.template.trim();
  if (!template) throw new Error("Choose a template.");
  const params = (opts.params || []).map((text) => ({ type: "text", text: String(text) }));
  try {
    const body = await graph<{ messages?: { id: string }[] }>(`${sender.phoneNumberId}/messages`, decrypt(sender.encryptedToken), {
      method: "POST",
      body: {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: { name: template, language: { code: opts.language || "en" }, ...(params.length ? { components: [{ type: "body", parameters: params }] } : {}) },
      },
    });
    const waMessageId = body.messages?.[0]?.id || "";
    await prisma.whatsAppEvent.create({ data: { phoneNumberId: sender.phoneNumberId, kind: "SENT", waMessageId, status: "sent", peerPhone: to, template, body: opts.tag || "" } });
    return { waMessageId, from: sender.displayPhone };
  } catch (e) {
    const error = e instanceof Error ? e.message : "WhatsApp send failed";
    await prisma.whatsAppEvent.create({ data: { phoneNumberId: sender.phoneNumberId, kind: "SENT", status: "failed", peerPhone: to, template, body: opts.tag || "", error: error.slice(0, 500) } });
    throw e;
  }
}

export async function recentWhatsAppEvents(limit = 25) {
  return prisma.whatsAppEvent.findMany({ orderBy: { createdAt: "desc" }, take: limit });
}

export function verifyWhatsAppSignature(rawBody: Buffer, header: string | undefined) {
  const { appSecret } = whatsappCloudConfig();
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`);
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

type WebhookValue = {
  metadata?: { phone_number_id?: string };
  statuses?: { id?: string; status?: string; recipient_id?: string; errors?: { title?: string; message?: string }[] }[];
  messages?: { id?: string; from?: string; type?: string; text?: { body?: string }; button?: { text?: string } }[];
};

/** Store what Meta reports; never throw, Meta retries on errors. */
export async function recordWhatsAppWebhook(payload: unknown) {
  const entries = ((payload as { entry?: { changes?: { field?: string; value?: WebhookValue }[] }[] })?.entry || []).flatMap((e) => e.changes || []);
  const rows: { phoneNumberId: string; kind: string; waMessageId: string; status: string; peerPhone: string; body: string; error: string }[] = [];
  for (const change of entries) {
    const value = change.value || {};
    const phoneNumberId = value.metadata?.phone_number_id || "";
    for (const s of value.statuses || []) {
      const err = s.errors?.[0];
      rows.push({ phoneNumberId, kind: "STATUS", waMessageId: s.id || "", status: s.status || "", peerPhone: s.recipient_id || "", body: "", error: (err?.message || err?.title || "").slice(0, 500) });
    }
    for (const m of value.messages || []) {
      rows.push({ phoneNumberId, kind: "MESSAGE", waMessageId: m.id || "", status: m.type || "", peerPhone: m.from || "", body: (m.text?.body || m.button?.text || "").slice(0, 2000), error: "" });
    }
    if (!value.statuses?.length && !value.messages?.length) {
      rows.push({ phoneNumberId, kind: String(change.field || "OTHER").toUpperCase().slice(0, 40), waMessageId: "", status: "", peerPhone: "", body: "", error: "" });
    }
  }
  if (rows.length) await prisma.whatsAppEvent.createMany({ data: rows });
  return rows.length;
}

/**
 * Connect a number that is already in Meta (e.g. joined through the WhatsApp Business app) with a
 * permanent system-user token. No Embedded Signup and no phone registration: the number keeps its state.
 */
export async function connectWhatsAppManual(input: { wabaId?: unknown; token?: unknown; phoneNumberId?: unknown; coexistence?: unknown; orgId?: string | null }, actorEmail: string) {
  const wabaId = String(input.wabaId || "").trim();
  const token = String(input.token || "").trim();
  if (!/^\d{6,}$/.test(wabaId)) throw new Error("Enter the WhatsApp account ID (numbers only).");
  if (token.length < 50) throw new Error("Paste the full system user token.");
  const numbers = await graph<{ data?: { id: string; display_phone_number?: string; verified_name?: string }[] }>(`${wabaId}/phone_numbers`, token, {
    query: { fields: "id,display_phone_number,verified_name" },
  });
  const wanted = String(input.phoneNumberId || "").trim();
  const number = (numbers.data || []).find((n) => !wanted || n.id === wanted);
  if (!number) throw new Error(wanted ? "That phone number ID is not in this WhatsApp account." : "No phone number is in this WhatsApp account yet.");
  await graph(`${wabaId}/subscribed_apps`, token, { method: "POST" });
  const data = {
    orgId: input.orgId ?? null,
    wabaId,
    displayPhone: number.display_phone_number || "",
    verifiedName: number.verified_name || "",
    coexistence: input.coexistence === "1" || input.coexistence === "on" || input.coexistence === true,
    encryptedToken: encrypt(token),
    status: "CONNECTED",
    lastError: "",
    connectedBy: actorEmail,
  };
  const row = await prisma.whatsAppConnection.upsert({ where: { phoneNumberId: number.id }, create: { ...data, phoneNumberId: number.id }, update: data });
  await prisma.saasAuditEvent.create({ data: { actorEmail, action: "WHATSAPP_CONNECTED", entityType: "WHATSAPP", entityId: row.id, detail: `${row.displayPhone || number.id} · manual token` } });
  return row;
}

type TemplateDef = { name: string; hi: string; en: string; example: string[] };

/** Anekio's standard Utility templates. Variable order is the same in both languages. */
export const ANEKIO_TEMPLATES: TemplateDef[] = [
  {
    name: "fee_due_reminder",
    hi: "नमस्ते {{1}} जी,\n{{2}} की ओर से सूचना: {{3}} ({{4}}) की {{5}} तक की फीस ₹{{6}} बकाया है।\nभुगतान की जानकारी: {{7}}\nकृपया समय पर जमा करें। धन्यवाद।",
    en: "Dear {{1}},\nThis is a reminder from {{2}}: fees of ₹{{6}} for {{3}} ({{4}}) are due up to {{5}}.\nPayment details: {{7}}\nPlease pay on time. Thank you.",
    example: ["Ramesh Kumar", "Sri Ramakrishna School", "Aarav Kumar", "LKG-A", "November 2026", "1500", "https://app.anekio.com/pay/abc123"],
  },
  {
    name: "fee_due_reminder_upi",
    hi: "नमस्ते {{1}} जी,\n{{2}} की ओर से सूचना: {{3}} ({{4}}) की {{5}} तक की फीस ₹{{6}} बकाया है।\nUPI से भुगतान करें: {{7}}\nभुगतान के बाद स्क्रीनशॉट स्कूल को भेजें। धन्यवाद।",
    en: "Dear {{1}},\nThis is a reminder from {{2}}: fees of ₹{{6}} for {{3}} ({{4}}) are due up to {{5}}.\nPay by UPI: {{7}}\nAfter paying, please send the screenshot to the school. Thank you.",
    example: ["Ramesh Kumar", "Sri Ramakrishna School", "Aarav Kumar", "LKG-A", "November 2026", "1500", "srkschool@sbi"],
  },
  {
    name: "fee_overdue_reminder",
    hi: "नमस्ते {{1}} जी,\n{{2}} की ओर से सूचना: {{3}} ({{4}}) की फीस ₹{{5}} की अंतिम तिथि {{6}} निकल चुकी है।\nभुगतान की जानकारी: {{7}}\nकृपया जल्द जमा करें। धन्यवाद।",
    en: "Dear {{1}},\nThis is a reminder from {{2}}: fees of ₹{{5}} for {{3}} ({{4}}) were due on {{6}} and are still unpaid.\nPayment details: {{7}}\nPlease pay at the earliest. Thank you.",
    example: ["Ramesh Kumar", "Sri Ramakrishna School", "Aarav Kumar", "LKG-A", "1500", "10 December 2026", "https://app.anekio.com/pay/abc123"],
  },
  {
    name: "fee_payment_received",
    hi: "नमस्ते {{1}} जी,\n{{2}} को {{3}} की फीस ₹{{4}} प्राप्त हुई। रसीद नंबर: {{5}}\nरसीद देखें: {{6}}\nधन्यवाद।",
    en: "Dear {{1}},\n{{2}} has received ₹{{4}} towards the fees of {{3}}. Receipt no: {{5}}\nView receipt: {{6}}\nThank you.",
    example: ["Ramesh Kumar", "Sri Ramakrishna School", "Aarav Kumar", "1500", "RCPT/26-27/00001", "https://app.anekio.com/receipt/abc123"],
  },
  {
    name: "student_absent_alert",
    hi: "नमस्ते {{1}} जी,\n{{2}} की ओर से सूचना: आज {{3}} को {{4}} ({{5}}) स्कूल में अनुपस्थित है।\nकोई जानकारी हो तो स्कूल से संपर्क करें: {{6}}\nधन्यवाद।",
    en: "Dear {{1}},\nThis is a message from {{2}}: {{4}} ({{5}}) is absent from school today, {{3}}.\nFor any information, please contact the school: {{6}}\nThank you.",
    example: ["Ramesh Kumar", "Sri Ramakrishna School", "29 November 2026", "Aarav Kumar", "LKG-A", "9876543210"],
  },
  {
    name: "school_notice",
    hi: "नमस्ते {{1}} जी,\n{{2}} की ओर से सूचना:\n{{3}}\nधन्यवाद।",
    en: "Dear {{1}},\nThis is a message from {{2}}:\n{{3}}\nThank you.",
    example: ["Ramesh Kumar", "Sri Ramakrishna School", "The school will remain closed on 2 December for Guru Nanak Jayanti."],
  },
  {
    name: "subscription_renewal_reminder",
    hi: "नमस्ते {{1}} जी,\n{{2}} का Anekio प्लान {{3}} को समाप्त हो रहा है।\nबिना रुकावट जारी रखने के लिए यहाँ रिन्यू करें: {{4}}\n– टीम Anekio",
    en: "Dear {{1}},\nThe Anekio plan for {{2}} ends on {{3}}.\nTo continue without interruption, please renew here: {{4}}\n– Team Anekio",
    example: ["Sandip Kumar", "Sri Ramakrishna School", "31 December 2026", "https://anekio.com/pay/abc123"],
  },
];

/** Templates a school's own number gets. The renewal reminder is Anekio writing to the school, so it stays on Anekio's number. */
export const SCHOOL_TEMPLATE_NAMES = ANEKIO_TEMPLATES.map((t) => t.name).filter((name) => name !== "subscription_renewal_reminder");

/** Create Anekio templates in both languages on the connected account; existing ones are skipped. */
export async function submitAnekioTemplates(connectionId: string, names?: string[]) {
  const row = await prisma.whatsAppConnection.findUnique({ where: { id: connectionId } });
  if (!row) throw new Error("Connect a number first.");
  const token = decrypt(row.encryptedToken);
  const existing = await graph<{ data?: { name: string; language: string }[] }>(`${row.wabaId}/message_templates`, token, { query: { fields: "name,language", limit: "200" } });
  const have = new Set((existing.data || []).map((t) => `${t.name}:${t.language}`));
  const results: { template: string; language: string; result: string }[] = [];
  for (const t of ANEKIO_TEMPLATES.filter((row) => !names || names.includes(row.name))) {
    for (const [language, text] of [["hi", t.hi], ["en", t.en]] as const) {
      if (have.has(`${t.name}:${language}`)) {
        results.push({ template: t.name, language, result: "already there" });
        continue;
      }
      try {
        const body = await graph<{ status?: string }>(`${row.wabaId}/message_templates`, token, {
          method: "POST",
          body: { name: t.name, language, category: "UTILITY", components: [{ type: "BODY", text, example: { body_text: [t.example] } }] },
        });
        results.push({ template: t.name, language, result: body.status || "submitted" });
      } catch (e) {
        results.push({ template: t.name, language, result: `error: ${e instanceof Error ? e.message : "failed"}` });
      }
    }
  }
  return results;
}

/** Create one template from the admin form. Body uses {{1}}, {{2}}…; samples are given in order with "|". */
export async function createWhatsAppTemplate(input: { id?: unknown; name?: unknown; language?: unknown; category?: unknown; body?: unknown; samples?: unknown }) {
  const row = await prisma.whatsAppConnection.findUnique({ where: { id: String(input.id || "") } });
  if (!row) throw new Error("Connect a number first.");
  const name = String(input.name || "").trim().toLowerCase();
  if (!/^[a-z0-9_]{3,60}$/.test(name)) throw new Error("Template name: lowercase letters, numbers and _ only, like school_notice.");
  const language = String(input.language || "en").trim();
  const category = ["UTILITY", "MARKETING"].includes(String(input.category)) ? String(input.category) : "UTILITY";
  const text = String(input.body || "").replace(/\r\n/g, "\n").trim();
  if (!text) throw new Error("Write the message text.");
  const count = new Set(text.match(/\{\{\d+\}\}/g) || []).size;
  const samples = String(input.samples || "").split("|").map((v) => v.trim()).filter(Boolean);
  if (samples.length !== count) throw new Error(`The text has ${count} variable(s); give exactly ${count} sample value(s), separated by |.`);
  const body = await graph<{ id?: string; status?: string; category?: string }>(`${row.wabaId}/message_templates`, decrypt(row.encryptedToken), {
    method: "POST",
    body: { name, language, category, components: [{ type: "BODY", text, ...(count ? { example: { body_text: [samples] } } : {}) }] },
  });
  return { name, language, status: body.status || "PENDING", category: body.category || category };
}

/** Message counts for the last 30 days, for the admin overview. */
export async function whatsAppStats() {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [sent, failedSends, statuses, replies] = await Promise.all([
    prisma.whatsAppEvent.count({ where: { kind: "SENT", status: "sent", createdAt: { gte: since } } }),
    prisma.whatsAppEvent.count({ where: { kind: "SENT", status: "failed", createdAt: { gte: since } } }),
    prisma.whatsAppEvent.groupBy({ by: ["status"], where: { kind: "STATUS", createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.whatsAppEvent.count({ where: { kind: "MESSAGE", createdAt: { gte: since } } }),
  ]);
  const by = (s: string) => statuses.find((r) => r.status === s)?._count._all || 0;
  return { sent, delivered: by("delivered") + by("read"), read: by("read"), failed: failedSends + by("failed"), replies };
}

/**
 * Has the school added a payment method for its WhatsApp account? Meta bills the account's owner.
 * "unknown" when Meta does not say (the card then only shows the link).
 */
export async function whatsAppPaymentStatus(connectionId: string): Promise<"added" | "missing" | "unknown"> {
  const row = await prisma.whatsAppConnection.findUnique({ where: { id: connectionId } });
  if (!row) return "unknown";
  try {
    const body = await graph<{ primary_funding_id?: string }>(row.wabaId, decrypt(row.encryptedToken), { query: { fields: "primary_funding_id" } });
    return body.primary_funding_id ? "added" : "missing";
  } catch {
    return "unknown";
  }
}
