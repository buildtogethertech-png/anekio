import type { PrismaClient } from "@prisma/client";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShiftMark, ShiftPart } from "../../lib/payroll";
import { seedPortalFixture, type PortalFixture } from "../support/factories";
import { createPushedTestDatabase, type TestDatabase } from "../support/test-database";

const morning: ShiftPart = { shiftId: "m", name: "Morning", startTime: "07:30", endTime: "08:30", graceMinutes: 10 };
const dayShift: ShiftPart = { shiftId: "d", name: "Day", startTime: "10:00", endTime: "13:00", graceMinutes: 10 };

let app: Express;
let prisma: PrismaClient;
let database: TestDatabase;
let fixture: PortalFixture;
let office = "";
let M = "";
let D = "";
const guard = { kind: "staff" as const, id: "staff-guard" };
const today = "2026-11-04";
const at = (hhmm: string, date = today) => vi.setSystemTime(new Date(`${date}T${hhmm}:00+05:30`));
const act = (op: string, body: Record<string, unknown> = {}) => request(app).post("/api/v1/act").set({ Authorization: `Bearer ${office}` }).send({ op, ...body });
const person = async () => (await request(app).get("/api/v1/record").set({ Authorization: `Bearer ${office}` })).body.staff.find((p: { id: string }) => p.id === guard.id);
const day = async (date = today) => (await person()).days.find((d: { date: string }) => d.date === date);
const mark = (row: Record<string, unknown>, date = today) => act("markStaffAttendance", { date, rows: [{ ...guard, status: "PRESENT", ...row }] });
const names = async (date: string) => {
  const span = (await person()).shifts.filter((s: { from: string }) => s.from <= date).pop();
  return [span?.name, ...(span?.more ?? []).map((m: { name: string }) => m.name)].filter(Boolean);
};

