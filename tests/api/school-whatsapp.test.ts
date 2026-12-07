import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedPortalFixture, type PortalFixture } from "../support/factories";
import { createPushedTestDatabase, type TestDatabase } from "../support/test-database";
import type { AccessUser } from "../../lib/permissions";

let prisma: PrismaClient;
let database: TestDatabase;
let fixture: PortalFixture;
let wa: typeof import("../../lib/school-whatsapp");
let features: typeof import("../../lib/org-features");
let tenant: typeof import("../../lib/tenant-context");

const ORG = "org-wa";
const office = { id: "user-wa-office", orgId: ORG, name: "Ojas", email: "office@wa.test", role: "ADMIN", roleName: "Admin", roleId: "", portal: "OFFICE", permissions: ["school.edit"] } as unknown as AccessUser;

type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let templates: { name: string; status: string; language: string; category: string }[] = [];
let funding = "";

/** Meta's Graph API, answered from memory. */
function fakeMeta(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input);
  const method = init?.method || "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  calls.push({ url, method, body });
  const json = (data: unknown) => Promise.resolve(new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } }));
  if (url.includes("/oauth/access_token")) {
    const params = new URL(url).searchParams;
    // A code from a page redirect (phones) only works with that page's exact address.
    if (params.get("code") === "redirect-code" && params.get("redirect_uri") !== "https://app.anekio.test/school?tab=whatsapp") {
      return Promise.resolve(new Response(JSON.stringify({ error: { message: "Error validating verification code. Please make sure your redirect_uri is identical to the one you used in the OAuth dialog request" } }), { status: 400 }));
    }
    return json({ access_token: "school-token-xyz" });
  }
  if (url.includes("/subscribed_apps")) return json({ success: true });
  if (url.includes("/message_templates") && method === "GET") return json({ data: templates });
  if (url.includes("/message_templates") && method === "POST") return json({ id: "t1", status: "PENDING", category: "UTILITY" });
  if (url.includes("/pn-school/messages")) return json({ messages: [{ id: `wamid.${calls.length}` }] });
  if (/\/pn-school\?/.test(url)) return json({ display_phone_number: "+91 98765 43210", verified_name: "WA Test School" });
  if (/\/waba-school\?/.test(url)) return json(funding ? { id: "waba-school", primary_funding_id: funding } : { id: "waba-school" });
  return Promise.resolve(new Response(JSON.stringify({ error: { message: `unexpected ${method} ${url}` } }), { status: 400 }));
}

/** Run as the school, the way a request from its office does. */
function asSchool<T>(work: () => Promise<T>) {
  return tenant.runWithoutTenant(async () => {
    tenant.setTenantOrg(ORG);
    return work();
  });
}

const sends = () => calls.filter((c) => c.url.includes("/messages") && c.method === "POST");

