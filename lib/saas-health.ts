import { prisma } from "./prisma";
import { runWithoutTenant } from "./tenant-context";
import { istDay, parseOps } from "./usage";
import { closedReason, type SchoolCalendar } from "./calendar";
import { parseWeekdays } from "./schedule";
import { staffDayYmd } from "./staff-day";
import { isCustomerOrg, logCrm } from "./saas-crm";

/**
 * School health for the Anekio team: which admins and teachers to call today, and why.
 * Computed live from usage, attendance, staff check-ins and fee payments (no extra tables).
 * Days are IST school days; weekly offs and the school's holidays are skipped.
 */

const LOOKBACK_DAYS = 30;
const CALL_SNOOZE_DAYS = 7;
const ADMIN_AWAY_DAYS = 2;
const TEACHER_AWAY_DAYS = 3;
const FEES_QUIET_DAYS = 7;
const SELF_CHECKIN = new Set(["qr", "location", "beacon"]);
export const HEALTH_CALL_ACTION = "HEALTH_CALL";
export const HEALTH_SKIP_ACTION = "HEALTH_SKIP";
/** Schools the team marked as not real customers; Health does not check them. */
export const HEALTH_SKIP_KINDS: Record<string, string> = { TEST: "Test school", INTERNAL: "Internal" };
export const CALL_OUTCOMES = ["Baat ho gayi", "Phone nahi uthaya", "Dikkat thi, theek kar di", "Training chahiye", "Baad me call karna hai"];

const FEATURES: { label: string; ops: string[] }[] = [
  { label: "Class attendance", ops: ["markAttendance"] },
  { label: "Staff check-in", ops: ["markStaffAttendanceHere", "scanStaffAttendanceQr"] },
  { label: "Fees", ops: ["collectFee", "collectPartialFees", "collectAllStudentFees", "issueFeeReceipt"] },
  { label: "Fee reminders", ops: ["sendFeeReminders", "sendPayLink", "sendBulkPayLinks"] },
  { label: "Expenses", ops: ["saveExpense"] },
  { label: "Timetable", ops: ["saveTimetableSlot", "applyTimetableFill", "copyTimetableDay"] },
  { label: "Notices", ops: ["publishNotice"] },
  { label: "Exams & marks", ops: ["createExam", "createExamSeries", "enterMarks", "saveExamMarks", "saveSeriesMarks", "publishExamResults"] },
  { label: "Leave", ops: ["applyLeave", "decideLeave"] },
  { label: "Payroll", ops: ["saveStaffPayroll", "recordStaffSalaryPayment", "recordStaffSalaryPaymentsBulk"] },
  { label: "Documents", ops: ["issueDocument", "issueDocumentBatch"] },
];

export type HealthCall = { at: Date; by: string; outcome: string; note: string };
export type HealthPerson = { userId: string; name: string; phone: string; role: "Admin" | "Teacher"; detail: string };
export type CallItem = {
  orgId: string;
  school: string;
  tone: "red" | "amber";
  person: HealthPerson;
  problems: string[];
  say: string;
  lastCall: HealthCall | null;
  snoozed: boolean;
};
export type FixItem = { orgId: string; school: string; problem: string };
export type TeacherHealth = {
  userId: string;
  name: string;
  phone: string;
  classes: string[];
  lastActive: string;
  awayDays: number;
  unmarkedLastDay: string[];
  selfCheckins: number;
  officeCheckins: number;
};
export type AdminHealth = { userId: string; name: string; phone: string; role: string; lastActive: string; awayDays: number; ops7: Record<string, number> };
export type DayTrend = { day: string; teachersActive: number; teachersTotal: number; classesMarked: number; classesTotal: number };
export type HealthSkip = { orgId: string; name: string; kind: string; label: string; by: string; at: Date };
export type SchoolHealth = {
  orgId: string;
  skip: HealthSkip | null;
  name: string;
  tone: "red" | "amber" | "green";
  summary: string[];
  calls: CallItem[];
  fixes: FixItem[];
  lastSchoolDay: string;
  lastFeeDay: string;
  /** First day 30% of teachers used Anekio ("" = not live yet). */
  liveFrom: string;
  teachersToday: number;
  teachers: TeacherHealth[];
  admins: AdminHealth[];
  trend: DayTrend[];
  features: { label: string; used: boolean }[];
};

