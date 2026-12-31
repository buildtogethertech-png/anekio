import type { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AccessUser } from "../../lib/permissions";
import { seedPortalFixture, type PortalFixture } from "../support/factories";
import { createPushedTestDatabase, type TestDatabase } from "../support/test-database";

let prisma: PrismaClient;
let database: TestDatabase;
let fixture: PortalFixture;
let officeUser: AccessUser;
let previewOnboardingRows: typeof import("../../lib/onboarding").previewOnboardingRows;
let applyOnboardingImport: typeof import("../../lib/onboarding").applyOnboardingImport;
let issueDueFeesCore: typeof import("../../lib/fee-run").issueDueFeesCore;
let issueClassFeesCore: typeof import("../../lib/core-office").issueClassFeesCore;

const classId = "class-billing-day";
const orgId = "org-billing-day";
const at = (year: number, month: number, day: number) => new Date(year, month - 1, day, 0, 0, 5);
const ymd = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

async function addStudent(id: string, data: { billingStartPeriod?: string; billingDay?: number; billingTiming?: string } = {}) {
  return prisma.student.create({
    data: { id, orgId, parentId: "parent-pari", classId, admissionNo: id, name: id, billingStartPeriod: "2027-01", ...data },
  });
}

async function monthly(studentId: string) {
  const rows = await prisma.feeInvoice.findMany({ where: { studentId, period: { startsWith: "202" } }, orderBy: { period: "asc" } });
  return rows.map((row) => ({ period: row.period, due: ymd(row.dueDate), title: row.title, amount: row.amount }));
}

/** The nightly job, once a night. */
async function runNights(from: Date, to: Date) {
  for (const night = new Date(from); night <= to; night.setDate(night.getDate() + 1)) {
    await issueDueFeesCore(new Date(night), undefined, undefined, { orgId });
  }
}

const row = (admissionnumber: string, duedate: string, extra: Record<string, string> = {}) => ({
  _row: "2",
  admissionnumber,
  previousduesamount: "9600",
  duedate,
  ...extra,
});

async function importRow(input: ReturnType<typeof row>) {
  const preview = await previewOnboardingRows(officeUser, {
    kind: "opening_balances",
    fileName: "fees.csv",
    uploadPath: "private/schools/test/onboarding/imports/fees.csv",
    rows: [input],
  });
  if (!preview.errors.length) await applyOnboardingImport(officeUser, { batchId: preview.batchId });
  return preview.errors;
}

