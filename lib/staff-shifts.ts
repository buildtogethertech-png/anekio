/**
 * Staff shifts. A shift is a named time (Morning 07:00–13:00); staff are put in one from a date.
 * Each assignment keeps the times it was made with, so changing a shift later never rewrites past attendance.
 * Staff without a shift keep following the school's own start time (payroll rules).
 */
import { AttendanceStatus } from "@prisma/client";
import { can, type AccessUser } from "./permissions";
import {
  classifyFromIn,
  dayOfShifts,
  normalizeHHmm,
  parsePayrollRules,
  parseShiftMarks,
  personKey,
  shiftMarksFor,
  shiftsOn,
  timingOn,
  type PayrollRules,
  type ShiftMark,
  type ShiftPart,
  type ShiftSpan,
} from "./payroll";
import { prisma } from "./prisma";
import { staffDayWindow, staffDayYmd } from "./staff-day";

type Kind = "teacher" | "staff";
type Person = { kind: Kind; id: string };

function needShifts(user: AccessUser) {
  if (!can(user, "school.edit") && !can(user, "staff.edit")) throw new Error("No access.");
}

type StoredPart = Omit<ShiftPart, "name">;

function parseMore(raw: string): StoredPart[] {
  try {
    const list = JSON.parse(raw || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** personKey → every shift they have had, oldest first. */
export async function loadShiftSpans(keys?: string[]) {
  const [rows, shifts] = await Promise.all([
    prisma.staffShiftAssignment.findMany({ where: keys ? { personKey: { in: keys } } : {}, orderBy: { effectiveFrom: "asc" } }),
    prisma.staffShift.findMany({ select: { id: true, name: true } }),
  ]);
  const names = new Map(shifts.map((s) => [s.id, s.name]));
  const out = new Map<string, ShiftSpan[]>();
  for (const row of rows) {
    const more = parseMore(row.moreJson).map((p) => ({ ...p, name: names.get(p.shiftId) || "" }));
    const span: ShiftSpan = {
      from: row.effectiveFrom,
      shiftId: row.shiftId || "",
      name: names.get(row.shiftId || "") || "",
      startTime: row.startTime,
      endTime: row.endTime,
      graceMinutes: row.graceMinutes,
      ...(more.length ? { more } : {}),
    };
    out.set(row.personKey, [...(out.get(row.personKey) || []), span]);
  }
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

type SavedDay = {
  status: AttendanceStatus;
  computedStatus: AttendanceStatus | null;
  inAt: string;
  outAt: string;
  shiftMarksJson: string;
} | null;

/** Someone in the office set this day's result by hand (or it is a half-day leave): marks must not overwrite it. */
const setByHand = (row: SavedDay) =>
  Boolean(row && (row.computedStatus ? row.status !== row.computedStatus : row.status === AttendanceStatus.HALF_DAY));

export function savedShiftMarks(parts: ShiftPart[], row: SavedDay) {
  return shiftMarksFor(parts, row && { ...row, shiftMarks: parseShiftMarks(row.shiftMarksJson) });
}

/** What a two-shift day saves: each shift's mark, and the one result pay uses. */
export function shiftDayData(marks: ShiftMark[], row: SavedDay) {
  const day = dayOfShifts(marks) ?? { status: "ABSENT" as const, inAt: "", outAt: "", startTimeUsed: "" };
  const computedStatus = day.status as AttendanceStatus;
  return { ...day, status: row && setByHand(row) ? row.status : computedStatus, computedStatus, shiftMarksJson: JSON.stringify(marks) };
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
      OR: [
        { teacherId: { in: people.filter((p) => p.kind === "teacher").map((p) => p.id) } },
        { staffId: { in: people.filter((p) => p.kind === "staff").map((p) => p.id) } },
      ],
    },
  });
  for (const row of rows) {
    if (staffDayYmd(row.date) !== today || row.status === AttendanceStatus.LEAVE) continue;
    const person: Person = row.teacherId ? { kind: "teacher", id: row.teacherId } : { kind: "staff", id: row.staffId! };
    const parts = shiftsOn(spans.get(personKey(person.kind, person.id)), today);
    if (parts.length > 1) {
      if (row.inAt || row.shiftMarksJson) await prisma.staffDay.update({ where: { id: row.id }, data: shiftDayData(savedShiftMarks(parts, row), row) });
      continue;
    }
    if (row.shiftMarksJson) await prisma.staffDay.update({ where: { id: row.id }, data: { shiftMarksJson: "" } });
    if (!row.inAt || !row.computedStatus || row.status !== row.computedStatus) continue;
    const own = rulesOn(rules, spans, person, today);
    const hit = classifyFromIn(row.inAt, own.startTime, own.graceMinutes);
    if (!hit) continue;
    const status = hit.status as AttendanceStatus;
    await prisma.staffDay.update({ where: { id: row.id }, data: { status, computedStatus: status, startTimeUsed: hit.startTimeUsed } });
  }
}

type Times = { startTime: string; endTime: string; graceMinutes: number };

const overlaps = (a: Times, b: Times) => a.startTime < b.endTime && b.startTime < a.endTime;

/**
 * Change people's shifts from `from` on, keeping every move already planned after it.
 * `change` gets the shifts of one stretch and returns the new ones; empty = school time.
 */
async function changeShifts(keys: string[], from: string, change: (parts: ShiftPart[], key: string, stamp: string) => ShiftPart[]) {
  if (!keys.length) return;
  const spans = await loadShiftSpans(keys);
  const data = keys.flatMap((key) => {
    const list = spans.get(key) ?? [];
    const stamps = [from, ...list.map((s) => s.from).filter((stamp) => stamp > from)];
    return stamps.map((stamp) => {
      const [first, ...more] = change(shiftsOn(list, stamp), key, stamp)
        .map(({ shiftId, startTime, endTime, graceMinutes }) => ({ shiftId, startTime, endTime, graceMinutes }))
        .sort((a, b) => a.startTime.localeCompare(b.startTime));
      return {
        personKey: key,
        effectiveFrom: stamp,
        shiftId: first?.shiftId || null,
        startTime: first?.startTime ?? "",
        endTime: first?.endTime ?? "",
        graceMinutes: first?.graceMinutes ?? 0,
        moreJson: more.length ? JSON.stringify(more) : "",
      };
    });
  });
  await prisma.$transaction([
    prisma.staffShiftAssignment.deleteMany({ where: { personKey: { in: keys }, effectiveFrom: { gte: from } } }),
    prisma.staffShiftAssignment.createMany({ data }),
  ]);
}

/** Everyone in a shift today or in a move planned for later. */
async function peopleInShift(shiftId: string, today: string) {
  const inToday: string[] = [];
  const all: string[] = [];
  for (const [key, list] of await loadShiftSpans()) {
    const now = shiftsOn(list, today).some((p) => p.shiftId === shiftId);
    if (now) inToday.push(key);
    if (now || list.some((s) => s.from > today && shiftsOn(list, s.from).some((p) => p.shiftId === shiftId))) all.push(key);
  }
  return { inToday, all };
}

async function nameOf(key: string) {
  const id = key.slice(key.indexOf(":") + 1);
  const name = key.startsWith("teacher:")
    ? (await prisma.teacher.findUnique({ where: { id }, select: { user: { select: { name: true } } } }))?.user.name
    : (await prisma.staffMember.findUnique({ where: { id }, select: { name: true } }))?.name;
  return name || "Someone";
}

/** Stop before saving when a person would have to be in two shifts at the same time. */
async function refuseOverlap(keys: string[], from: string, shiftId: string, times: Times, fix: (who: string, other: string) => string) {
  const spans = await loadShiftSpans(keys);
  for (const key of keys) {
    const list = spans.get(key) ?? [];
    for (const stamp of [from, ...list.map((s) => s.from).filter((s) => s > from)]) {
      const clash = shiftsOn(list, stamp).find((p) => p.shiftId !== shiftId && overlaps(p, times));
      if (clash) throw new Error(fix(await nameOf(key), clash.name || "another shift"));
    }
  }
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
  const moved = before.startTime !== startTime || before.endTime !== endTime || before.graceMinutes !== graceMinutes;
  const today = staffDayYmd(new Date());
  const members = moved ? await peopleInShift(before.id, today) : { inToday: [], all: [] };
  await refuseOverlap(members.all, today, before.id, times, (who, other) => `${who} is also in ${other}, and these times overlap it.`);
  await prisma.staffShift.update({ where: { id: before.id }, data: { name, ...times } });
  if (moved) {
    // New times count from today; past days keep the times they were worked with.
    await changeShifts(members.all, today, (parts) => parts.map((p) => (p.shiftId === before.id ? { ...p, ...times } : p)));
    await recheckToday(members.inToday);
  }
  return { id: before.id };
}

/**
 * Put people in a shift from a date. `keep` adds it to the shifts they already have; otherwise it replaces them.
 * `leave` takes them out of that one shift only. No shiftId and no `leave` = back to school time.
 */
export async function assignStaffShiftCore(
  user: AccessUser,
  input: { shiftId?: string | null; people?: Person[]; from?: string; keep?: boolean; leave?: string }
) {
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
  if (input.leave) {
    await changeShifts(keys, from, (parts) => parts.filter((p) => p.shiftId !== input.leave));
  } else if (shift && input.keep) {
    const part: ShiftPart = { ...shift, shiftId: shift.id };
    await refuseOverlap(keys, from, shift.id, shift, (who, other) => `${who} is in ${other}, which overlaps ${part.name}. Choose "Move here" instead.`);
    await changeShifts(keys, from, (parts) => [...parts.filter((p) => p.shiftId !== part.shiftId), part]);
  } else {
    // A plain move also replaces anything planned later.
    await prisma.staffShiftAssignment.deleteMany({ where: { personKey: { in: keys }, effectiveFrom: { gt: from } } });
    await changeShifts(keys, from, () => (shift ? [{ ...shift, shiftId: shift.id }] : []));
  }
  if (from === today) await recheckToday(keys);
  return { count: keys.length };
}

/** Everyone in it leaves it from today (their other shift stays, else school time); past days keep the shift they worked. */
export async function removeStaffShiftCore(user: AccessUser, input: { id?: string }) {
  needShifts(user);
  const shift = (await listStaffShifts()).find((s) => s.id === input.id);
  if (!shift) throw new Error("That shift was already removed.");
  const today = staffDayYmd(new Date());
  const members = await peopleInShift(shift.id, today);
  await changeShifts(members.all, today, (parts) => parts.filter((p) => p.shiftId !== shift.id));
  await recheckToday(members.inToday);
  await prisma.staffShift.update({ where: { id: shift.id }, data: { archivedAt: new Date() } });
  return { moved: members.inToday.length };
}
