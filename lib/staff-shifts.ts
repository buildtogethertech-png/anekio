/**
 * Staff shifts. A shift is a named time (Morning 07:00–13:00); staff are put in one from a date.
 * Each assignment keeps the times it was made with, so changing a shift later never rewrites past attendance.
 * Staff without a shift keep following the school's own start time (payroll rules).
 */
import { AttendanceStatus } from "@prisma/client";
import { can, type AccessUser } from "./permissions";
import { classifyFromIn, normalizeHHmm, parsePayrollRules, personKey, timingOn, type PayrollRules, type ShiftSpan } from "./payroll";
import { prisma } from "./prisma";
import { staffDayWindow, staffDayYmd } from "./staff-day";

type Kind = "teacher" | "staff";
type Person = { kind: Kind; id: string };

function needShifts(user: AccessUser) {
  if (!can(user, "school.edit") && !can(user, "staff.edit")) throw new Error("No access.");
}

type AssignmentRow = {
  personKey: string;
  shiftId: string | null;
  effectiveFrom: string;
  startTime: string;
  endTime: string;
  graceMinutes: number;
  shift: { name: string } | null;
};

const spanOf = (row: AssignmentRow): ShiftSpan => ({
  from: row.effectiveFrom,
  shiftId: row.shiftId || "",
  name: row.shift?.name || "",
  startTime: row.startTime,
  endTime: row.endTime,
  graceMinutes: row.graceMinutes,
});

/** personKey → every shift they have had, oldest first. */
export async function loadShiftSpans(keys?: string[]) {
  const rows = await prisma.staffShiftAssignment.findMany({
    where: keys ? { personKey: { in: keys } } : {},
    include: { shift: { select: { name: true } } },
    orderBy: { effectiveFrom: "asc" },
  });
  const out = new Map<string, ShiftSpan[]>();
  for (const row of rows) out.set(row.personKey, [...(out.get(row.personKey) || []), spanOf(row)]);
  return out;
}

export async function listStaffShifts() {
  return prisma.staffShift.findMany({
    where: { archivedAt: null },
    orderBy: [{ startTime: "asc" }, { name: "asc" }],
    select: { id: true, name: true, startTime: true, endTime: true, graceMinutes: true },
  });
}

/** The payroll rules with this person's own start, end and grace for that day. */
export function rulesOn(rules: PayrollRules, spans: Map<string, ShiftSpan[]>, person: Person, stamp: string): PayrollRules {
  const { startTime, endTime, graceMinutes } = timingOn(spans.get(personKey(person.kind, person.id)), stamp, rules);
  return { ...rules, startTime, endTime, graceMinutes };
}

/** Today's marks follow the new time. A mark the office corrected by hand, half days and leave stay as they are. */
async function recheckToday(keys: string[]) {
  const today = staffDayYmd(new Date());
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const rules = parsePayrollRules(config?.payrollJson);
  const spans = await loadShiftSpans(keys);
  const { from, to } = staffDayWindow(today);
  const people = keys.map((key) => ({ kind: key.split(":")[0] as Kind, id: key.slice(key.indexOf(":") + 1) }));
  const rows = await prisma.staffDay.findMany({
    where: {
      date: { gte: from, lte: to },
      inAt: { not: "" },
      OR: [
        { teacherId: { in: people.filter((p) => p.kind === "teacher").map((p) => p.id) } },
        { staffId: { in: people.filter((p) => p.kind === "staff").map((p) => p.id) } },
      ],
    },
  });
  for (const row of rows) {
    if (staffDayYmd(row.date) !== today || !row.computedStatus || row.status !== row.computedStatus) continue;
    const person: Person = row.teacherId ? { kind: "teacher", id: row.teacherId } : { kind: "staff", id: row.staffId! };
    const own = rulesOn(rules, spans, person, today);
    const hit = classifyFromIn(row.inAt, own.startTime, own.graceMinutes);
    if (!hit) continue;
    const status = hit.status as AttendanceStatus;
    await prisma.staffDay.update({ where: { id: row.id }, data: { status, computedStatus: status, startTimeUsed: hit.startTimeUsed } });
  }
}

type Times = { startTime: string; endTime: string; graceMinutes: number };

/** From `from` on these people are in the shift (null = back to school time). Replaces anything planned later. */
async function putInShift(keys: string[], shift: ({ id: string } & Times) | null, from: string) {
  if (!keys.length) return;
  await prisma.staffShiftAssignment.deleteMany({ where: { personKey: { in: keys }, effectiveFrom: { gte: from } } });
  await prisma.staffShiftAssignment.createMany({
    data: keys.map((key) => ({
      personKey: key,
      shiftId: shift?.id ?? null,
      effectiveFrom: from,
      startTime: shift?.startTime ?? "",
      endTime: shift?.endTime ?? "",
      graceMinutes: shift?.graceMinutes ?? 0,
    })),
  });
}

