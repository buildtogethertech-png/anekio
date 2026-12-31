import { describe, expect, it } from "vitest";
import { DEFAULT_CALENDAR } from "../../lib/calendar";
import { daysInMonth, parsePayrollRules, settleShiftDay, shiftsDone, summarizePayroll, type PayrollMark, type ShiftMark, type ShiftsDone } from "../../lib/payroll";

const calendar = { ...DEFAULT_CALENDAR, weekdays: [1, 2, 3, 4, 5, 6, 7], holidays: [] };
const dates = daysInMonth("2026-11"); // 30 days
const pay = (days: Record<string, PayrollMark>, split: Record<string, ShiftsDone> = {}, rules = {}) =>
  summarizePayroll({
    dates,
    today: "2026-11-30",
    calendar,
    marks: new Map(dates.map((d) => [d, days[d] ?? "PRESENT"])),
    paidLeave: new Map(),
    rules: { ...parsePayrollRules(null), ...rules },
    salary: 12000,
    shiftDays: new Map(Object.entries(split)),
  });
const D = "2026-11-04";
const E = "2026-11-05";

describe("pay split over the day's shifts", () => {
  it("cuts one share of the day for each missed shift", () => {
    expect([3, 2, 1].map((done) => pay({ [D]: "HALF_DAY" }, { [D]: { done, total: 4 } }).finalAmount)).toEqual([11900, 11800, 11700]);
    expect(pay({ [D]: "HALF_DAY" }, { [D]: { done: 1, total: 2 } }).finalAmount).toBe(11800);
    expect(pay({ [D]: "ABSENT" }).finalAmount).toBe(11600);
    expect(pay({}).finalAmount).toBe(12000);
  });

  it("adds up over the month and shows the days", () => {
    const month = pay({ [D]: "HALF_DAY", [E]: "HALF_DAY" }, { [D]: { done: 3, total: 4 }, [E]: { done: 3, total: 4 } });
    expect(month).toMatchObject({ payableDays: 29.5, missedShifts: 2, shiftCutDays: 0.5, finalAmount: 11800, attendanceAdj: -200 });
    expect(pay({ [D]: "HALF_DAY" }, { [D]: { done: 2, total: 3 } })).toMatchObject({ payableDays: 29.67, finalAmount: 11866.67 });
  });

  it("still cuts lates, and leaves half days without shifts as they were", () => {
    const lates = { "2026-11-10": "LATE", "2026-11-11": "LATE", "2026-11-12": "LATE" } as const;
    const three = { latesPerLeaveDay: 3 };
    expect(pay({ ...lates, [D]: "HALF_DAY" }, { [D]: { done: 3, total: 4 } }, three).finalAmount).toBe(11500);
    expect(pay({ [D]: "HALF_DAY" })).toMatchObject({ payableDays: 29.5, missedShifts: 0, finalAmount: 11800 });
  });
});

describe("shifts done on a day", () => {
  const marks = (...statuses: ShiftMark["status"][]) =>
    statuses.map((status, i) => ({ shiftId: `s${i}`, name: `S${i}`, startTime: "07:00", endTime: "08:00", graceMinutes: 0, status, inAt: "", outAt: "" }));
  const day = (status: string, computedStatus: string, ...m: ShiftMark["status"][]) => ({ status, computedStatus, shiftMarks: marks(...m) });

  it("counts a shift nobody marked as missed once the day is over", () => {
    const row = day("PRESENT", "PRESENT", "PRESENT", "LATE", "", "");
    expect(shiftsDone(row, false)).toBeNull();
    expect(shiftsDone(row, true)).toEqual({ done: 2, total: 4 });
    expect(settleShiftDay(row, true).status).toBe("HALF_DAY");
    expect(settleShiftDay(row, false).status).toBe("PRESENT");
  });

  it("keeps full days, days off and results set by hand", () => {
    expect(shiftsDone(day("LATE", "LATE", "PRESENT", "LATE"), true)).toBeNull();
    expect(shiftsDone(day("ABSENT", "ABSENT", "ABSENT", "ABSENT"), true)).toBeNull();
    expect(shiftsDone(day("PRESENT", "HALF_DAY", "PRESENT", "ABSENT"), true)).toBeNull();
    expect(shiftsDone(day("LEAVE", "", "", ""), true)).toBeNull();
    expect(shiftsDone({ status: "HALF_DAY", computedStatus: "" }, true)).toBeNull();
  });
});