describe.sequential("WhatsApp from the school's own number", () => {
  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "school-whatsapp-test-secret-with-enough-entropy";
    process.env.META_APP_ID = "app-1";
    process.env.META_APP_SECRET = "secret-1";
    process.env.META_WA_CONFIG_ID = "config-1";
    process.env.PUBLIC_URL = "https://app.anekio.test";
    database = createPushedTestDatabase();
    vi.resetModules();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    wa = await import("../../lib/school-whatsapp");
    features = await import("../../lib/org-features");
    tenant = await import("../../lib/tenant-context");
    await prisma.saasOrg.create({ data: { id: ORG, schoolName: "WA Test School", ownerName: "Owner", ownerEmail: "owner@wa.test", ownerPhone: "9000000000" } });
    const parentRole = (await prisma.user.findUniqueOrThrow({ where: { id: fixture.users.parent.id } })).roleId;
    await asSchool(async () => {
      await prisma.schoolConfig.create({ data: { id: "school", name: "WA Test School", phone: "9000000001" } });
      await prisma.class.create({ data: { id: "class-wa", name: "5", section: "A" } });
      await prisma.user.create({
        data: { id: "user-wa-parent", email: "parent@wa.test", password: "x", name: "Ramesh Kumar", roleId: parentRole, parent: { create: { id: "parent-wa", phone: "9876500001" } } },
      });
      await prisma.student.create({ data: { id: "student-wa", classId: "class-wa", admissionNo: "WA-1", name: "Aarav Kumar", parentId: "parent-wa" } });
      await prisma.student.create({ data: { id: "student-wa-2", classId: "class-wa", admissionNo: "WA-2", name: "No Parent" } });
    });
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    await prisma?.$disconnect();
    database?.cleanup();
  });

  beforeEach(() => {
    calls = [];
    funding = "";
    templates = [];
    vi.stubGlobal("fetch", vi.fn(fakeMeta));
  });

  it("is off for every school until Anekio Admin turns it on", async () => {
    expect(await features.orgHasFeature("whatsapp", ORG)).toBe(false);
    expect(await asSchool(() => wa.schoolWhatsAppStatusCore(office))).toEqual({ enabled: false });
    await expect(asSchool(() => wa.connectSchoolWhatsAppCore(office, { code: "c" }))).rejects.toThrow(/not switched on/);

    await features.setOrgFeature(ORG, "whatsapp", true, "admin@anekio.com");
    expect(await features.orgHasFeature("whatsapp", ORG)).toBe(true);
    const audit = await prisma.saasAuditEvent.findFirst({ where: { orgId: ORG, action: "FEATURE_ON" } });
    expect(audit?.entityId).toBe("whatsapp");
    await expect(features.setOrgFeature(ORG, "nope", true, "admin@anekio.com")).rejects.toThrow(/Unknown feature/);
  });

  it("connects the school's number and sends Anekio's templates to Meta on its account", async () => {
    const res = await asSchool(() =>
      wa.connectSchoolWhatsAppCore(office, { code: "meta-code", wabaId: "waba-school", phoneNumberId: "pn-school", businessId: "biz-1", mode: "coexistence" })
    );
    expect(res).toMatchObject({ displayPhone: "+91 98765 43210", templatesFailed: 0 });

    const row = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { phoneNumberId: "pn-school" } });
    expect(row).toMatchObject({ orgId: ORG, wabaId: "waba-school", coexistence: true, status: "CONNECTED" });
    expect(row.encryptedToken).not.toContain("school-token-xyz");
    // A coexistence number stays on the phone app: no registration call.
    expect(calls.some((c) => c.url.includes("/register"))).toBe(false);

    const submitted = calls.filter((c) => c.url.includes("/message_templates") && c.method === "POST").map((c) => `${c.body?.name}:${c.body?.language}`);
    expect(submitted).toHaveLength(12);
    expect(submitted).toContain("fee_due_reminder:en");
    expect(submitted).toContain("student_absent_alert:hi");
    expect(submitted).toContain("school_notice:en");
    expect(submitted.some((t) => t.startsWith("subscription_renewal_reminder"))).toBe(false);
  });

  it("connects with a code from a phone, where Meta wants the page address back", async () => {
    const res = await asSchool(() =>
      wa.connectSchoolWhatsAppCore(office, { code: "redirect-code", wabaId: "waba-school", phoneNumberId: "pn-school", mode: "coexistence", pageUrl: "https://app.anekio.test/school?tab=whatsapp" })
    );
    expect(res.displayPhone).toBe("+91 98765 43210");
    const tries = calls.filter((c) => c.url.includes("/oauth/access_token")).map((c) => new URL(c.url).searchParams.get("redirect_uri"));
    expect(tries).toEqual([null, "", "https://app.anekio.test/school?tab=whatsapp"]);
  });

  it("shows each step's state, including whether Meta has a payment method", async () => {
    templates = [
      { name: "fee_due_reminder", status: "APPROVED", language: "en", category: "UTILITY" },
      { name: "fee_due_reminder", status: "PENDING", language: "hi", category: "UTILITY" },
      { name: "student_absent_alert", status: "REJECTED", language: "en", category: "UTILITY" },
    ];
    const missing = await asSchool(() => wa.schoolWhatsAppStatusCore(office));
    if (!missing.enabled) throw new Error("expected enabled");
    expect(missing.connection?.displayPhone).toBe("+91 98765 43210");
    expect(missing.connection?.paymentUrl).toContain("asset_id=waba-school");
    expect(missing.payment).toBe("missing");
    expect(missing.ready).toBe(false);
    expect(missing.templates.find((t) => t.name === "fee_due_reminder")).toMatchObject({ en: "APPROVED", hi: "PENDING" });
    expect(missing.templates.find((t) => t.name === "fee_payment_received")).toMatchObject({ en: "", hi: "" });

    funding = "fund-1";
    const added = await asSchool(() => wa.schoolWhatsAppStatusCore(office));
    if (!added.enabled) throw new Error("expected enabled");
    expect(added.payment).toBe("added");
    expect(added.ready).toBe(true);
  });

  it("sends a fee reminder from the school's number with the approved template", async () => {
    templates = [{ name: "fee_due_reminder", status: "APPROVED", language: "en", category: "UTILITY" }];
    await asSchool(() =>
      wa.sendSchoolFeeDue({ phone: "98765 00001", parentName: "Ramesh Kumar", studentName: "Aarav Kumar", classLabel: "5-A", range: "November 2026", amount: 1500, payUrl: "https://app.anekio.test/pay/abc" })
    );
    const [send] = sends();
    expect(send.url).toContain("/pn-school/messages");
    expect(send.body).toMatchObject({ to: "919876500001", type: "template" });
    const template = send.body?.template as { name: string; language: { code: string }; components: { parameters: { text: string }[] }[] };
    expect(template.name).toBe("fee_due_reminder");
    expect(template.language.code).toBe("en");
    expect(template.components[0].parameters.map((p) => p.text)).toEqual([
      "Ramesh Kumar",
      "WA Test School",
      "Aarav Kumar",
      "5-A",
      "November 2026",
      "1500",
      "https://app.anekio.test/pay/abc",
    ]);
  });

  it("says plainly when Meta has not approved a message yet", async () => {
    templates = [{ name: "fee_due_reminder", status: "PENDING", language: "en", category: "UTILITY" }];
    // The approved list is cached for a few minutes; a fresh status read refreshes it.
    await asSchool(() => wa.schoolWhatsAppStatusCore(office));
    await expect(
      asSchool(() => wa.sendSchoolFeeDue({ phone: "9876500001", parentName: "R", studentName: "A", classLabel: "5-A", range: "Nov", amount: 1, payUrl: "x" }))
    ).rejects.toThrow(/not approved the "Fee reminder" message yet/);
    expect(sends()).toHaveLength(0);
  });

  it("sends the absent alert once per student per day, only to students with a parent phone", async () => {
    templates = [{ name: "student_absent_alert", status: "APPROVED", language: "hi", category: "UTILITY" }];
    await asSchool(() => wa.schoolWhatsAppStatusCore(office));
    await asSchool(() => wa.notifyAbsentOnWhatsApp(["student-wa", "student-wa-2"], "2026-11-30"));
    await asSchool(() => wa.notifyAbsentOnWhatsApp(["student-wa"], "2026-11-30"));
    expect(sends()).toHaveLength(1);
    const template = sends()[0].body?.template as { language: { code: string }; components: { parameters: { text: string }[] }[] };
    expect(template.language.code).toBe("hi");
    expect(template.components[0].parameters.map((p) => p.text)).toEqual(["Ramesh Kumar", "WA Test School", "30 November 2026", "Aarav Kumar", "5-A", "9000000001"]);
    const event = await prisma.whatsAppEvent.findFirst({ where: { body: "absent:student-wa:2026-11-30" } });
    expect(event?.status).toBe("sent");
  });

  it("sends nothing once the switch is off again, even with the number connected", async () => {
    templates = [{ name: "fee_due_reminder", status: "APPROVED", language: "en", category: "UTILITY" }];
    await features.setOrgFeature(ORG, "whatsapp", false, "admin@anekio.com");
    expect(await asSchool(() => wa.schoolWhatsApp())).toBeNull();
    await asSchool(() => wa.notifyAbsentOnWhatsApp(["student-wa"], "2026-12-01"));
    expect(sends()).toHaveLength(0);
    await features.setOrgFeature(ORG, "whatsapp", true, "admin@anekio.com");
  });

  it("never uses another school's number", async () => {
    const other = await tenant.runWithoutTenant(async () => {
      tenant.setTenantOrg("org-other");
      return wa.schoolWhatsApp();
    });
    expect(other).toBeNull();
  });

  it("disconnects", async () => {
    await asSchool(() => wa.disconnectSchoolWhatsAppCore(office));
    expect((await prisma.whatsAppConnection.findUniqueOrThrow({ where: { phoneNumberId: "pn-school" } })).status).toBe("DISCONNECTED");
    expect(await asSchool(() => wa.schoolWhatsApp())).toBeNull();
  });
});
