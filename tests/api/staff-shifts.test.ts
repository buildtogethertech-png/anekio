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
let office = "";
let teacher = "";
let evening = "";
const guard = { kind: "staff" as const, id: "staff-guard" };
const tara = { kind: "teacher" as const, id: "teacher-tara" };

const act = (token: string, op: string, body: Record<string, unknown> = {}) =>
  request(app).post("/api/v1/act").set({ Authorization: `Bearer ${token}` }).send({ op, ...body });
const person = async (id: string) => {
  const res = await request(app).get("/api/v1/record").set({ Authorization: `Bearer ${office}` });
  return res.body.staff.find((p: { id: string }) => p.id === id);
};
const day = async (id: string, date: string) => (await person(id)).days.find((d: { date: string }) => d.date === date);
const mark = (who: { kind: string; id: string }, date: string, inAt: string) =>
  act(office, "markStaffAttendance", { date, rows: [{ ...who, status: "PRESENT", inAt }] });

describe.sequential("staff shifts", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-04T09:30:00Z")); // Wednesday 3:00 PM in India
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL;
    process.env.JWT_SECRET = "staff-shifts-test-secret-with-enough-length";
    database = createPushedTestDatabase();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    app = (await import("../../server/index")).default;
    const login = async (email: string) => (await request(app).post("/api/v1/login").send({ login: email, password: fixture.password })).body.token;
    office = await login(fixture.users.office.email);
    teacher = await login(fixture.users.teacher.email);
    await prisma.staffDay.deleteMany({});
    await prisma.staffMember.create({ data: { id: guard.id, name: "Ramesh", title: "Guard", employeeId: "S-901" } });
  }, 90_000);

  afterAll(async () => {
    vi.useRealTimers();
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("marks an evening guard late on school time until he is in a shift, and fixes today when he is added", async () => {
    await mark(guard, "2026-11-03", "13:55");
    await mark(guard, "2026-11-04", "13:55");
    expect((await day(guard.id, "2026-11-04")).status).toBe("LATE");

    const made = await act(office, "saveStaffShift", { name: "Evening", startTime: "14:00", endTime: "20:00", graceMinutes: 10 });
    expect(made.status).toBe(200);
    evening = made.body.id;
    expect((await act(office, "assignStaffShift", { shiftId: evening, people: [guard] })).body.count).toBe(1);
    expect(await day(guard.id, "2026-11-04")).toMatchObject({ status: "PRESENT", startTimeUsed: "14:00" });
    expect(await day(guard.id, "2026-11-03")).toMatchObject({ status: "LATE", startTimeUsed: "08:00" });
    await mark(guard, "2026-11-04", "14:11");
    expect((await day(guard.id, "2026-11-04")).status).toBe("LATE");
  });

  it("leaves staff without a shift on school time", async () => {
    await mark(tara, "2026-11-04", "08:05");
    expect(await day(tara.id, "2026-11-04")).toMatchObject({ status: "PRESENT", startTimeUsed: "08:00" });
    expect((await person(tara.id)).shifts).toEqual([]);
  });

  it("does not touch shift days when the school's own time is changed", async () => {
    await act(office, "saveSchoolPayrollRules", { startTime: "07:30", endTime: "14:00", graceMinutes: 10 });
    expect((await day(tara.id, "2026-11-04")).status).toBe("LATE");
    expect(await day(guard.id, "2026-11-04")).toMatchObject({ status: "LATE", startTimeUsed: "14:00" });
    await act(office, "saveSchoolPayrollRules", { startTime: "08:00", endTime: "14:00", graceMinutes: 10 });
  });

  it("new shift times count from that day, never backwards", async () => {
    vi.setSystemTime(new Date("2026-11-05T11:30:00Z"));
    await mark(guard, "2026-11-05", "14:40");
    expect((await day(guard.id, "2026-11-05")).status).toBe("LATE");
    await act(office, "saveStaffShift", { id: evening, name: "Evening", startTime: "14:30", endTime: "20:30", graceMinutes: 15 });
    expect(await day(guard.id, "2026-11-05")).toMatchObject({ status: "PRESENT", startTimeUsed: "14:30" });
    await mark(guard, "2026-11-04", "14:11"); // saved again for the old day
    expect(await day(guard.id, "2026-11-04")).toMatchObject({ status: "LATE", startTimeUsed: "14:00" });
  });

  it("starts a planned move on its date and keeps a hand-corrected mark", async () => {
    await act(office, "assignStaffShift", { shiftId: evening, people: [tara], from: "2026-11-06" });
    await mark(tara, "2026-11-05", "08:30");
    expect((await day(tara.id, "2026-11-05")).status).toBe("LATE");
    await act(office, "correctStaffAttendance", { ...tara, date: "2026-11-05", status: "PRESENT", reason: "Bus was late" });
    await act(office, "assignStaffShift", { shiftId: null, people: [tara] });
    expect((await day(tara.id, "2026-11-05")).status).toBe("PRESENT");
    expect((await person(tara.id)).shifts.map((s: { from: string; shiftId: string }) => [s.from, s.shiftId])).toEqual([["2026-11-05", ""]]);
  });

  it("puts people back on school time when a shift is removed", async () => {
    expect((await act(office, "removeStaffShift", { id: evening })).body.moved).toBe(1);
    const row = await person(guard.id);
    expect(row.days.find((d: { date: string }) => d.date === "2026-11-05")).toMatchObject({ status: "LATE", startTimeUsed: "08:00" });
    expect(row.days.find((d: { date: string }) => d.date === "2026-11-04")).toMatchObject({ startTimeUsed: "14:00" });
  });

  it("refuses bad input and people without access", async () => {
    const bad = async (op: string, body: Record<string, unknown>) => (await act(office, op, body)).body.error;
    expect(await bad("saveStaffShift", { name: "Night", startTime: "22:00", endTime: "06:00", graceMinutes: 0 })).toMatch(/end after it starts/);
    expect(await bad("saveStaffShift", { name: "", startTime: "07:00", endTime: "13:00", graceMinutes: 0 })).toMatch(/name/);
    expect(await bad("saveStaffShift", { name: "A", startTime: "07:00", endTime: "13:00", graceMinutes: "" })).toMatch(/Grace/);
    expect(await bad("assignStaffShift", { shiftId: null, people: [guard], from: "2026-11-01" })).toMatch(/today or later/);
    expect(await bad("assignStaffShift", { shiftId: evening, people: [guard] })).toMatch(/removed/);
    expect(await bad("assignStaffShift", { shiftId: null, people: [{ kind: "staff", id: "nobody" }] })).toMatch(/no longer on the staff/);
    expect((await act(teacher, "saveStaffShift", { name: "X", startTime: "07:00", endTime: "13:00", graceMinutes: 0 })).body.error).toMatch(/No access/);
  });
});
