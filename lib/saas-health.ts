import { prisma } from "./prisma";
import { runWithoutTenant } from "./tenant-context";
import { istDay, parseOps } from "./usage";
import { closedReason, type SchoolCalendar } from "./calendar";
import { parseWeekdays } from "./schedule";
import { staffDayYmd } from "./staff-day";
import { parseStaffAttendanceSetup } from "./staff-attendance-setup";
import { isCustomerOrg, logCrm } from "./saas-crm";

/**
 * School health for the Anekio team: which admins and teachers to call today, and why.
 * Computed live from usage, attendance, staff check-ins and fee payments (no extra tables).
 * Days are IST school days; weekly offs and the school's holidays are skipped.
 */

const LOOKBACK_DAYS = 30;
const CALL_SNOOZE_DAYS = 7;
const TEACHER_AWAY_DAYS = 3;
const SELF_CHECKIN = new Set(["qr", "location", "beacon"]);
export const HEALTH_CALL_ACTION = "HEALTH_CALL";
export const HEALTH_SKIP_ACTION = "HEALTH_SKIP";
export const HEALTH_STAGE_ACTION = "HEALTH_STAGE";
export type HealthStage = "ONBOARDING" | "LIVE";
const ONBOARDING_STUCK_DAYS = 14;
const STEP_DONE = "ONBOARDING_STEP_DONE";
const STEP_REOPENED = "ONBOARDING_STEP_REOPENED";
/**
 * Onboarding checklist, stored in SaasOnboardingTask. Auto steps are ticked from the school's data every night
 * (and on "Abhi check karo"); a step ticked by hand stays ticked. Manual-only steps are never touched by the sync.
 */
export const ONBOARDING_CHECKS: { key: string; label: string; auto: boolean }[] = [
  { key: "admin_created", label: "Admin bana", auto: true },
  { key: "school_details", label: "School details", auto: true },
  { key: "teachers_imported", label: "Teachers add hue", auto: true },
  { key: "students_imported", label: "Students add hue", auto: true },
  { key: "fees_configured", label: "Fee structure", auto: true },
  { key: "timetable_set", label: "Timetable", auto: true },
  { key: "staff_attendance_method", label: "Staff attendance ka tareeka", auto: true },
  { key: "calendar_set", label: "School calendar", auto: true },
  { key: "payment_setup", label: "Payment setup", auto: true },
  { key: "teachers_started", label: "Teachers ne kaam shuru kiya", auto: true },
  { key: "office_started", label: "Office ne kaam shuru kiya", auto: true },
  { key: "training_completed", label: "Training ho gayi", auto: false },
];
/** Schools the team marked as not real customers; Health does not check them. */
export const HEALTH_SKIP_KINDS: Record<string, string> = { TEST: "Test school", INTERNAL: "Internal" };
export const CALL_OUTCOMES = ["Baat ho gayi", "Phone nahi uthaya", "Dikkat thi, theek kar di", "Training chahiye", "Baad me call karna hai"];

