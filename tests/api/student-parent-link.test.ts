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

async function act(token: string, op: string, body: Record<string, unknown> = {}) {
  return request(app).post("/api/v1/act").set({ Authorization: `Bearer ${token}` }).send({ op, ...body });
}

describe.sequential("edit student: wrong parent number, link to the parent already here", () => {
  const classId = "class-link";
  const studentId = "student-link";
  const edit = (body: Record<string, unknown>) =>
    act(officeToken, "updateStudent", {
      studentId,
      name: "Link Kid",
      admissionNo: "ADM-LINK",
      classId,
      dateOfBirth: "2016-01-01",
      parentName: "Typed Name",
      address: "",
      ...body,
    });

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL;
    process.env.JWT_SECRET = "student-parent-link-test-secret-long-enough";
    database = createPushedTestDatabase();
    vi.resetModules();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    app = (await import("../../server/index")).default;
    officeToken = (await request(app).post("/api/v1/login").send({ login: fixture.users.office.email, password: fixture.password })).body.token;
    await prisma.class.create({ data: { id: classId, name: "Link", section: "A" } });
    await prisma.student.create({ data: { id: studentId, classId, admissionNo: "ADM-LINK", name: "Link Kid" } });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("a wrong number made its own parent login", async () => {
    expect((await edit({ parentId: "", parentPhone: "9000000001" })).status).toBe(200);
    const student = await prisma.student.findUniqueOrThrow({ where: { id: studentId } });
    expect(student.parentId).toBeTruthy();
    expect(student.parentId).not.toBe("parent-pari");
  });

  it("typing the sibling's number without linking says to link, and changes nothing", async () => {
    const before = await prisma.student.findUniqueOrThrow({ where: { id: studentId } });
    const res = await edit({ parentId: before.parentId, parentPhone: "9876540003" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Pari Parent.*Link/);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: studentId } })).parentId).toBe(before.parentId);
  });

  it("Link moves the student to that parent and leaves their details as they were", async () => {
    const res = await edit({ parentId: "parent-pari", parentPhone: "9876540003", parentEmail: "typed@x.test" });
    expect(res.status).toBe(200);
    expect((await prisma.student.findUniqueOrThrow({ where: { id: studentId } })).parentId).toBe("parent-pari");
    const pari = await prisma.parent.findUniqueOrThrow({ where: { id: "parent-pari" }, include: { user: true } });
    expect(pari).toMatchObject({ phone: "9876540003", address: "1 Fixture Road", city: "Bengaluru" });
    expect(pari.user).toMatchObject({ name: "Pari Parent", email: "parent.fixture@school.test" });
  });

  it("after linking, editing the student as usual still updates that parent", async () => {
    const res = await edit({ parentId: "parent-pari", parentPhone: "9876540003", parentName: "Pari P", address: "2 New Road" });
    expect(res.status).toBe(200);
    expect(await prisma.parent.findUniqueOrThrow({ where: { id: "parent-pari" }, include: { user: true } })).toMatchObject({
      address: "2 New Road",
      user: expect.objectContaining({ name: "Pari P" }),
    });
  });

  const parentOf = async () => (await prisma.student.findUniqueOrThrow({ where: { id: studentId } })).parentId;
  const pari = () => prisma.parent.findUniqueOrThrow({ where: { id: "parent-pari" }, include: { user: true, students: true } });

  it("without Unlink, an empty mobile never drops the parent", async () => {
    expect((await edit({ parentId: "", parentPhone: "", parentName: "" })).status).toBe(200);
    expect(await parentOf()).toBe("parent-pari");
  });

  it("Unlink with no mobile leaves the student without a parent; the parent and their other child stay", async () => {
    const before = await pari();
    expect((await edit({ parentId: "", unlinkParent: true, parentPhone: "", parentName: "" })).status).toBe(200);
    expect(await parentOf()).toBeNull();
    const after = await pari();
    expect(after.students.map((s) => s.id)).toContain(fixture.studentId);
    expect(after.students.map((s) => s.id)).not.toContain(studentId);
    expect(after).toMatchObject({ phone: before.phone, address: before.address });
    expect(after.user.name).toBe(before.user.name);
  });

  it("Unlink and type that parent's number again: links back, their details untouched", async () => {
    const before = await pari();
    expect((await edit({ parentId: "", unlinkParent: true, parentPhone: "9876540003", parentName: "Someone Else", address: "Typed road" })).status).toBe(200);
    expect(await parentOf()).toBe("parent-pari");
    const after = await pari();
    expect(after).toMatchObject({ phone: before.phone, address: before.address });
    expect(after.user.name).toBe(before.user.name);
  });

  it("Unlink and type a new number: a new parent for this student only; the old parent keeps their number", async () => {
    expect((await edit({ parentId: "", unlinkParent: true, parentPhone: "9000000777", parentName: "New Guardian" })).status).toBe(200);
    const newParentId = await parentOf();
    expect(newParentId).toBeTruthy();
    expect(newParentId).not.toBe("parent-pari");
    const created = await prisma.parent.findUniqueOrThrow({ where: { id: newParentId! }, include: { user: true } });
    expect(created).toMatchObject({ phone: "9000000777" });
    expect(created.user.name).toBe("New Guardian");
    expect((await pari()).phone).toBe("9876540003");
  });
});