function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 10-digit Indian mobile, or "" when missing or a placeholder like 6000000001. */
export function cleanPhone(raw: string | null | undefined) {
  const digits = String(raw || "").replace(/\D/g, "").slice(-10);
  if (!/^[6-9]\d{9}$/.test(digits) || /^6000000\d{3}$/.test(digits)) return "";
  return digits;
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function className(c: { name: string; section: string }) {
  return [c.name, c.section].filter(Boolean).join("-");
}

function parseCall(detail: string, at: Date, by: string): HealthCall {
  try {
    const v = JSON.parse(detail || "{}");
    return { at, by, outcome: String(v.outcome || ""), note: String(v.note || "") };
  } catch {
    return { at, by, outcome: "", note: detail };
  }
}

/** Schools worth watching: paying or trial customers (not leads) with teachers who used Anekio in the last 30 days. */
async function trackedOrgs(today: string) {
  const since = addDays(today, -LOOKBACK_DAYS);
  const [orgs, used, teacherCounts] = await Promise.all([
    prisma.saasOrg.findMany({ select: { id: true, schoolName: true, lifecycle: true, pipelineStage: true, subscriptionStatus: true } }),
    prisma.usageDaily.groupBy({ by: ["orgId"], where: { day: { gte: since } } }),
    prisma.teacher.groupBy({ by: ["orgId"], where: { archivedAt: null }, _count: { _all: true } }),
  ]);
  const skips = await healthSkips(new Map(orgs.map((o) => [o.id, o.schoolName])));
  const usedIds = new Set(used.map((u) => u.orgId).filter(Boolean));
  const withTeachers = new Set(teacherCounts.filter((t) => t._count._all > 0).map((t) => t.orgId));
  const tracked = orgs.filter((o) => o.lifecycle !== "LEAD" && isCustomerOrg(o) && usedIds.has(o.id) && withTeachers.has(o.id) && !skips.has(o.id));
  return { tracked, skipped: [...skips.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Latest Test / Internal mark per school (an empty kind clears it). */
async function healthSkips(names: Map<string, string>, orgId?: string) {
  const events = await prisma.saasAuditEvent.findMany({
    where: { action: HEALTH_SKIP_ACTION, ...(orgId ? { orgId } : {}) },
    orderBy: { createdAt: "desc" },
    select: { orgId: true, detail: true, actorEmail: true, createdAt: true },
  });
  const seen = new Set<string>();
  const out = new Map<string, HealthSkip>();
  for (const e of events) {
    if (!e.orgId || seen.has(e.orgId)) continue;
    seen.add(e.orgId);
    if (!HEALTH_SKIP_KINDS[e.detail] || !names.has(e.orgId)) continue;
    out.set(e.orgId, { orgId: e.orgId, name: names.get(e.orgId)!, kind: e.detail, label: HEALTH_SKIP_KINDS[e.detail], by: e.actorEmail, at: e.createdAt });
  }
  return out;
}

async function calendarFor(orgId: string): Promise<SchoolCalendar> {
  const [config, session] = await Promise.all([
    prisma.schoolConfig.findFirst({ where: { orgId }, select: { weekdays: true } }),
    prisma.schoolSession.findFirst({ where: { orgId, current: true }, select: { id: true } }),
  ]);
  const holidays = session ? await prisma.schoolHoliday.findMany({ where: { sessionId: session.id }, select: { date: true, name: true } }) : [];
  return { weekdays: parseWeekdays(config?.weekdays), holidays };
}

async function schoolHealth(org: { id: string; schoolName: string }, today: string, now: Date, skip: HealthSkip | null = null): Promise<SchoolHealth> {
  const orgId = org.id;
  const cal = await calendarFor(orgId);
  // Completed school days before today, most recent first.
  const schoolDays: string[] = [];
  for (let i = 1; i <= LOOKBACK_DAYS; i += 1) {
    const d = addDays(today, -i);
    if (!closedReason(d, cal)) schoolDays.push(d);
  }
  const oldest = addDays(today, -LOOKBACK_DAYS);
  const windowFrom = new Date(`${addDays(oldest, -1)}T00:00:00Z`);
  const windowTo = new Date(`${addDays(today, 1)}T23:59:59Z`);
  const weekAgo = addDays(today, -7);

  const [usage, teachers, office, classes, students, attendance, staffDays, lastPayment, calls] = await Promise.all([
    prisma.usageDaily.findMany({ where: { orgId, day: { gte: oldest } }, select: { day: true, userId: true, opsJson: true } }),
    prisma.teacher.findMany({
      where: { orgId, archivedAt: null },
      select: { id: true, userId: true, user: { select: { name: true, phone: true } }, classes: { select: { classId: true, classTeacher: true } } },
    }),
    prisma.user.findMany({ where: { orgId, role: { portal: "OFFICE" } }, select: { id: true, name: true, phone: true, role: { select: { name: true } } } }),
    prisma.class.findMany({ where: { orgId, archivedAt: null }, select: { id: true, name: true, section: true } }),
    prisma.student.findMany({ where: { orgId, leftOn: null }, select: { id: true, classId: true } }),
    prisma.attendance.findMany({ where: { orgId, date: { gte: windowFrom, lte: windowTo } }, select: { studentId: true, date: true } }),
    prisma.staffDay.findMany({ where: { orgId, teacherId: { not: null }, date: { gte: windowFrom, lte: windowTo } }, select: { teacherId: true, date: true, inAt: true, inVia: true } }),
    prisma.payment.findFirst({ where: { orgId }, orderBy: { paidAt: "desc" }, select: { paidAt: true } }),
    prisma.saasAuditEvent.findMany({
      where: { orgId, action: HEALTH_CALL_ACTION, createdAt: { gte: new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      select: { entityId: true, detail: true, actorEmail: true, createdAt: true },
    }),
  ]);

  const activeDays = new Map<string, Set<string>>();
  const ops7 = new Map<string, Record<string, number>>();
  const orgOps = new Set<string>();
  for (const row of usage) {
    if (!activeDays.has(row.userId)) activeDays.set(row.userId, new Set());
    activeDays.get(row.userId)!.add(row.day);
    const ops = parseOps(row.opsJson);
    for (const op of Object.keys(ops)) orgOps.add(op);
    if (row.day >= weekAgo) {
      const mine = ops7.get(row.userId) || {};
      for (const [op, n] of Object.entries(ops)) mine[op] = (mine[op] || 0) + n;
      ops7.set(row.userId, mine);
    }
  }
  // The school "went live" on the first day at least 30% of its teachers used Anekio; earlier days are setup, not misses.
  const liveBar = Math.max(1, Math.ceil(teachers.length * 0.3));
  const teacherIds = new Set(teachers.map((t) => t.userId));
  const teachersOn = new Map<string, number>();
  for (const [userId, days] of activeDays) if (teacherIds.has(userId)) for (const d of days) teachersOn.set(d, (teachersOn.get(d) || 0) + 1);
  const liveFrom = [...teachersOn.entries()].filter(([, n]) => n >= liveBar).map(([d]) => d).sort()[0] || "";
  const pastDays = liveFrom ? schoolDays.filter((d) => d >= liveFrom) : [];
  const lastSchoolDay = schoolDays[0] || "";
  const trendDays = pastDays.slice(0, 7);

  const lastActive = (userId: string) => [...(activeDays.get(userId) || [])].sort().pop() || "";
  const awayDays = (userId: string) => {
    const last = lastActive(userId);
    if (last === today) return 0;
    return pastDays.filter((d) => d > last).length;
  };

  // Classes that have students; a class is "marked" on a day when any of its students has attendance.
  const classOfStudent = new Map(students.map((s) => [s.id, s.classId]));
  const classesWithStudents = new Set(students.map((s) => s.classId));
  const liveClasses = classes.filter((c) => classesWithStudents.has(c.id));
  const marked = new Map<string, Set<string>>();
  for (const a of attendance) {
    const classId = classOfStudent.get(a.studentId);
    if (!classId) continue;
    const day = staffDayYmd(a.date);
    if (!marked.has(day)) marked.set(day, new Set());
    marked.get(day)!.add(classId);
  }
  const unmarkedOn = (day: string) => liveClasses.filter((c) => !marked.get(day)?.has(c.id));

  // Who answers for a class: its class teacher, else any teacher on it.
  const ownerOfClass = new Map<string, string>();
  for (const t of teachers) for (const tc of t.classes) if (tc.classTeacher) ownerOfClass.set(tc.classId, t.id);
  for (const t of teachers) for (const tc of t.classes) if (!ownerOfClass.has(tc.classId)) ownerOfClass.set(tc.classId, t.id);
  const classLabel = new Map(classes.map((c) => [c.id, className(c)]));

  // Staff check-ins over the last 5 school days: self (QR / location / beacon) vs marked by the office.
  const recent5 = new Set(pastDays.slice(0, 5));
  const checkins = new Map<string, { self: number; office: number }>();
  let schoolUsesSelfCheckin = false;
  for (const s of staffDays) {
    if (!s.teacherId || !s.inAt) continue;
    const self = SELF_CHECKIN.has(s.inVia);
    if (self) schoolUsesSelfCheckin = true;
    if (!recent5.has(staffDayYmd(s.date))) continue;
    const c = checkins.get(s.teacherId) || { self: 0, office: 0 };
    if (self) c.self += 1;
    else c.office += 1;
    checkins.set(s.teacherId, c);
  }

  const latestCall = new Map<string, HealthCall>();
  for (const c of calls) if (!latestCall.has(c.entityId)) latestCall.set(c.entityId, parseCall(c.detail, c.createdAt, c.actorEmail));

  const lastDayUnmarked = pastDays[0] && pastDays[0] === lastSchoolDay ? unmarkedOn(lastSchoolDay) : [];
  const teacherRows: TeacherHealth[] = teachers.map((t) => {
    const c = checkins.get(t.id) || { self: 0, office: 0 };
    return {
      userId: t.userId,
      name: t.user.name,
      phone: cleanPhone(t.user.phone),
      classes: t.classes.map((tc) => classLabel.get(tc.classId) || "").filter(Boolean),
      lastActive: lastActive(t.userId),
      awayDays: awayDays(t.userId),
      unmarkedLastDay: lastDayUnmarked.filter((c2) => ownerOfClass.get(c2.id) === t.id).map(className),
      selfCheckins: c.self,
      officeCheckins: c.office,
    };
  });
  const adminRows: AdminHealth[] = office
    .map((u) => ({
      userId: u.id,
      name: u.name,
      phone: cleanPhone(u.phone),
      role: u.role.name,
      lastActive: lastActive(u.id),
      awayDays: awayDays(u.id),
      ops7: ops7.get(u.id) || {},
    }))
    .sort((a, b) => b.lastActive.localeCompare(a.lastActive));

  const calls_: CallItem[] = [];
  const fixes: FixItem[] = [];
  const summary: string[] = [];
  const add = (person: HealthPerson, tone: "red" | "amber", problem: string, say: string) => {
    let item = calls_.find((c) => c.person.userId === person.userId);
    if (!item) {
      const last = latestCall.get(person.userId) || null;
      const snoozed = !!last && now.getTime() - last.at.getTime() < CALL_SNOOZE_DAYS * 86_400_000;
      item = { orgId, school: org.schoolName, tone, person, problems: [], say, lastCall: last, snoozed };
      calls_.push(item);
    }
    if (tone === "red" && item.tone !== "red") {
      item.tone = "red";
      item.say = say;
    }
    item.problems.push(problem);
  };
  const awayText = (userId: string, n: number, what: string) =>
    lastActive(userId) ? `${n} school-din se ${what}` : `Ek baar bhi ${what}`;
  const mainAdmin = adminRows.find((a) => a.lastActive) || adminRows[0];

  // A school that never went live, or whose teachers all stopped, is one call to the admin, not a call per teacher.
  const recentTeacherUse = [today, ...pastDays.slice(0, 5)].some((d) => (teachersOn.get(d) || 0) > 0);
  const dormant = !liveFrom || (liveFrom < today && !recentTeacherUse);
  if (dormant) {
    const lastUse = [...teachersOn.keys()].sort().pop() || "";
    const problem = liveFrom ? `School ne Anekio chalana band kar diya: teachers aakhri baar ${lastUse} ko aaye` : "School ne abhi tak Anekio shuru nahi kiya (teachers app use nahi karte)";
    summary.push(liveFrom ? "Use band" : "Shuru nahi hua");
    if (mainAdmin) {
      const person = { userId: mainAdmin.userId, name: mainAdmin.name, phone: mainAdmin.phone, role: "Admin" as const, detail: mainAdmin.role };
      add(person, "red", problem, "Namaste, Anekio se. Teachers app use nahi kar pa rahe, koi dikkat hai? Hum school aake training de sakte hain.");
    }
  }

  const lastFeeDay = lastPayment ? istDay(lastPayment.paidAt) : "";
  if (!dormant) {
    // Admins
    const anyAdminActive = adminRows.some((a) => a.awayDays < ADMIN_AWAY_DAYS);
    for (const a of adminRows) {
      if (a.awayDays < ADMIN_AWAY_DAYS) continue;
      // A second admin who never used Anekio is only worth a call when no admin is active.
      if (!a.lastActive && anyAdminActive) continue;
      const person = { userId: a.userId, name: a.name, phone: a.phone, role: "Admin" as const, detail: a.role };
      add(person, "red", awayText(a.userId, a.awayDays, "login nahi kiya"), "Namaste, Anekio se bol raha hoon. Kuch din se app nahi khola, koi dikkat aa rahi hai kya?");
    }
    if (!anyAdminActive) summary.push("Koi admin active nahi");
    for (const a of adminRows) {
      const resets = a.ops7.adminSetPassword || 0;
      if (resets < 3) continue;
      const person = { userId: a.userId, name: a.name, phone: a.phone, role: "Admin" as const, detail: a.role };
      add(person, "amber", `Is hafte ${resets} baar teachers ka password reset kiya`, "Teachers ka password baar-baar reset ho raha hai. Kisi ko login me dikkat hai? Hum help kar dete hain.");
    }
    if (mainAdmin && liveFrom <= addDays(today, -FEES_QUIET_DAYS) && (!lastFeeDay || lastFeeDay < addDays(today, -FEES_QUIET_DAYS))) {
      const person = { userId: mainAdmin.userId, name: mainAdmin.name, phone: mainAdmin.phone, role: "Admin" as const, detail: mainAdmin.role };
      add(person, "amber", lastFeeDay ? `${FEES_QUIET_DAYS}+ din se fees entry nahi (aakhri ${lastFeeDay})` : "Ek bhi fees entry nahi", "Fees app me entry nahi ho rahi. Register me likh rahe hain ya app me koi dikkat?");
      summary.push("Fees entry ruki hui");
    }

    // Teachers
    for (const t of teacherRows) {
      const person = { userId: t.userId, name: t.name, phone: t.phone, role: "Teacher" as const, detail: t.classes.length ? t.classes.join(", ") : "Koi class nahi" };
      if (t.awayDays >= TEACHER_AWAY_DAYS) {
        add(person, "red", awayText(t.userId, t.awayDays, "app nahi khola"), "Namaste, Anekio se. App me login ho raha hai? Attendance lagane me koi dikkat?");
      }
      if (t.unmarkedLastDay.length) {
        const twoDays = pastDays[1] ? unmarkedOn(pastDays[1]).some((c) => t.unmarkedLastDay.includes(className(c))) : false;
        add(
          person,
          twoDays ? "red" : "amber",
          `${t.unmarkedLastDay.join(", ")} ki attendance ${twoDays ? "2 school-din se" : `${lastSchoolDay} ko`} nahi lagi`,
          `${t.unmarkedLastDay.join(", ")} ki attendance app me nahi lagi. Koi dikkat thi?`
        );
      }
      if (schoolUsesSelfCheckin && t.selfCheckins === 0 && t.officeCheckins >= 3) {
        add(person, "amber", `Khud check-in nahi karte, office ne ${t.officeCheckins} baar lagaya`, "Aap app se khud check-in kar paa rahe hain? Phone me location on hai?");
      }
      if (!t.phone) fixes.push({ orgId, school: org.schoolName, problem: `${t.name} (teacher): phone number nahi hai ya galat hai` });
      if (!t.classes.length) fixes.push({ orgId, school: org.schoolName, problem: `${t.name} (teacher): koi class assign nahi` });
    }
    for (const c of liveClasses) if (!ownerOfClass.has(c.id)) fixes.push({ orgId, school: org.schoolName, problem: `Class ${className(c)}: koi teacher nahi` });
    for (const a of adminRows) if (!a.phone && a.lastActive) fixes.push({ orgId, school: org.schoolName, problem: `${a.name} (admin): phone number nahi hai ya galat hai` });

    if (liveFrom === today) summary.push("Aaj live hua");
    if (lastDayUnmarked.length) summary.push(`${plural(lastDayUnmarked.length, "class", "classes")} ki attendance nahi lagi (${lastSchoolDay})`);
    const awayTeachers = teacherRows.filter((t) => t.awayDays >= TEACHER_AWAY_DAYS).length;
    if (awayTeachers) summary.push(`${plural(awayTeachers, "teacher")} ${TEACHER_AWAY_DAYS}+ school-din se gayab`);
    const awayAdmins = adminRows.filter((a) => a.lastActive && a.awayDays >= ADMIN_AWAY_DAYS).length;
    if (awayAdmins) summary.push(`${plural(awayAdmins, "admin")} ${ADMIN_AWAY_DAYS}+ school-din se nahi aaye`);
  }

  const trend: DayTrend[] = trendDays.map((day) => ({
    day,
    teachersActive: teachers.filter((t) => activeDays.get(t.userId)?.has(day)).length,
    teachersTotal: teachers.length,
    classesMarked: liveClasses.filter((c) => marked.get(day)?.has(c.id)).length,
    classesTotal: liveClasses.length,
  }));

  const open = calls_.filter((c) => !c.snoozed);
  // Already called this week but not fixed yet: keep it amber, not green.
  const tone = open.some((c) => c.tone === "red") ? "red" : calls_.length ? "amber" : "green";
  calls_.sort((a, b) => Number(a.snoozed) - Number(b.snoozed) || (a.tone === b.tone ? 0 : a.tone === "red" ? -1 : 1) || (a.person.role === b.person.role ? 0 : a.person.role === "Admin" ? -1 : 1));
  return {
    orgId,
    skip,
    name: org.schoolName,
    tone,
    summary,
    calls: calls_,
    fixes,
    lastSchoolDay,
    liveFrom,
    teachersToday: teachers.filter((t) => activeDays.get(t.userId)?.has(today)).length,
    lastFeeDay,
    teachers: teacherRows.sort((a, b) => b.awayDays - a.awayDays || a.name.localeCompare(b.name)),
    admins: adminRows,
    trend,
    features: FEATURES.map((f) => ({ label: f.label, used: f.ops.some((op) => orgOps.has(op)) })),
  };
}

export async function healthOverview(now = new Date()) {
  const today = istDay(now);
  return runWithoutTenant(async () => {
    const { tracked, skipped } = await trackedOrgs(today);
    const schools = await Promise.all(tracked.map((o) => schoolHealth(o, today, now)));
    const rank = { red: 0, amber: 1, green: 2 };
    schools.sort((a, b) => rank[a.tone] - rank[b.tone] || a.name.localeCompare(b.name));
    return { today, schools, skipped };
  });
}

export async function schoolHealthDetail(orgId: string, now = new Date()) {
  const today = istDay(now);
  return runWithoutTenant(async () => {
    const org = await prisma.saasOrg.findUnique({ where: { id: orgId }, select: { id: true, schoolName: true } });
    if (!org) return null;
    const skip = (await healthSkips(new Map([[org.id, org.schoolName]]), org.id)).get(org.id) || null;
    return schoolHealth(org, today, now, skip);
  });
}

export async function logHealthCall(orgId: string, input: { userId?: unknown; outcome?: unknown; note?: unknown; name?: unknown }, actorEmail: string) {
  const userId = String(input.userId || "").trim();
  if (!orgId || !userId) throw new Error("Pick who you called.");
  const outcome = String(input.outcome || "").trim();
  if (!CALL_OUTCOMES.includes(outcome)) throw new Error("Pick what happened on the call.");
  const note = String(input.note || "").trim().slice(0, 500);
  const name = String(input.name || "").trim().slice(0, 80);
  return logCrm(actorEmail, HEALTH_CALL_ACTION, { orgId, entityType: "USER", entityId: userId, detail: JSON.stringify({ outcome, note, name }) });
}

export async function setHealthSkip(orgId: string, kind: string, actorEmail: string) {
  if (kind && !HEALTH_SKIP_KINDS[kind]) throw new Error("Pick Test school or Internal.");
  const org = await prisma.saasOrg.findUnique({ where: { id: orgId }, select: { id: true } });
  if (!org) throw new Error("School not found.");
  return logCrm(actorEmail, HEALTH_SKIP_ACTION, { orgId, entityType: "ORGANISATION", entityId: orgId, detail: kind });
}