export async function saveStaffShiftCore(
  user: AccessUser,
  input: { id?: string; name?: string; startTime?: string; endTime?: string; graceMinutes?: number | string }
) {
  needShifts(user);
  const name = String(input.name || "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) throw new Error("Give the shift a name, for example Morning.");
  const startTime = normalizeHHmm(String(input.startTime || ""));
  const endTime = normalizeHHmm(String(input.endTime || ""));
  if (!startTime || !endTime) throw new Error("Pick when the shift starts and ends.");
  if (endTime <= startTime) throw new Error("The shift must end after it starts, on the same day.");
  const graceMinutes = String(input.graceMinutes ?? "").trim() === "" ? NaN : Number(input.graceMinutes);
  if (!Number.isInteger(graceMinutes) || graceMinutes < 0 || graceMinutes > 120) throw new Error("Grace must be 0 to 120 minutes.");

  const live = await listStaffShifts();
  if (live.some((s) => s.id !== input.id && s.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a ${name} shift.`);
  const times = { startTime, endTime, graceMinutes };
  if (!input.id) {
    const made = await prisma.staffShift.create({ data: { name, ...times }, select: { id: true } });
    return { id: made.id };
  }
  const before = live.find((s) => s.id === input.id);
  if (!before) throw new Error("That shift was removed.");
  await prisma.staffShift.update({ where: { id: before.id }, data: { name, ...times } });
  if (before.startTime !== startTime || before.endTime !== endTime || before.graceMinutes !== graceMinutes) {
    // New times count from today: people in it now get a fresh row, planned moves into it just take the new times.
    const today = staffDayYmd(new Date());
    await prisma.staffShiftAssignment.updateMany({ where: { shiftId: before.id, effectiveFrom: { gte: today } }, data: times });
    const spans = await loadShiftSpans();
    const members = [...spans].filter(([, list]) => list.filter((s) => s.from <= today).pop()?.shiftId === before.id);
    const stale = members.filter(([, list]) => list.filter((s) => s.from <= today).pop()!.from < today).map(([key]) => key);
    if (stale.length) {
      await prisma.staffShiftAssignment.createMany({
        data: stale.map((key) => ({ personKey: key, shiftId: before.id, effectiveFrom: today, ...times })),
      });
    }
    await recheckToday(members.map(([key]) => key));
  }
  return { id: before.id };
}

export async function assignStaffShiftCore(user: AccessUser, input: { shiftId?: string | null; people?: Person[]; from?: string }) {
  needShifts(user);
  const today = staffDayYmd(new Date());
  const from = String(input.from || today).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("Pick the date it applies from.");
  if (from < today) throw new Error("A shift can start today or later. Past attendance does not change.");
  const people = (Array.isArray(input.people) ? input.people : []).filter((p) => (p?.kind === "teacher" || p?.kind === "staff") && p.id);
  if (!people.length) throw new Error("Choose at least one person.");
  const teacherIds = [...new Set(people.filter((p) => p.kind === "teacher").map((p) => p.id))];
  const staffIds = [...new Set(people.filter((p) => p.kind === "staff").map((p) => p.id))];
  const [teachers, staff] = await Promise.all([
    prisma.teacher.findMany({ where: { id: { in: teacherIds }, teachingOnly: false }, select: { id: true } }),
    prisma.staffMember.findMany({ where: { id: { in: staffIds }, archivedAt: null }, select: { id: true } }),
  ]);
  if (teachers.length !== teacherIds.length || staff.length !== staffIds.length) throw new Error("Someone in this list is no longer on the staff. Refresh and try again.");
  let shift: Awaited<ReturnType<typeof listStaffShifts>>[number] | null = null;
  if (input.shiftId) {
    shift = (await listStaffShifts()).find((s) => s.id === input.shiftId) ?? null;
    if (!shift) throw new Error("That shift was removed.");
  }
  const keys = [...teacherIds.map((id) => personKey("teacher", id)), ...staffIds.map((id) => personKey("staff", id))];
  await putInShift(keys, shift, from);
  if (from === today) await recheckToday(keys);
  return { count: keys.length };
}

/** Everyone in it goes back to school time from today; their past days keep the shift they worked. */
export async function removeStaffShiftCore(user: AccessUser, input: { id?: string }) {
  needShifts(user);
  const shift = (await listStaffShifts()).find((s) => s.id === input.id);
  if (!shift) throw new Error("That shift was already removed.");
  const today = staffDayYmd(new Date());
  await prisma.staffShiftAssignment.deleteMany({ where: { shiftId: shift.id, effectiveFrom: { gt: today } } });
  const spans = await loadShiftSpans();
  const members = [...spans].filter(([, list]) => list.filter((s) => s.from <= today).pop()?.shiftId === shift.id).map(([key]) => key);
  if (members.length) {
    await prisma.staffShiftAssignment.deleteMany({ where: { personKey: { in: members }, effectiveFrom: today } });
    await prisma.staffShiftAssignment.createMany({ data: members.map((key) => ({ personKey: key, shiftId: null, effectiveFrom: today })) });
    await recheckToday(members);
  }
  await prisma.staffShift.update({ where: { id: shift.id }, data: { archivedAt: new Date() } });
  return { moved: members.length };
}
