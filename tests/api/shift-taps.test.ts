import { describe, expect, it } from "vitest";
import { dayOfShifts, shiftMarksFor, shiftMinutes, tapShift, type ShiftMark, type ShiftPart } from "../../lib/payroll";

const morning: ShiftPart = { shiftId: "m", name: "Morning", startTime: "07:30", endTime: "08:30", graceMinutes: 10 };
const dayShift: ShiftPart = { shiftId: "d", name: "Day", startTime: "10:00", endTime: "13:00", graceMinutes: 10 };
const taps = (parts: ShiftPart[], ...times: string[]) => {
  let marks: ShiftMark[] = shiftMarksFor(parts, null);
  const kinds = times.map((at) => {
    const hit = tapShift(marks, at);
    marks = hit.marks;
    return hit.kind;
  });
  return { kinds: kinds.join(" "), each: marks.map((m) => `${m.status || "-"} ${m.inAt}/${m.outAt}`), day: dayOfShifts(marks), minutes: shiftMinutes(marks) };
};

describe("taps on a two-shift day", () => {
  const two = [morning, dayShift];
  it("counts each shift's own arrival", () => {
    expect(taps(two, "07:28", "08:32", "10:05", "13:01")).toMatchObject({
      kinds: "in out in out",
      each: ["PRESENT 07:28/08:32", "PRESENT 10:05/13:01"],
      day: { status: "PRESENT", inAt: "07:28", outAt: "13:01", startTimeUsed: "07:30" },
      minutes: 64 + 176,
    });
  });
  it("is one Late for the day even when both are late", () => {
    expect(taps(two, "07:45", "08:30", "10:20", "13:00")).toMatchObject({ each: ["LATE 07:45/08:30", "LATE 10:20/13:00"], day: { status: "LATE" } });
    expect(taps(two, "07:30", "08:30", "10:20").day).toMatchObject({ status: "LATE", outAt: "" });
  });
  it("is a half day when one shift is missed", () => {
    expect(taps(two, "09:55", "13:00")).toMatchObject({ kinds: "in out", each: ["ABSENT /", "PRESENT 09:55/13:00"], day: { status: "HALF_DAY", inAt: "09:55" } });
  });
  it("does not need the first check out", () => {
    expect(taps(two, "07:30", "09:58")).toMatchObject({ kinds: "in in", each: ["PRESENT 07:30/", "PRESENT 09:58/"] });
  });
  it("checks out, not in late, someone who stayed through", () => {
    expect(taps(two, "07:30", "13:05")).toMatchObject({ kinds: "in out", day: { status: "PRESENT", outAt: "13:05" } });
    const backToBack = [{ ...morning, endTime: "10:00" }, dayShift];
    expect(taps(backToBack, "07:30", "10:30")).toMatchObject({ kinds: "in out", day: { status: "PRESENT", outAt: "10:30" } });
    expect(taps(backToBack, "07:30", "10:00")).toMatchObject({ kinds: "in out", each: ["PRESENT 07:30/10:00", "- /"] });
  });
  it("keeps the last out and ignores a tap after the last bell", () => {
    expect(taps(two, "07:30", "08:30", "08:40").each[0]).toBe("PRESENT 07:30/08:40");
    expect(taps(two, "07:30", "08:30", "13:30").kinds).toBe("in out out");
  });
});
