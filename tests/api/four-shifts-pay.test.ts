import type { PrismaClient } from "@prisma/client";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ShiftMark } from "../../lib/payroll";
import { seedPortalFixture, type PortalFixture } from "../support/factories";
import { createPushedTestDatabase, type TestDatabase } from "../support/test-database";

let app: Express;
let prisma: PrismaClient;
let database: TestDatabase;
let fixture: PortalFixture;
let office = "";
let teacher = "";
const tara = { kind: "teacher" as const, id: "teacher-tara" };
const school = { lat: 12.9716, lng: 77.5946 };
const at = (date: string, hhmm: string) => vi.setSystemTime(new Date(`${date}T${hhmm}:00+05:30`));
const login = async (email: string) => (await request(app).post("/api/v1/login").send({ login: email, password: fixture.password })).body.token;
const act = (op: string, body: Record<string, unknown> = {}, token = office) => request(app).post("/api/v1/act").set({ Authorization: `Bearer ${token}` }).send({ op, ...body });
const tap = async (date: string, times: string[]) => {
  const kinds: string[] = [];
  for (const time of times) {
    at(date, time);
    const res = await act("markStaffAttendanceHere", { ...school, accuracy: 10 }, teacher);
    expect(res.status, `${time} ${res.body.error}`).toBe(200);
    kinds.push(res.body.checkedOut ? "out" : `in ${res.body.shift}`);
  }
  return kinds;
};
async function month() {
  const { shiftsDone } = await import("../../lib/payroll");
  const body = (await request(app).get("/api/v1/record").set({ Authorization: `Bearer ${office}` })).body;
  const days = body.staff.find((p: { id: string }) => p.id === tara.id).days as { date: string; status: string; computedStatus: string; shiftMarks?: ShiftMark[] }[];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return Object.fromEntries(days.map((d) => [d.date, { status: d.status, split: shiftsDone(d, d.date < today) }]));
}

describe.sequential("four shifts a day", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-11-04", "06:00");
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL;
    process.env.JWT_SECRET = "four-shifts-test-secret-with-enough-length";
    database = createPushedTestDatabase();
    prisma = (await import("../../lib/prisma")).prisma;
    fixture = await seedPortalFixture(prisma);
    app = (await import("../../server/index")).default;
    office = await login(fixture.users.office.email);
    teacher = await login(fixture.users.teacher.email);
    expect((await act("saveStaffAttendanceSetup", { qr: false, location: true, ...school, radiusM: 150 })).status).toBe(200);
    for (const [name, startTime, endTime] of [["Morning", "07:30", "08:30"], ["Day", "10:00", "13:00"], ["Afternoon", "14:00", "16:00"], ["Evening", "18:00", "20:00"]]) {
      const { id } = (await act("saveStaffShift", { name, startTime, endTime, graceMinutes: 10 })).body;
      expect((await act("assignStaffShift", { shiftId: id, people: [tara], keep: true })).status).toBe(200);
    }
  }, 90_000);
  afterAll(async () => {
    vi.useRealTimers();
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("takes a check in and out for all four", async () => {
    expect(await tap("2026-11-04", ["07:30", "08:31", "09:58", "13:01", "13:58", "16:02", "17:55", "20:01"])).toEqual([
      "in Morning", "out", "in Day", "out", "in Afternoon", "out", "in Evening", "out",
    ]);
    at("2026-11-05", "06:00");
    expect((await month())["2026-11-04"]).toEqual({ status: "PRESENT", split: null });
  });

  it("asks for a new check in even when they forgot to check out", async () => {
    expect(await tap("2026-11-05", ["07:30", "10:20", "14:00", "18:00", "20:01"])).toEqual(["in Morning", "in Day", "in Afternoon", "in Evening", "out"]);
    at("2026-11-06", "06:00");
    expect((await month())["2026-11-05"]).toEqual({ status: "LATE", split: null });
  });

  it("counts the shifts nobody marked as missed the next day, not before", async () => {
    await tap("2026-11-06", ["07:30", "08:31", "10:00", "13:01"]);
    expect((await month())["2026-11-06"]).toEqual({ status: "PRESENT", split: null });
    at("2026-11-07", "06:00");
    expect((await month())["2026-11-06"]).toEqual({ status: "HALF_DAY", split: { done: 2, total: 4 } });
    const mine = (await act("myAttendanceMonth", { month: "2026-11" }, teacher)).body.days;
    expect(mine.find((d: { date: string }) => d.date === "2026-11-06").status).toBe("HALF_DAY");
  });

  it("counts a skipped shift in the middle", async () => {
    await tap("2026-11-09", ["07:30", "08:31", "14:00", "16:01", "18:00", "20:00"]);
    expect((await month())["2026-11-09"]).toEqual({ status: "HALF_DAY", split: { done: 3, total: 4 } });
  });

  it("lets the office give the whole day back", async () => {
    at("2026-11-10", "09:00");
    const fix = { ...tara, status: "PRESENT", reason: "Was on school work" };
    expect((await act("correctStaffAttendance", { ...fix, date: "2026-11-06" })).status).toBe(200);
    expect((await act("correctStaffAttendance", { ...fix, date: "2026-11-09" })).status).toBe(200);
    const now = await month();
    expect([now["2026-11-06"], now["2026-11-09"]]).toEqual([{ status: "PRESENT", split: null }, { status: "PRESENT", split: null }]);
    expect(await prisma.staffAttendanceAudit.count({ where: { fromStatus: "HALF_DAY", toStatus: "PRESENT" } })).toBe(2);
  });
});