describe.sequential("student billing day", () => {
  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL;
    process.env.JWT_SECRET = "billing-day-test-secret-with-enough-entropy";
    database = createPushedTestDatabase();
    vi.resetModules();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    await prisma.saasOrg.create({
      data: { id: orgId, schoolName: "Billing Day School", ownerName: "Office", ownerEmail: "office.fixture@school.test", ownerPhone: "9876540001" },
    });
    await prisma.user.update({ where: { id: fixture.users.office.id }, data: { orgId } });
    const office = await prisma.user.findUniqueOrThrow({ where: { id: fixture.users.office.id }, include: { role: { include: { grants: true } } } });
    officeUser = {
      id: office.id,
      name: office.name,
      email: office.email,
      role: office.role.slug,
      roleName: office.role.name,
      roleId: office.roleId,
      orgId,
      portal: "OFFICE",
      permissions: office.role.grants.map((grant) => grant.permission),
      scopes: Object.fromEntries(office.role.grants.map((grant) => [grant.permission, grant.scope || "SCHOOL"])) as AccessUser["scopes"],
      isSystemRole: true,
    };
    for (const type of ["FEE_INVOICE", "PAYMENT_RECEIPT"] as const) {
      await prisma.documentTemplate.create({
        data: { orgId, schoolId: "school", type, category: "FEES", name: type, status: "ACTIVE", activeVersion: 1, createdById: office.id, updatedById: office.id },
      });
    }
    await prisma.class.create({ data: { id: classId, orgId, name: "9", section: "Z" } });
    await prisma.feeTemplate.create({
      data: {
        orgId, classId, sessionId: "session-2026", name: "Monthly fee", startsPeriod: "2026-12", endsPeriod: "2027-06", dueDay: 10,
        lines: { create: [{ orgId, label: "Tuition", amount: 1500 }] },
      },
    });
    ({ previewOnboardingRows, applyOnboardingImport } = await import("../../lib/onboarding"));
    ({ issueDueFeesCore } = await import("../../lib/fee-run"));
    ({ issueClassFeesCore } = await import("../../lib/core-office"));
  }, 120_000);

  afterEach(async () => {
    vi.useRealTimers();
    await prisma.feeInvoice.deleteMany();
    await prisma.student.deleteMany({ where: { classId } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("bills a student without a billing day exactly as before: on the 1st, due on the class due day", async () => {
    await addStudent("plain");
    await issueDueFeesCore(at(2027, 2, 1), undefined, undefined, { orgId });
    expect(await monthly("plain")).toEqual([
      { period: "2027-01", due: "2027-01-10", title: "January 2027 · Monthly fee", amount: 1500 },
      { period: "2027-02", due: "2027-02-10", title: "February 2027 · Monthly fee", amount: 1500 },
    ]);
  });

  it("issues each student's invoice on their own night only, next to class-billed students", async () => {
    await addStudent("plain", { billingStartPeriod: "2027-02" });
    await addStudent("day-7", { billingStartPeriod: "2027-02", billingDay: 7 });
    await addStudent("day-16", { billingStartPeriod: "2027-02", billingDay: 16 });
    const billed: Record<string, string[]> = {};
    for (let day = 1; day <= 28; day += 1) {
      const before = new Set((await prisma.feeInvoice.findMany()).map((invoice) => invoice.studentId));
      await issueDueFeesCore(at(2027, 2, day), undefined, undefined, { orgId });
      const added = (await prisma.feeInvoice.findMany()).map((invoice) => invoice.studentId).filter((id) => !before.has(id));
      if (added.length) billed[day] = added;
    }
    expect(billed).toEqual({ 1: ["plain"], 7: ["day-7"], 16: ["day-16"] });
  });

  it("uses the last day of a short month and returns to the real day after it", async () => {
    for (const day of [29, 30, 31]) await addStudent(`day-${day}`, { billingDay: day });
    await runNights(at(2027, 1, 1), at(2027, 4, 30));
    const due = async (id: string) => (await monthly(id)).map((invoice) => invoice.due);
    expect(await due("day-29")).toEqual(["2027-01-29", "2027-02-28", "2027-03-29", "2027-04-29"]);
    expect(await due("day-30")).toEqual(["2027-01-30", "2027-02-28", "2027-03-30", "2027-04-30"]);
    expect(await due("day-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("catches up after a missed night and never bills a month twice", async () => {
    await addStudent("day-7", { billingDay: 7 });
    await issueDueFeesCore(at(2027, 1, 9), undefined, undefined, { orgId });
    await issueDueFeesCore(at(2027, 1, 10), undefined, undefined, { orgId });
    expect((await monthly("day-7")).map((invoice) => invoice.due)).toEqual(["2027-01-07"]);
  });

  it("makes the office issue button and the dry run follow the billing day too", async () => {
    await addStudent("day-7", { billingDay: 7 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(2027, 1, 6));
    expect(await issueDueFeesCore(new Date(), undefined, undefined, { orgId, dryRun: true })).toMatchObject({ created: 0 });
    expect((await issueClassFeesCore(officeUser, { classId })).issued).toBe(0);
    vi.setSystemTime(at(2027, 1, 7));
    expect(await issueDueFeesCore(new Date(), undefined, undefined, { orgId, dryRun: true })).toMatchObject({ created: 1, amount: 1500 });
    expect((await issueClassFeesCore(officeUser, { classId })).issued).toBe(1);
  });

  it("imports dues till 7 January, fees after the month: next invoice on 7 February", async () => {
    await addStudent("after", { billingStartPeriod: "2026-04" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(2026, 12, 31));
    expect(await importRow(row("after", "2027-01-07", { billingday: "7", feetiming: "after" }))).toEqual([]);
    const opening = await prisma.feeInvoice.findFirstOrThrow({ where: { studentId: "after", period: "OPENING" } });
    expect({ title: opening.title, due: ymd(opening.dueDate), amount: opening.amount }).toEqual({ title: "Fees till 7 January 2027", due: "2027-01-07", amount: 9600 });
    await runNights(at(2026, 12, 31), at(2027, 3, 7));
    expect(await monthly("after")).toEqual([
      { period: "2027-02", due: "2027-02-07", title: "7 Jan 2027 to 6 Feb 2027 · Monthly fee", amount: 1500 },
      { period: "2027-03", due: "2027-03-07", title: "7 Feb 2027 to 6 Mar 2027 · Monthly fee", amount: 1500 },
    ]);
  });

  it("imports dues till 7 January, fees in advance: next invoice on 7 January", async () => {
    await addStudent("advance", { billingStartPeriod: "2026-04" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(2026, 12, 31));
    expect(await importRow(row("advance", "2027-01-07", { billingday: "7", feetiming: "ADVANCE" }))).toEqual([]);
    await runNights(at(2026, 12, 31), at(2027, 2, 7));
    expect((await monthly("advance")).map(({ due, title }) => ({ due, title }))).toEqual([
      { due: "2027-01-07", title: "7 Jan 2027 to 6 Feb 2027 · Monthly fee" },
      { due: "2027-02-07", title: "7 Feb 2027 to 6 Mar 2027 · Monthly fee" },
    ]);
  });

  it("handles 31 December students billed at month end", async () => {
    await addStudent("month-end", { billingStartPeriod: "2026-04" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(2026, 12, 31));
    expect(await importRow(row("month-end", "2026-12-31", { billingday: "31", feetiming: "AFTER" }))).toEqual([]);
    await runNights(at(2026, 12, 31), at(2027, 2, 28));
    expect((await monthly("month-end")).map((invoice) => invoice.due)).toEqual(["2027-01-31", "2027-02-28"]);
  });

  it("lets a corrected sheet fix a wrong first import", async () => {
    await addStudent("fixed", { billingStartPeriod: "2026-04" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(2026, 12, 31));
    await importRow(row("fixed", "2027-01-07", { billingday: "7", feetiming: "AFTER" }));
    await importRow(row("fixed", "2027-01-07", { billingday: "7", feetiming: "ADVANCE" }));
    expect(await prisma.student.findUniqueOrThrow({ where: { id: "fixed" } })).toMatchObject({ billingStartPeriod: "2027-01", billingDay: 7, billingTiming: "ADVANCE" });
  });

  it("rejects wrong billing columns, including a due date in the wrong year", async () => {
    await addStudent("bad");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(2026, 12, 31));
    const errors = async (due: string, extra: Record<string, string>) => (await importRow(row("bad", due, extra))).join("\n");
    expect(await errors("2027-01-07", { billingday: "32", feetiming: "AFTER" })).toMatch(/1 to 31/);
    expect(await errors("2027-01-07", { billingday: "7" })).toMatch(/ADVANCE or AFTER/);
    expect(await errors("2027-01-07", { feetiming: "AFTER" })).toMatch(/needs a billing day/);
    expect(await errors("2027-01-07", { billingday: "8", feetiming: "AFTER" })).toMatch(/does not match/);
    expect(await errors("2026-01-08", { billingday: "8", feetiming: "AFTER" })).toMatch(/Check the year/);
    expect(await prisma.feeInvoice.count()).toBe(0);
  });

  it("imports a sheet without the new columns exactly as before", async () => {
    await addStudent("old-sheet", { billingStartPeriod: "2026-04" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(2026, 12, 31));
    expect(await importRow(row("old-sheet", "2027-01-07"))).toEqual([]);
    expect(await prisma.student.findUniqueOrThrow({ where: { id: "old-sheet" } })).toMatchObject({ billingStartPeriod: "2027-02", billingDay: null, billingTiming: "" });
    expect(await prisma.feeInvoice.findFirstOrThrow({ where: { studentId: "old-sheet" } })).toMatchObject({ title: "Fees till January 2027", generatedThrough: "2027-01" });
  });
});