/** Things a teacher does in the app that count as work (logging in alone does not). */
const TEACHER_WORK_OPS = new Set([
  "markAttendance", "enterMarks", "saveExamMarks", "saveSeriesMarks", "submitExamMarks", "applyLeave",
  "markStaffAttendanceHere", "scanStaffAttendanceQr", "markTeacherOut", "assignAttendanceCover",
]);
/** Office work by area; the office part of the score wants 3+ areas in a week. */
const OFFICE_WORK: Record<string, string> = {
  collectFee: "Fees", collectPartialFees: "Fees", collectAllStudentFees: "Fees", issueFeeReceipt: "Fees", assignStudentFees: "Fees", createAdhocInvoice: "Fees", sendFeeReminders: "Fees", sendPayLink: "Fees",
  markStaffAttendance: "Staff attendance", correctStaffAttendance: "Staff attendance",
  createStudent: "Admissions", updateStudent: "Admissions", admissionKit: "Admissions", markStudentLeft: "Admissions",
  saveExpense: "Expenses", saveRecurringExpense: "Expenses",
  saveTimetableSlot: "Timetable", copyTimetableDay: "Timetable", assignAttendanceCover: "Timetable",
  publishNotice: "Notices",
  saveStaffPayroll: "Payroll", recordStaffSalaryPayment: "Payroll", recordStaffSalaryPaymentsBulk: "Payroll", reviseSalary: "Payroll",
  decideLeave: "Leave",
  issueDocument: "Documents", issueDocumentBatch: "Documents",
};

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
export type ScorePart = { key: string; label: string; points: number; got: number; detail: string };
export type HealthScore = { value: number; prev: number | null; parts: ScorePart[]; loss: string };
export type SetupItem = { label: string; points: number; got: number; hint: string };
export type StageEvent = { stage: HealthStage; at: Date; by: string };
export type OnboardingItem = { key: string; label: string; auto: boolean; pass: boolean; done: boolean; source: "auto" | "manual" | ""; doneAt: Date | null; hint: string };
export type HealthSkip = { orgId: string; name: string; kind: string; label: string; by: string; at: Date };
export type SchoolHealth = {
  orgId: string;
  skip: HealthSkip | null;
  name: string;
  tone: "red" | "amber" | "green";
  /** Work done over the last 7 school days, 0-100 (null before the school has 2 live school days). */
  score: HealthScore | null;
  setup: { value: number; items: SetupItem[] };
  /** ONBOARDING until the team presses "Live karo" (schools live for a week before stages existed default to LIVE). */
  stage: { stage: HealthStage; since: Date | null; by: string; explicit: boolean };
  onboarding: { percent: number; days: number; items: OnboardingItem[]; synced: boolean };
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
    prisma.saasOrg.findMany({ select: { id: true, schoolName: true, lifecycle: true, pipelineStage: true, subscriptionStatus: true, createdAt: true, customerSince: true } }),
    prisma.usageDaily.groupBy({ by: ["orgId"], where: { day: { gte: since } } }),
    prisma.teacher.groupBy({ by: ["orgId"], where: { archivedAt: null }, _count: { _all: true } }),
  ]);
  const skips = await healthSkips(new Map(orgs.map((o) => [o.id, o.schoolName])));
  const stages = await healthStages();
  const usedIds = new Set(used.map((u) => u.orgId).filter(Boolean));
  const withTeachers = new Set(teacherCounts.filter((t) => t._count._all > 0).map((t) => t.orgId));
  // Schools marked Onboarding by hand are shown even before anyone uses the app.
  const tracked = orgs.filter((o) => !skips.has(o.id) && ((o.lifecycle !== "LEAD" && isCustomerOrg(o) && usedIds.has(o.id) && withTeachers.has(o.id)) || stages.has(o.id)));
  return { tracked, stages, skipped: [...skips.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Latest Onboarding / Live mark per school. */
async function healthStages(orgId?: string) {
  const events = await prisma.saasAuditEvent.findMany({
    where: { action: HEALTH_STAGE_ACTION, ...(orgId ? { orgId } : {}) },
    orderBy: { createdAt: "desc" },
    select: { orgId: true, detail: true, actorEmail: true, createdAt: true },
  });
  const out = new Map<string, StageEvent>();
  for (const e of events) if (e.orgId && !out.has(e.orgId) && (e.detail === "LIVE" || e.detail === "ONBOARDING")) out.set(e.orgId, { stage: e.detail, at: e.createdAt, by: e.actorEmail });
  return out;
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

type HealthOrg = { id: string; schoolName: string; createdAt: Date; customerSince: Date | null };

async function schoolHealth(org: HealthOrg, today: string, now: Date, skip: HealthSkip | null = null, stageEvent: StageEvent | null = null): Promise<SchoolHealth> {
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

  const [usage, teachers, office, classes, students, attendance, staffDays, payments, lastPayment, calls, staffMembers, feeTemplates, feeStudents, timetable, config, holidayCount] =
    await Promise.all([
      prisma.usageDaily.findMany({ where: { orgId, day: { gte: oldest } }, select: { day: true, userId: true, opsJson: true } }),
      prisma.teacher.findMany({
        where: { orgId, archivedAt: null },
        select: { id: true, userId: true, staffMemberId: true, user: { select: { name: true, phone: true } }, classes: { select: { classId: true, classTeacher: true } } },
      }),
      prisma.user.findMany({ where: { orgId, role: { portal: "OFFICE" } }, select: { id: true, name: true, phone: true, role: { select: { name: true } } } }),
      prisma.class.findMany({ where: { orgId, archivedAt: null }, select: { id: true, name: true, section: true } }),
      prisma.student.findMany({ where: { orgId, leftOn: null }, select: { id: true, classId: true } }),
      prisma.attendance.findMany({ where: { orgId, date: { gte: windowFrom, lte: windowTo } }, select: { studentId: true, date: true, markedById: true } }),
      prisma.staffDay.findMany({ where: { orgId, date: { gte: windowFrom, lte: windowTo } }, select: { teacherId: true, staffId: true, date: true, inAt: true, inVia: true } }),
      prisma.payment.findMany({ where: { orgId, paidAt: { gte: windowFrom } }, select: { paidAt: true } }),
      prisma.payment.findFirst({ where: { orgId }, orderBy: { paidAt: "desc" }, select: { paidAt: true } }),
      prisma.saasAuditEvent.findMany({
        where: { orgId, action: HEALTH_CALL_ACTION, createdAt: { gte: new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000) } },
        orderBy: { createdAt: "desc" },
        select: { entityId: true, detail: true, actorEmail: true, createdAt: true },
      }),
      prisma.staffMember.findMany({ where: { orgId, archivedAt: null }, select: { id: true } }),
      prisma.feeTemplate.findMany({ where: { orgId }, select: { classId: true } }),
      prisma.feeInvoice.findMany({ where: { orgId }, distinct: ["studentId"], select: { studentId: true } }),
      prisma.timetableSlot.findMany({ where: { orgId }, distinct: ["classId"], select: { classId: true } }),
      prisma.schoolConfig.findFirst({ where: { orgId }, select: { name: true, upiId: true, payGateway: true, razorpayKeyId: true, cashfreeAppId: true, billdeskMerchantId: true, staffAttendanceJson: true } }),
      prisma.schoolHoliday.count({ where: { orgId } }),
    ]);
  const [tasks, stepEvents] = await Promise.all([
    prisma.saasOnboardingTask.findMany({ where: { orgId } }),
    prisma.saasAuditEvent.findMany({ where: { orgId, action: { in: [STEP_DONE, STEP_REOPENED] } }, orderBy: { createdAt: "desc" }, select: { action: true, entityId: true } }),
  ]);

  // ---- Raw activity ----
  const activeDays = new Map<string, Set<string>>();
  const workDays = new Map<string, Set<string>>();
  const officeCats = new Map<string, Set<string>>(); // day -> office work categories done that day
  const ops7 = new Map<string, Record<string, number>>();
  const orgOps = new Set<string>();
  const officeIds = new Set(office.map((u) => u.id));
  const mark = (m: Map<string, Set<string>>, key: string, day: string) => {
    if (!m.has(key)) m.set(key, new Set());
    m.get(key)!.add(day);
  };
  for (const row of usage) {
    mark(activeDays, row.userId, row.day);
    const ops = parseOps(row.opsJson);
    for (const op of Object.keys(ops)) {
      orgOps.add(op);
      if (TEACHER_WORK_OPS.has(op)) mark(workDays, row.userId, row.day);
      if (officeIds.has(row.userId) && OFFICE_WORK[op]) mark(officeCats, row.day, OFFICE_WORK[op]);
    }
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
  // A one-off setup day does not count: the bar must hold on at least 2 of the next 3 school days too.
  const onBar = (d: string) => (teachersOn.get(d) || 0) >= liveBar;
  const ascending = [...schoolDays].reverse().concat(today);
  const detectedLive =
    ascending.find((d, i) => {
      if (!onBar(d)) return false;
      const next = ascending.slice(i + 1, i + 4);
      return next.length < 3 ? next.every(onBar) : next.filter(onBar).length >= 2;
    }) || "";
  // The team's "Live karo" is the go-live date; before stages existed, a school live for a week counts as live.
  const stage: HealthStage = stageEvent ? stageEvent.stage : detectedLive && detectedLive <= addDays(today, -7) ? "LIVE" : "ONBOARDING";
  const liveFrom = stage === "LIVE" ? (stageEvent?.stage === "LIVE" ? istDay(stageEvent.at) : detectedLive) : detectedLive;
  const pastDays = liveFrom ? schoolDays.filter((d) => d >= liveFrom) : [];
  const lastSchoolDay = schoolDays[0] || "";
  const trendDays = pastDays.slice(0, 7);

  // Classes that have students; a class is "marked" on a day when any of its students has attendance (by anyone).
  const classOfStudent = new Map(students.map((s) => [s.id, s.classId]));
  const classesWithStudents = new Set(students.map((s) => s.classId));
  const liveClasses = classes.filter((c) => classesWithStudents.has(c.id));
  const marked = new Map<string, Set<string>>();
  for (const a of attendance) {
    const classId = classOfStudent.get(a.studentId);
    if (!classId) continue;
    const day = staffDayYmd(a.date);
    mark(marked, day, classId);
    if (a.markedById) mark(workDays, a.markedById, day);
  }
  const unmarkedOn = (day: string) => liveClasses.filter((c) => !marked.get(day)?.has(c.id));

  // Who answers for a class: its class teacher, else any teacher on it.
  const ownerOfClass = new Map<string, string>();
  for (const t of teachers) for (const tc of t.classes) if (tc.classTeacher) ownerOfClass.set(tc.classId, t.id);
  for (const t of teachers) for (const tc of t.classes) if (!ownerOfClass.has(tc.classId)) ownerOfClass.set(tc.classId, t.id);
  const classLabel = new Map(classes.map((c) => [c.id, className(c)]));
  // A teacher whose own classes all got marked that day did their job, even if someone else pressed the button.
  for (const t of teachers) {
    const own = liveClasses.filter((c) => ownerOfClass.get(c.id) === t.id);
    if (!own.length) continue;
    for (const [day, set] of marked) if (own.every((c) => set.has(c.id))) mark(workDays, t.userId, day);
  }

  // Staff attendance: who has a record each day; self check-ins (QR / location / beacon) count as teacher work.
  const recent5 = new Set(pastDays.slice(0, 5));
  const checkins = new Map<string, { self: number; office: number }>();
  const staffRecorded = new Map<string, Set<string>>(); // day -> person keys
  const teacherByTeacherId = new Map(teachers.map((t) => [t.id, t]));
  let schoolUsesSelfCheckin = false;
  for (const s of staffDays) {
    const key = s.teacherId ? `t:${s.teacherId}` : s.staffId ? `s:${s.staffId}` : "";
    if (!key) continue;
    const day = staffDayYmd(s.date);
    mark(staffRecorded, day, key);
    // A teacher with no class of their own has no attendance to mark: being at school (recorded) is the work.
    const noClassTeacher = s.teacherId ? teacherByTeacherId.get(s.teacherId) : undefined;
    if (noClassTeacher && !liveClasses.some((c) => ownerOfClass.get(c.id) === noClassTeacher.id)) mark(workDays, noClassTeacher.userId, day);
    if (!s.teacherId || !s.inAt) continue;
    const self = SELF_CHECKIN.has(s.inVia);
    if (self) {
      schoolUsesSelfCheckin = true;
      const t = teacherByTeacherId.get(s.teacherId);
      if (t) mark(workDays, t.userId, day);
    }
    if (!recent5.has(day)) continue;
    const c = checkins.get(s.teacherId) || { self: 0, office: 0 };
    if (self) c.self += 1;
    else c.office += 1;
    checkins.set(s.teacherId, c);
  }
  const linkedStaff = new Set(teachers.map((t) => t.staffMemberId).filter(Boolean));
  const staffPeople = teachers.length + staffMembers.filter((m) => !linkedStaff.has(m.id)).length;
  const schoolRecordsStaff = staffDays.length > 0;
  const feeDays = new Set(payments.map((p) => istDay(p.paidAt)));

  const lastOf = (m: Map<string, Set<string>>, key: string) => [...(m.get(key) || [])].sort().pop() || "";
  const lastActive = (userId: string) => lastOf(activeDays, userId);
  const lastWork = (userId: string) => lastOf(workDays, userId);
  const daysSince = (last: string) => (last === today ? 0 : pastDays.filter((d) => d > last).length);

  // ---- Health score: work done over the last 7 school days ----
  const scoreFor = (days: string[]): HealthScore | null => {
    if (days.length < 2) return null;
    const n = days.length;
    const classDays = liveClasses.length * n;
    const markedDays = days.reduce((sum, d) => sum + liveClasses.filter((c) => marked.get(d)?.has(c.id)).length, 0);
    const staffDaysTotal = staffPeople * n;
    const staffDaysDone = days.reduce((sum, d) => sum + (staffRecorded.get(d)?.size || 0), 0);
    const feeTarget = Math.max(1, Math.round((n * 3) / 7));
    const feeHit = days.filter((d) => feeDays.has(d)).length;
    const working = teachers.filter((t) => days.some((d) => workDays.get(t.userId)?.has(d))).length;
    const cats = new Set(days.flatMap((d) => [...(officeCats.get(d) || [])]));
    const ratio = (a: number, b: number) => (b ? Math.min(1, a / b) : 0);
    const parts: ScorePart[] = [
      { key: "attendance", label: "Class attendance", points: 35, got: 35 * ratio(markedDays, classDays), detail: `${markedDays}/${classDays} class-din marked` },
      { key: "staff", label: "Staff attendance", points: schoolRecordsStaff ? 20 : 0, got: 20 * ratio(staffDaysDone, staffDaysTotal), detail: schoolRecordsStaff ? `${Math.min(staffDaysDone, staffDaysTotal)}/${staffDaysTotal} staff-din record` : "School staff attendance app me nahi lagata (gina nahi)" },
      { key: "fees", label: "Fees", points: 20, got: 20 * ratio(feeHit, feeTarget), detail: `${feeHit} din fee entry (target ${feeTarget})` },
      { key: "teachers", label: "Teachers ka kaam", points: 15, got: 15 * ratio(working, teachers.length), detail: `${working}/${teachers.length} teachers ne kaam kiya` },
      { key: "office", label: "Office ka kaam", points: 10, got: 10 * ratio(cats.size, 3), detail: cats.size ? [...cats].join(", ") : "Kuch nahi" },
    ];
    if (!schoolRecordsStaff) parts[1].got = 0;
    const total = parts.reduce((s, p) => s + p.points, 0);
    const value = Math.round((parts.reduce((s, p) => s + p.got, 0) / total) * 100);
    // Re-scale each part to the 100-point view when staff is not counted.
    const scale = 100 / total;
    for (const p of parts) {
      p.points = Math.round(p.points * scale);
      p.got = Math.round(p.got * scale);
    }
    const worst = parts.filter((p) => p.points).sort((a, b) => b.points - b.got - (a.points - a.got))[0];
    return { value, prev: null, parts, loss: worst && worst.points - worst.got >= 3 ? `${worst.label} (−${worst.points - worst.got})` : "" };
  };
  const score = scoreFor(pastDays.slice(0, 7));
  const prevScore = scoreFor(pastDays.slice(7, 14));
  if (score && prevScore) score.prev = prevScore.value;

  // ---- Setup score: is the school ready to run on Anekio ----
  const ratio = (a: number, b: number) => (b ? Math.min(1, a / b) : 0);
  const templateClasses = new Set(feeTemplates.map((f) => f.classId));
  const ttClasses = new Set(timetable.map((t) => t.classId));
  const staffSetup = (() => {
    const s = parseStaffAttendanceSetup(config?.staffAttendanceJson);
    return s.qr || s.location || s.beacon;
  })();
  const payReady = !!(config?.upiId || (config?.payGateway && config.payGateway !== "NONE" && (config.razorpayKeyId || config.cashfreeAppId || config.billdeskMerchantId)));
  const goodTeachers = teachers.filter((t) => cleanPhone(t.user.phone) && t.classes.length).length;
  const officeWorked = office.some((u) => (workDays.get(u.id)?.size || 0) > 0) || officeCats.size > 0;
  const setupItems: SetupItem[] = [
    { label: "Classes + students", points: 15, got: 15 * ratio(liveClasses.length, classes.length), hint: `${liveClasses.length}/${classes.length} classes me students` },
    { label: "Teachers (phone + class)", points: 15, got: 15 * ratio(goodTeachers, teachers.length), hint: `${goodTeachers}/${teachers.length} teachers ready` },
    { label: "Fee structure", points: 20, got: 10 * ratio(liveClasses.filter((c) => templateClasses.has(c.id)).length, liveClasses.length) + 10 * ratio(feeStudents.length, students.length), hint: `${liveClasses.filter((c) => templateClasses.has(c.id)).length}/${liveClasses.length} classes ka fee plan · ${Math.min(feeStudents.length, students.length)}/${students.length} students ko fees` },
    { label: "Timetable", points: 10, got: 10 * ratio(liveClasses.filter((c) => ttClasses.has(c.id)).length, liveClasses.length), hint: `${liveClasses.filter((c) => ttClasses.has(c.id)).length}/${liveClasses.length} classes ka routine` },
    { label: "Staff attendance ka tareeka", points: 10, got: staffSetup ? 10 : 0, hint: staffSetup ? "QR / GPS / beacon set" : "Set nahi" },
    { label: "School calendar", points: 10, got: (config ? 5 : 0) + (holidayCount >= 3 ? 5 : 0), hint: `${holidayCount} chhuttiyan daali` },
    { label: "Payment setup", points: 10, got: payReady ? 10 : 0, hint: payReady ? "UPI / gateway juda" : "UPI ya gateway nahi juda" },
    { label: "Admin app me kaam", points: 10, got: officeWorked ? 10 : 0, hint: officeWorked ? "Office kaam kar raha hai" : "Office ne abhi kaam nahi kiya" },
  ].map((i) => ({ ...i, got: Math.round(i.got) }));
  const setup = { value: setupItems.reduce((s, i) => s + i.got, 0), items: setupItems };

  // ---- Onboarding checklist: live checks + what is stored (cron-ticked or ticked by hand) ----
  const recentDays = [today, ...schoolDays.slice(0, 3)];
  const halfMarked = recentDays.filter((d) => liveClasses.length && (marked.get(d)?.size || 0) >= Math.ceil(liveClasses.length / 2)).length;
  const officeRecent = recentDays.concat(schoolDays.slice(3, 7)).some((d) => [...(officeCats.get(d) || [])].some((c) => c === "Fees" || c === "Staff attendance"));
  const hintOf = (label: string) => setupItems.find((i) => i.label === label)?.hint || "";
  const checks: Record<string, { pass: boolean; hint: string }> = {
    admin_created: { pass: office.length > 0, hint: `${office.length} office user` },
    school_details: { pass: !!config && !!config.name && config.name !== "Anekio School", hint: config?.name ? `Naam: ${config.name}` : "School details nahi bhare" },
    teachers_imported: { pass: teachers.length > 0 && goodTeachers / teachers.length >= 0.9, hint: hintOf("Teachers (phone + class)") },
    students_imported: { pass: students.length > 0 && liveClasses.length / Math.max(1, classes.length) >= 0.9, hint: `${students.length} students · ${hintOf("Classes + students")}` },
    fees_configured: { pass: ratio(liveClasses.filter((c) => templateClasses.has(c.id)).length, liveClasses.length) >= 0.8 && ratio(feeStudents.length, students.length) >= 0.8, hint: hintOf("Fee structure") },
    timetable_set: { pass: ratio(liveClasses.filter((c) => ttClasses.has(c.id)).length, liveClasses.length) >= 0.8, hint: hintOf("Timetable") },
    staff_attendance_method: { pass: staffSetup, hint: hintOf("Staff attendance ka tareeka") },
    calendar_set: { pass: holidayCount >= 3, hint: hintOf("School calendar") },
    payment_setup: { pass: payReady, hint: hintOf("Payment setup") },
    teachers_started: { pass: halfMarked >= 2, hint: `Pichhle 4 din me ${halfMarked} din aadhi se zyada classes ki attendance lagi` },
    office_started: { pass: officeRecent, hint: officeRecent ? "Fees / staff attendance app me ho rahi hai" : "Fees / staff attendance ka kaam abhi app me nahi" },
    training_completed: { pass: false, hint: "Training ke baad haath se tick karo" },
  };
  const taskByKey = new Map(tasks.map((t) => [t.key, t]));
  const onboardingItems: OnboardingItem[] = ONBOARDING_CHECKS.map((c) => {
    const task = taskByKey.get(c.key);
    const lastManual = task ? stepEvents.find((e) => e.entityId === task.id) : undefined;
    const done = !!task?.done;
    return {
      key: c.key,
      label: c.label,
      auto: c.auto,
      pass: checks[c.key]?.pass || false,
      done,
      source: done ? (lastManual?.action === STEP_DONE ? "manual" : "auto") : "",
      doneAt: task?.doneAt || null,
      hint: checks[c.key]?.hint || "",
    };
  });
  const onboardingStart = stageEvent?.stage === "ONBOARDING" ? stageEvent.at : org.customerSince || org.createdAt;
  const onboarding = {
    percent: Math.round((onboardingItems.filter((i) => i.done).length / onboardingItems.length) * 100),
    days: Math.max(0, Math.round((now.getTime() - onboardingStart.getTime()) / 86_400_000)),
    items: onboardingItems,
    // Older schools have some of these keys from the first onboarding checklist; sync until every step exists.
    synced: ONBOARDING_CHECKS.every((c) => taskByKey.has(c.key)),
  };

  // ---- People rows ----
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
      lastActive: lastWork(t.userId),
      awayDays: daysSince(lastWork(t.userId)),
      unmarkedLastDay: lastDayUnmarked.filter((c2) => ownerOfClass.get(c2.id) === t.id).map(className),
      selfCheckins: c.self,
      officeCheckins: c.office,
    };
  });
  const adminRows: AdminHealth[] = office
    .map((u) => ({ userId: u.id, name: u.name, phone: cleanPhone(u.phone), role: u.role.name, lastActive: lastActive(u.id), awayDays: daysSince(lastActive(u.id)), ops7: ops7.get(u.id) || {} }))
    .sort((a, b) => b.lastActive.localeCompare(a.lastActive));

  // ---- Calls: only for people whose missing work costs points ----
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
  // The admin who actually works (most recent office work), else the most recent login.
  const officeWorker = [...office].sort((a, b) => lastWork(b.id).localeCompare(lastWork(a.id)) || lastActive(b.id).localeCompare(lastActive(a.id)))[0];
  const mainAdmin = officeWorker && adminRows.find((a) => a.userId === officeWorker.id);
  const adminPerson = mainAdmin && { userId: mainAdmin.userId, name: mainAdmin.name, phone: mainAdmin.phone, role: "Admin" as const, detail: mainAdmin.role };

  const recentTeacherUse = [today, ...pastDays.slice(0, 5)].some((d) => (teachersOn.get(d) || 0) > 0);
  const dormant = !liveFrom || (liveFrom < today && !recentTeacherUse);
  const lastFeeDay = lastPayment ? istDay(lastPayment.paidAt) : "";
  if (dormant) {
    const lastUse = [...teachersOn.keys()].sort().pop() || "";
    const problem = liveFrom ? `School ne Anekio chalana band kar diya: teachers aakhri baar ${lastUse} ko aaye` : "School ne abhi tak Anekio shuru nahi kiya (teachers app use nahi karte)";
    summary.push(liveFrom ? "Use band" : "Shuru nahi hua");
    if (adminPerson) add(adminPerson, "red", problem, "Namaste, Anekio se. Teachers app use nahi kar pa rahe, koi dikkat hai? Hum school aake training de sakte hain.");
  } else {
    const part = (key: string) => score?.parts.find((p) => p.key === key);
    const weak = (key: string, below: number) => {
      const p = part(key);
      return !!p && p.points > 0 && p.got / p.points < below;
    };
    if (adminPerson && weak("fees", 0.5)) {
      add(adminPerson, weak("fees", 0.2) ? "red" : "amber", `Fees app me kam ja rahi hai: ${part("fees")!.detail}${lastFeeDay ? ` · aakhri ${lastFeeDay}` : ""}`, "Fees app me entry kam ho rahi hai. Register me likh rahe hain ya app me koi dikkat?");
      summary.push("Fees entry kam");
    }
    if (adminPerson && weak("office", 0.34)) {
      add(adminPerson, "amber", `Office ka kaam app me kam: ${part("office")!.detail}`, "Office ka kaam (fees, staff attendance, expenses) app me ho raha hai? Kuch sikhana ho toh batayein.");
    }
    if (adminPerson && schoolRecordsStaff && weak("staff", 0.6)) {
      add(adminPerson, "amber", `Staff attendance poori nahi lag rahi: ${part("staff")!.detail}`, "Staff attendance roz app me lag rahi hai? Teachers ko check-in me dikkat hai?");
    }
    for (const a of adminRows) {
      const resets = a.ops7.adminSetPassword || 0;
      if (resets < 3) continue;
      add({ userId: a.userId, name: a.name, phone: a.phone, role: "Admin", detail: a.role }, "amber", `Is hafte ${resets} baar teachers ka password reset kiya`, "Teachers ka password baar-baar reset ho raha hai. Kisi ko login me dikkat hai? Hum help kar dete hain.");
    }

    for (const t of teacherRows) {
      const person = { userId: t.userId, name: t.name, phone: t.phone, role: "Teacher" as const, detail: t.classes.length ? t.classes.join(", ") : "Koi class nahi" };
      if (t.awayDays >= TEACHER_AWAY_DAYS) {
        add(person, "red", t.lastActive ? `${t.awayDays} school-din se koi kaam nahi (na attendance, na check-in)` : "Live hone ke baad koi kaam nahi kiya", "Namaste, Anekio se. App me login ho raha hai? Attendance lagane me koi dikkat?");
      }
      if (t.unmarkedLastDay.length) {
        const twoDays = pastDays[1] ? unmarkedOn(pastDays[1]).some((c) => t.unmarkedLastDay.includes(className(c))) : false;
        add(person, twoDays ? "red" : "amber", `${t.unmarkedLastDay.join(", ")} ki attendance ${twoDays ? "2 school-din se" : `${lastSchoolDay} ko`} nahi lagi`, `${t.unmarkedLastDay.join(", ")} ki attendance app me nahi lagi. Koi dikkat thi?`);
      }
      if (schoolUsesSelfCheckin && t.selfCheckins === 0 && t.officeCheckins >= 3) {
        add(person, "amber", `Khud check-in nahi karte, office ne ${t.officeCheckins} baar lagaya`, "Aap app se khud check-in kar paa rahe hain? Phone me location on hai?");
      }
      if (!t.phone) fixes.push({ orgId, school: org.schoolName, problem: `${t.name} (teacher): phone number nahi hai ya galat hai` });
      if (!t.classes.length) fixes.push({ orgId, school: org.schoolName, problem: `${t.name} (teacher): koi class assign nahi` });
    }
    for (const c of liveClasses) if (!ownerOfClass.has(c.id)) fixes.push({ orgId, school: org.schoolName, problem: `Class ${className(c)}: koi teacher nahi` });
    if (mainAdmin && !mainAdmin.phone) fixes.push({ orgId, school: org.schoolName, problem: `${mainAdmin.name} (admin): phone number nahi hai ya galat hai` });

    if (liveFrom === today) summary.push("Aaj live hua");
    if (lastDayUnmarked.length) summary.push(`${plural(lastDayUnmarked.length, "class", "classes")} ki attendance nahi lagi (${lastSchoolDay})`);
    const idle = teacherRows.filter((t) => t.awayDays >= TEACHER_AWAY_DAYS).length;
    if (idle) summary.push(`${plural(idle, "teacher")} ${TEACHER_AWAY_DAYS}+ din se koi kaam nahi`);
    if (score?.prev != null && score.prev - score.value >= 15) summary.push(`Score ${score.prev - score.value} gira`);
  }

  const trend: DayTrend[] = trendDays.map((day) => ({
    day,
    teachersActive: teachers.filter((t) => workDays.get(t.userId)?.has(day)).length,
    teachersTotal: teachers.length,
    classesMarked: liveClasses.filter((c) => marked.get(day)?.has(c.id)).length,
    classesTotal: liveClasses.length,
  }));

  if (stage === "ONBOARDING") {
    // Onboarding schools are judged by setup progress, not daily work.
    calls_.length = 0;
    summary.length = 0;
    const pending = onboardingItems.filter((i) => !i.done).map((i) => i.label);
    summary.push(`${onboarding.days} din se onboarding`);
    if (pending.length) summary.push(`${pending.length} step baaki`);
    if (adminPerson && pending.length && onboarding.days >= 3) {
      add(
        adminPerson,
        onboarding.days > ONBOARDING_STUCK_DAYS ? "red" : "amber",
        `Onboarding ${onboarding.days} din se · baaki: ${pending.slice(0, 4).join(", ")}${pending.length > 4 ? ` +${pending.length - 4}` : ""}`,
        `Namaste, Anekio se. Setup me ${pending[0]} baaki hai, kab tak ho jaayega? Hum help kar dete hain.`
      );
    }
  }

  const open = calls_.filter((c) => !c.snoozed);
  let tone: SchoolHealth["tone"];
  if (stage === "ONBOARDING") tone = onboarding.percent >= 100 ? "green" : onboarding.days > ONBOARDING_STUCK_DAYS ? "red" : "amber";
  else if (dormant) tone = "red";
  else if (score) {
    tone = score.value >= 80 ? "green" : score.value >= 60 ? "amber" : "red";
    if (tone === "green" && score.prev != null && score.prev - score.value >= 15) tone = "amber";
    // Class attendance is the daily core: a school missing much of it is never "green", whatever the other parts say.
    const att = score.parts.find((p) => p.key === "attendance");
    if (tone === "green" && att && att.points && att.got / att.points < 0.6) {
      tone = "amber";
      summary.push(`Attendance sirf ${Math.round((att.got / att.points) * 100)}% lagi`);
    }
  } else tone = open.some((c) => c.tone === "red") ? "red" : calls_.length ? "amber" : "green";
  calls_.sort((a, b) => Number(a.snoozed) - Number(b.snoozed) || (a.tone === b.tone ? 0 : a.tone === "red" ? -1 : 1) || (a.person.role === b.person.role ? 0 : a.person.role === "Admin" ? -1 : 1));
  return {
    orgId,
    skip,
    name: org.schoolName,
    tone,
    score,
    setup,
    stage: { stage, since: stageEvent?.at || null, by: stageEvent?.by || "", explicit: !!stageEvent },
    onboarding,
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
    const { tracked, skipped, stages } = await trackedOrgs(today);
    let schools = await Promise.all(tracked.map((o) => schoolHealth(o, today, now, null, stages.get(o.id) || null)));
    // First look at an onboarding school: fill its checklist now instead of waiting for the night.
    const fresh = schools.filter((s) => s.stage.stage === "ONBOARDING" && !s.onboarding.synced).map((s) => s.orgId);
    if (fresh.length) {
      await writeOnboarding(schools.filter((s) => fresh.includes(s.orgId)), now);
      schools = await Promise.all(tracked.map((o) => schoolHealth(o, today, now, null, stages.get(o.id) || null)));
    }
    const rank = { red: 0, amber: 1, green: 2 };
    schools.sort((a, b) => rank[a.tone] - rank[b.tone] || a.name.localeCompare(b.name));
    return { today, schools, skipped };
  });
}