describe.sequential("one person in two shifts", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("06:00");
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL;
    process.env.JWT_SECRET = "two-shifts-test-secret-with-enough-length";
    database = createPushedTestDatabase();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    app = (await import("../../server/index")).default;
    office = (await request(app).post("/api/v1/login").send({ login: fixture.users.office.email, password: fixture.password })).body.token;
    await prisma.staffMember.create({ data: { id: guard.id, name: "Ramesh", title: "Guard", employeeId: "S-901" } });
    M = (await act("saveStaffShift", { name: "Morning", startTime: "07:30", endTime: "08:30", graceMinutes: 10 })).body.id;
    D = (await act("saveStaffShift", { name: "Day", startTime: "10:00", endTime: "13:00", graceMinutes: 10 })).body.id;
  }, 90_000);
  beforeEach(async () => {
    await prisma.staffDay.deleteMany({});
  });
  afterAll(async () => {
    vi.useRealTimers();
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("adds a second shift, and still moves when asked to", async () => {
    await act("assignStaffShift", { shiftId: D, people: [guard] });
    await act("assignStaffShift", { shiftId: M, people: [guard] });
    expect(await names(today)).toEqual(["Morning"]);
    await act("assignStaffShift", { shiftId: D, people: [guard], keep: true });
    expect(await names(today)).toEqual(["Morning", "Day"]);
  });

  it("refuses two shifts at the same time", async () => {
    const clash = (await act("saveStaffShift", { name: "Office", startTime: "08:00", endTime: "12:00", graceMinutes: 10 })).body.id;
    expect((await act("assignStaffShift", { shiftId: clash, people: [guard], keep: true })).body.error).toMatch(/Ramesh is in Morning, which overlaps Office/);
    expect((await act("saveStaffShift", { id: M, name: "Morning", startTime: "07:30", endTime: "10:30", graceMinutes: 10 })).body.error).toMatch(/Ramesh is also in Day/);
    expect(await names(today)).toEqual(["Morning", "Day"]);
  });

  it("lets the office mark each shift on its own", async () => {
    at("08:00");
    await mark({ shifts: [{ shiftId: M, status: "PRESENT" }] });
    expect(await day()).toMatchObject({ status: "PRESENT" });
    at("11:00");
    await mark({ shifts: [{ shiftId: M, status: "PRESENT" }, { shiftId: D, status: "ABSENT" }] });
    expect(await day()).toMatchObject({ status: "HALF_DAY" });
    await mark({ shifts: [{ shiftId: D, status: "PRESENT", inAt: "10:25", outAt: "13:00" }] });
    expect(await day()).toMatchObject({ status: "LATE", inAt: "10:25", outAt: "13:00" });
    expect((await day()).shiftMarks.map((m: ShiftMark) => m.status)).toEqual(["PRESENT", "LATE"]);
  });

  it("does not wipe a check in made after the office opened the screen", async () => {
    at("11:00");
    await prisma.staffDay.create({
      data: { staffId: guard.id, date: new Date(`${today}T12:00:00+05:30`), status: "PRESENT", computedStatus: "PRESENT", inAt: "07:30", inVia: "location",
        shiftMarksJson: JSON.stringify([{ ...morning, shiftId: M, status: "PRESENT", inAt: "07:30", outAt: "08:30", via: "location" }, { ...dayShift, shiftId: D, status: "PRESENT", inAt: "10:01", outAt: "", via: "location" }]) },
    });
    await mark({ seenInAt: "07:30", shifts: [{ shiftId: M, status: "PRESENT", seenInAt: "07:30" }, { shiftId: D, status: "ABSENT", seenInAt: "" }] });
    expect((await day()).shiftMarks[1]).toMatchObject({ status: "PRESENT", inAt: "10:01" });
  });

  it("works with an app that sends one mark for the day", async () => {
    at("14:00");
    await mark({ inAt: "07:35", outAt: "13:02" });
    expect(await day()).toMatchObject({ status: "PRESENT", inAt: "07:35", outAt: "13:02" });
    await mark({ inAt: "07:35", outAt: "13:02", seenInAt: "07:35" });
    expect((await day()).shiftMarks.map((m: ShiftMark) => m.status)).toEqual(["PRESENT", "PRESENT"]);
    await mark({ status: "ABSENT" });
    expect(await day()).toMatchObject({ status: "ABSENT", inAt: "" });
    await mark({ status: "LEAVE" });
    expect(await day()).toMatchObject({ status: "LEAVE" });
  });

  it("keeps a result the office set by hand", async () => {
    at("14:00");
    const shifts = [{ shiftId: M, status: "ABSENT" }, { shiftId: D, status: "PRESENT", inAt: "10:00" }];
    await mark({ shifts });
    expect((await day()).status).toBe("HALF_DAY");
    await act("correctStaffAttendance", { ...guard, date: today, status: "PRESENT", reason: "Was on school work" });
    await mark({ seenInAt: "10:00", shifts: [{ shiftId: M, status: "ABSENT" }, { shiftId: D, status: "PRESENT", seenInAt: "10:00" }] });
    expect((await day()).status).toBe("PRESENT");
  });

  it("takes a phone check in for each shift", async () => {
    const teacher = (await request(app).post("/api/v1/login").send({ login: fixture.users.teacher.email, password: fixture.password })).body.token;
    const tara = { kind: "teacher", id: "teacher-tara" };
    const school = { lat: 12.9716, lng: 77.5946 };
    expect((await act("saveStaffAttendanceSetup", { qr: false, location: true, ...school, radiusM: 150 })).status).toBe(200);
    at("06:00");
    await act("assignStaffShift", { shiftId: M, people: [tara] });
    await act("assignStaffShift", { shiftId: D, people: [tara], keep: true });
    const tap = async (time: string) => {
      at(time);
      const res = await request(app).post("/api/v1/act").set({ Authorization: `Bearer ${teacher}` }).send({ op: "markStaffAttendanceHere", ...school, accuracy: 10 });
      expect(res.status).toBe(200);
      return res.body;
    };
    const self = async () => (await request(app).get("/api/v1/record").set({ Authorization: `Bearer ${teacher}` })).body.staffAttendanceSelf;
    expect(await tap("07:31")).toMatchObject({ checkedOut: false, inAt: "07:31", status: "PRESENT", shift: "Morning" });
    expect(await tap("08:31")).toMatchObject({ checkedOut: true, outAt: "08:31" });
    expect((await self()).today).toMatchObject({ inAt: "07:31", outAt: "08:31" });
    expect(await tap("10:30")).toMatchObject({ checkedOut: false, inAt: "10:30", outAt: "", status: "LATE", shift: "Day" });
    const now = await self();
    expect(now.today).toMatchObject({ marked: true, inAt: "10:30", outAt: "" });
    expect(now.shift).toMatchObject({ name: "Day" });
    await tap("13:00");
    const row = await prisma.staffDay.findFirstOrThrow({ where: { teacherId: tara.id } });
    expect(row).toMatchObject({ status: "LATE", inAt: "07:31", outAt: "13:00", inVia: "location", outVia: "location" });
    expect(JSON.parse(row.outLogJson)).toHaveLength(2);
    const month = (await request(app).post("/api/v1/act").set({ Authorization: `Bearer ${teacher}` }).send({ op: "myAttendanceMonth", month: "2026-11" })).body;
    expect(month.days.find((d: { date: string }) => d.date === today)).toMatchObject({ minutes: 60 + 150, lateMin: 30 });
  });

  it("new times apply today, a planned move stays, and past days keep their marks", async () => {
    at("11:00");
    await mark({ shifts: [{ shiftId: M, status: "PRESENT", inAt: "07:30" }, { shiftId: D, status: "PRESENT", inAt: "10:20" }] });
    expect((await day()).status).toBe("LATE");
    await act("saveStaffShift", { id: D, name: "Day", startTime: "10:15", endTime: "13:00", graceMinutes: 10 });
    expect((await day()).status).toBe("PRESENT");
    at("11:00", "2026-11-05");
    await act("assignStaffShift", { shiftId: null, leave: D, people: [guard], from: "2026-11-06" });
    expect([await names("2026-11-05"), await names("2026-11-06")]).toEqual([["Morning", "Day"], ["Morning"]]);
    expect((await act("removeStaffShift", { id: M })).body.moved).toBe(2); // Ramesh and Tara
    expect([await names(today), await names("2026-11-05"), await names("2026-11-06")]).toEqual([["Morning", "Day"], ["Day"], []]);
    expect((await day()).shiftMarks).toHaveLength(2);
  });
});
