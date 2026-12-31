import { writeFileSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedPortalFixture, type PortalFixture } from "../support/factories";
import { createPushedTestDatabase, type TestDatabase } from "../support/test-database";

let prisma: PrismaClient;
let database: TestDatabase;
let fixture: PortalFixture;
let studio: typeof import("../../lib/document-studio");

async function invoiceHtml(token: string, title: string, dueDate: Date) {
  await prisma.feeInvoice.create({
    data: {
      studentId: "student-paper", classId: fixture.classId, period: token, title, amount: 3000, dueDate, shareToken: token,
      linesJson: JSON.stringify([{ label: "Tuition", kind: "FLAT", amount: 3500 }, { label: "Discount", kind: "FLAT", amount: -500 }]),
    },
  });
  const html = await studio.renderActiveFeeInvoiceTemplateHtml(token);
  if (process.env.PAPER_OUT) writeFileSync(`${process.env.PAPER_OUT}/${token}.html`, html || "");
  return html || "";
}

describe.sequential("fee paper display", () => {
  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = "fee-paper-test-secret-with-enough-entropy";
    database = createPushedTestDatabase();
    vi.resetModules();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    studio = await import("../../lib/document-studio");
    await prisma.schoolConfig.updateMany({ data: { name: "GOLDEN BELL'S RESIDENTIAL COACHING", city: "Koderma" } });
    await prisma.student.create({ data: { id: "student-paper", classId: fixture.classId, parentId: "parent-pari", admissionNo: "13", name: "AYUSH KUMAR" } });
    await prisma.documentTemplate.create({
      data: {
        schoolId: "school", type: "FEE_INVOICE", category: "FEES", name: "Fee invoice", status: "ACTIVE", activeVersion: 1, createdById: fixture.users.office.id, updatedById: fixture.users.office.id,
        versions: { create: { schoolId: "school", version: 1, layoutJson: JSON.stringify(studio.defaultLayout("FEE_INVOICE")), pageSize: "A4", orientation: "PORTRAIT", publishedById: fixture.users.office.id } },
      },
    });
  }, 120_000);

  afterAll(async () => {
    vi.useRealTimers();
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("prints the India due date, the short term and no early overdue", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-31T16:03:00+05:30"));
    const own = await invoiceHtml("2026-12", "31 Dec 2026 to 30 Jan 2027 · 5-A · Apr 2026 – Mar 2027", new Date("2026-12-31T00:00:00+05:30"));
    expect(own).toContain(">31 Dec 2026<");
    expect(own).not.toContain("30 Dec 2026");
    expect(own).toContain(">31 Dec 2026 to 30 Jan 2027<");
    expect(own).toContain("Tuition (31 Dec 2026 to 30 Jan 2027)");
    expect(own).not.toContain("Discount (");
    expect(own).not.toMatch(/>\s*Overdue/i);
    const month = await invoiceHtml("2027-01", "January 2027 · 5-A · Apr 2026 – Mar 2027", new Date("2027-01-10T00:00:00.000Z"));
    expect(month).toContain(">January 2027<");
    expect(month).not.toContain("Tuition (");
    expect(month).toContain(">10 Jan 2027<");
    vi.setSystemTime(new Date("2027-01-02T12:00:00+05:30"));
    const late = await studio.renderActiveFeeInvoiceTemplateHtml("2026-12");
    expect(late).toMatch(/Overdue/i);
  });

  it("shrinks only names that do not fit", () => {
    expect(studio.fitFontSize("SSVM", 17, 337)).toBe(17);
    const long = studio.fitFontSize("GOLDEN BELL'S RESIDENTIAL COACHING", 17, 337);
    expect(long).toBeLessThan(17);
    expect(long).toBeGreaterThan(12);
    expect(studio.fitFontSize("W".repeat(200), 20, 100)).toBe(12);
  });
});