export async function schoolHealthDetail(orgId: string, now = new Date()) {
  const today = istDay(now);
  return runWithoutTenant(async () => {
    const org = await prisma.saasOrg.findUnique({ where: { id: orgId }, select: { id: true, schoolName: true, createdAt: true, customerSince: true } });
    if (!org) return null;
    const skip = (await healthSkips(new Map([[org.id, org.schoolName]]), org.id)).get(org.id) || null;
    const stageEvent = (await healthStages(org.id)).get(org.id) || null;
    let school = await schoolHealth(org, today, now, skip, stageEvent);
    if (school.stage.stage === "ONBOARDING" && !school.onboarding.synced) {
      await writeOnboarding([school], now);
      school = await schoolHealth(org, today, now, skip, stageEvent);
    }
    return school;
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

/** Store the checklist: auto steps follow the data, steps ticked by hand stay ticked, manual-only steps are left alone. */
async function writeOnboarding(schools: SchoolHealth[], now: Date) {
  let updated = 0;
  for (const school of schools) {
    for (const [i, item] of school.onboarding.items.entries()) {
      const want = item.auto ? item.pass || item.source === "manual" : item.done;
      const label = ONBOARDING_CHECKS[i].label;
      const existing = await prisma.saasOnboardingTask.findUnique({ where: { orgId_key: { orgId: school.orgId, key: item.key } } });
      if (!existing) {
        await prisma.saasOnboardingTask.create({ data: { orgId: school.orgId, key: item.key, label, sortOrder: 100 + i, done: want, doneAt: want ? now : null } });
        updated += 1;
      } else if (existing.done !== want) {
        await prisma.saasOnboardingTask.update({ where: { id: existing.id }, data: { done: want, doneAt: want ? now : null } });
        updated += 1;
      }
    }
  }
  return updated;
}

/** Nightly (and "Abhi check karo"): tick onboarding steps from each onboarding school's data. */
export async function syncOnboarding(input: { orgId?: string } = {}, now = new Date()) {
  const today = istDay(now);
  return runWithoutTenant(async () => {
    const { tracked, stages } = await trackedOrgs(today);
    const orgs = input.orgId ? await prisma.saasOrg.findMany({ where: { id: input.orgId }, select: { id: true, schoolName: true, createdAt: true, customerSince: true } }) : tracked;
    const schools = await Promise.all(orgs.map((o) => schoolHealth(o, today, now, null, stages.get(o.id) || null)));
    const onboarding = schools.filter((s) => s.stage.stage === "ONBOARDING" || input.orgId);
    const updated = await writeOnboarding(onboarding, now);
    return { schools: onboarding.length, updated };
  });
}

export async function setHealthStage(orgId: string, stage: string, actorEmail: string) {
  if (stage !== "LIVE" && stage !== "ONBOARDING") throw new Error("Pick Onboarding or Live.");
  const org = await prisma.saasOrg.findUnique({ where: { id: orgId }, select: { id: true } });
  if (!org) throw new Error("School not found.");
  await logCrm(actorEmail, HEALTH_STAGE_ACTION, { orgId, entityType: "ORGANISATION", entityId: orgId, detail: stage });
  await prisma.saasOrg.update({ where: { id: orgId }, data: { onboardingStatus: stage === "LIVE" ? "COMPLETE" : "IN_PROGRESS" } });
  if (stage === "ONBOARDING") await syncOnboarding({ orgId });
}

/** Tick or untick an onboarding step by hand; a hand tick survives the nightly sync. */
export async function setOnboardingStep(orgId: string, key: string, done: boolean, actorEmail: string) {
  const index = ONBOARDING_CHECKS.findIndex((c) => c.key === key);
  if (index < 0) throw new Error("Unknown onboarding step.");
  const label = ONBOARDING_CHECKS[index].label;
  const task = await prisma.saasOnboardingTask.upsert({
    where: { orgId_key: { orgId, key } },
    create: { orgId, key, label, sortOrder: 100 + index, done, doneAt: done ? new Date() : null },
    update: { done, doneAt: done ? new Date() : null },
  });
  await logCrm(actorEmail, done ? STEP_DONE : STEP_REOPENED, { orgId, entityType: "ONBOARDING", entityId: task.id, detail: label });
}
