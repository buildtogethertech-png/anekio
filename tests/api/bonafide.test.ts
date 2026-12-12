import type { PrismaClient } from "@prisma/client";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedPortalFixture, type PortalFixture } from "../support/factories";
import { createPushedTestDatabase, type TestDatabase } from "../support/test-database";

let app: Express;
let prisma: PrismaClient;
let database: TestDatabase;
let fixture: PortalFixture;
let officeToken = "";

async function act(op: string, body: Record<string, unknown> = {}) {
  return request(app).post("/api/v1/act").set({ Authorization: `Bearer ${officeToken}` }).send({ op, ...body });
}

const base = { name: "Riya Sharma", parent: "Anil Sharma", schoolName: "Green Valley School", classLabel: "4-A", session: "2026-27", admissionNo: "1023", born: "12 March 2016", conduct: "Good", purpose: "opening a bank account" };

describe.sequential("issuing a bonafide", () => {
  const classId = "class-bf";
  const studentId = "student-bf";
  const issue = (bonafide: Record<string, unknown>, subjectId = studentId) =>
    act("issueDocument", {
      templateId: "builtin:BONAFIDE",
      subjectType: "STUDENT",
      subjectId,
      subjectLabel: "Kabir Rao",
      // What the app sends for the student is ignored: the wording comes from the record.
      data: { school: { name: "Fixture Academy" }, student: { name: "Wrong Name" }, document: {}, bonafide },
    });

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL;
    process.env.JWT_SECRET = "bonafide-test-secret-long-enough-for-jwt";
    database = createPushedTestDatabase();
    vi.resetModules();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    app = (await import("../../server/index")).default;
    officeToken = (await request(app).post("/api/v1/login").send({ login: fixture.users.office.email, password: fixture.password })).body.token;
    await prisma.class.create({ data: { id: classId, name: "5", section: "B" } });
    await prisma.student.create({
      data: { id: studentId, classId, parentId: "parent-pari", admissionNo: "ADM-BF-7", name: "Kabir Rao", gender: "Boy", dateOfBirth: new Date("2015-08-20T00:00:00.000Z") },
    });
    await prisma.student.create({ data: { id: "student-bf-left", classId, admissionNo: "ADM-BF-8", name: "Left Kid", leftOn: "2026-11-01", leftReason: "Left school" } });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("issues a numbered letter with the purpose, written from the school record", async () => {
    const res = await issue({ purpose: "BANK", conduct: "Good" });
    expect(res.status).toBe(200);
    expect(res.body.documentNumber).toMatch(/^BF\/\d{4}-\d{2}\/0001$/);
    const row = await prisma.issuedDocument.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.type).toBe("BONAFIDE");
    expect(row.renderedHtml).toContain("BONAFIDE CERTIFICATE");
    expect(row.renderedHtml).toContain("TO WHOM IT MAY CONCERN");
    expect(row.renderedHtml).toContain("Kabir Rao, son of Pari Parent, is a bonafide student of Fixture Academy.");
    expect(row.renderedHtml).toContain("Class 5-B");
    expect(row.renderedHtml).toContain("admission number ADM-BF-7");
    expect(row.renderedHtml).toContain("20 August 2015");
    expect(row.renderedHtml).toContain("for the purpose of opening a bank account.");
    expect(row.renderedHtml).not.toContain("Wrong Name");
  });

  it("can be addressed to someone, leave out conduct, and use the school's own purpose", async () => {
    const res = await issue({ purpose: "OTHER", purposeText: "applying for a gas connection.", conduct: "", addressedTo: "The Branch Manager, SBI Main Branch" });
    expect(res.status).toBe(200);
    expect(res.body.documentNumber).toMatch(/\/0002$/);
    const row = await prisma.issuedDocument.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.renderedHtml).toContain("To,\nThe Branch Manager, SBI Main Branch");
    expect(row.renderedHtml).not.toContain("TO WHOM IT MAY CONCERN");
    expect(row.renderedHtml).not.toContain("conduct and character");
    expect(row.renderedHtml).toContain("for the purpose of applying for a gas connection.");
  });

  it("lists earlier bonafides newest first, with their purpose, so the office can reprint", async () => {
    const res = await act("bonafideHistory", { studentId });
    expect(res.status).toBe(200);
    expect(res.body.issued.map((row: { purposeKey: string }) => row.purposeKey)).toEqual(["OTHER", "BANK"]);
    expect(res.body.issued[1]).toMatchObject({ status: "VALID", purpose: "opening a bank account" });
    expect(res.body.issued[1].documentUrl).toContain("/documents/");
  });

  it("a reissue keeps the purpose and gets the next number", async () => {
    const first = (await act("bonafideHistory", { studentId })).body.issued[1];
    const res = await act("reissueDocument", { id: first.id, reason: "Torn copy" });
    expect(res.status).toBe(200);
    expect(res.body.documentNumber).toMatch(/\/0003$/);
    const row = await prisma.issuedDocument.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.renderedHtml).toContain("for the purpose of opening a bank account.");
  });

  it("is refused for a student who has left, pointing to a TC", async () => {
    const res = await issue({ purpose: "BANK" }, "student-bf-left");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/left the school.*transfer certificate/);
  });
});

describe("bonafide wording", () => {
  // Imported late: lib/bonafide loads Prisma, which must see the test database first.
  const wording = async () => (await import("../../lib/bonafide")).bonafideStatement;

  it("uses son / daughter and he / she from the student's gender", async () => {
    const bonafideStatement = await wording();
    const girl = bonafideStatement({ ...base, gender: "Girl" });
    expect(girl).toContain("Riya Sharma, daughter of Anil Sharma, is a bonafide student of Green Valley School.");
    expect(girl).toContain("She is studying in Class 4-A in the academic session 2026-27, with admission number 1023, and date of birth 12 March 2016 as per school records.");
    expect(girl).toContain("Her conduct and character are good.");
    expect(girl).toContain("for the purpose of opening a bank account.");
    expect(bonafideStatement({ ...base, gender: "Male" })).toContain("son of Anil Sharma");
  });

  it("stays correct with no gender, parent, birth date, conduct or purpose", async () => {
    const bonafideStatement = await wording();
    const text = bonafideStatement({ ...base, gender: "", parent: "", born: "", conduct: "", purpose: "" });
    expect(text).toBe("This is to certify that Riya Sharma is a bonafide student of Green Valley School. The student is studying in Class 4-A in the academic session 2026-27, with admission number 1023.");
  });
});
