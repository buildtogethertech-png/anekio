import { takenRollsByClass } from "./student-rolls";
import { orgHasFeature } from "./org-features";
import {
  getClassRoster,
  getClassExamPapers,
  getClassExamSeries,
  getClassTimetable,
  getDeskPulse,
  getParentWithChildren,
  getPeople,
  getPeopleExamPack,
  getPublishedSeries,
  getScheduleSetup,
  getStaffRoster,
  getStudentBundle,
  getStudentForUser,
  getTeacherDesk,
  getTeacherProfile,
  getTeacherTimetable,
  getUpcomingExams,
  noticesForUser,
} from "./data";
import { slotLabel } from "./timetable-activity";
import { parseActivityCatalog, parseActivityPlan, parseTeacherActivities } from "./school-activities";
import { loadSchoolDay, parseSchoolDay } from "./school-day";
import { isCircularNotice } from "./notices";
import { ensureStaffRecord, leaveBundleFor } from "./leave";
import { gradePolicyFrom, marksVisible, effectiveExamPlan, parseExamPlan, timetableVisible, ymd, addDays } from "./exams";
import { parentMaySeeExamResult } from "./exam-marks";
import { teacherClassTestChoices } from "./exam-evaluators";
import { parsePayrollRules, parseShiftMarks, personKey, settleShiftDay, shiftsOn, type ShiftMark } from "./payroll";
import { loadShiftSpans, savedShiftMarks } from "./staff-shifts";
import { loadStaffAttendanceSetup } from "./staff-attendance-setup";
import { collapseStaffDaysByDate, parseOutLog, staffAttendanceInMark, staffDayWindow, staffDayYmd } from "./staff-day";
import { feeLineTotal, invoiceBalance, parseFeeCatalogState, parseFeeLines, reportCardFeeHoldFromConfig } from "./fees";
import { studentLetter } from "./letter";
import { payFormFromSecrets, paySecretsFromRow } from "./pay-config";
import type { AccessUser } from "./permissions";
import { can, PERMISSIONS, scopeFor, scopePolicyFor } from "./permissions";
import { onboardingBundle } from "./onboarding";
import { prisma } from "./prisma";
import { realEmail } from "./phone";
import { listManagerOptions, reportUserIds, teamClassIds } from "./reports";
import { placeLines, schoolFromConfig } from "./school";
import { listRoles } from "./roles";
import { parseWeekdays, weekCapacity, WEEKDAY_SHORT } from "./schedule";
import { formatSubjectLabel, labeledTeacherSkills, parseSubjectCatalog, subjectCatalogForSchool, subjectDto } from "./subject-code";
import { ensureSchoolSessions } from "./school-session";
import { documentStudioBundle } from "./document-studio";
import { CONTEST_TYPE_LABEL, daysLate, formatInr, LEVEL_LABEL, PATH_LABEL, percent, publicOrigin } from "./utils";
import { admissionCustomValues, admissionFormFields, applySchoolClassOptions, classLabelsFrom, effectiveFormJson, staffOnboardingFormFields, websiteFormFields } from "./admission-form";
import { subscriptionLockForUser, subscriptionOverviewForUser } from "./anekio-site";
import { configuredAdmissionFormJson } from "./admission-form-config";
import { combinedWithLabels, groupCombined } from "./timetable-combined";
import { staffAnswersFrom, studentAnswersFrom } from "./custom-fields";
import { monthOf, salaryForMonth, salaryHistoryOf } from "./salary-history";
import { sortClassesByLabel } from "./class-teacher-access";

function inDate(value: Date | string) {
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function inTime(value: Date | string) {
  return new Date(value).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

function serializeFamilyFeeInvoice(inv: {
  id: string;
  title: string;
  period?: string | null;
  dueDate: Date;
  amount: number;
  linesJson: string;
  metadataJson?: string | null;
  shareToken?: string | null;
  payments: { amount: number }[];
}) {
  const b = invoiceBalance(inv);
  return {
    id: inv.id,
    title: inv.title,
    due: inDate(inv.dueDate),
    amount: formatInr(inv.amount),
    paid: formatInr(b.paid),
    remaining: formatInr(b.remaining),
    dueNow: b.dueNow,
    period: inv.period || "",
    dueAt: new Date(inv.dueDate).toISOString(),
    display: b.display.toLowerCase(),
    lateLabel: b.lateLabel,
    lines: feeLineTotal(parseFeeLines(inv.linesJson)).rows.map((l) => `${l.label} ${formatInr(l.value)}`),
    token: inv.shareToken,
    invoiceUrl: inv.shareToken ? `${publicOrigin()}/i/${inv.shareToken}` : "",
    receiptUrl: inv.shareToken && b.display === "PAID" ? `${publicOrigin()}/pay/${inv.shareToken}?paid=1` : "",
    payUrl: inv.shareToken ? `${publicOrigin()}/pay/${inv.shareToken}` : "",
  };
}

function adhocMeta(metadataJson?: string | null) {
  try {
    const parsed = JSON.parse(metadataJson || "{}") as { adhoc?: { note?: string; attachments?: { path?: string; name?: string }[] } };
    const attachments = (Array.isArray(parsed?.adhoc?.attachments) ? parsed.adhoc.attachments : [])
      .map((row) => ({ path: String(row?.path || ""), name: String(row?.name || "Attachment") }))
      .filter((row) => row.path);
    return { note: String(parsed?.adhoc?.note || ""), attachments };
  } catch {
    return { note: "", attachments: [] };
  }
}

function serializePeopleFeeInvoice(inv: {
  id: string;
  title: string;
  kind?: string | null;
  period?: string | null;
  dueDate: Date;
  amount: number;
  linesJson?: string | null;
  metadataJson?: string | null;
  shareToken?: string | null;
  payments: {
    amount: number;
    method?: string;
    reference?: string | null;
    notes?: string | null;
    proofPath?: string | null;
    paidAt?: Date;
    receipt?: { id: string; receiptNo: string; shareToken: string; amount: number; status: string } | null;
  }[];
}) {
  const paidAmt = inv.payments.reduce((n, payment) => n + payment.amount, 0);
  const balance = invoiceBalance({ ...inv, paid: paidAmt });
  const invoiceUrl = inv.shareToken ? `${publicOrigin()}/i/${inv.shareToken}` : "";
  const receiptUrl = inv.shareToken && balance.display === "PAID" ? `${publicOrigin()}/pay/${inv.shareToken}?paid=1` : "";
  const lines = parseFeeLines(inv.linesJson)
    .filter((line) => String(line.scope || "ALL").toUpperCase() !== "ADD_ON")
    .map((line) => ({ label: line.label, amount: Math.max(0, Math.round(Number(line.amount) || 0)) }))
    .filter((line) => line.label && line.amount > 0);
  return {
    id: inv.id,
    title: inv.title,
    period: inv.period || "",
    due: inv.dueDate.toLocaleDateString("en-IN"),
    dueAt: inv.dueDate.toISOString(),
    amount: formatInr(inv.amount),
    paid: formatInr(paidAmt),
    remaining: balance.remaining ? formatInr(balance.remaining) : "",
    dueNow: balance.dueNow,
    late: balance.late,
    lateLabel: balance.lateLabel,
    status: balance.display.toLowerCase(),
    kind: inv.kind || "",
    ...adhocMeta(inv.metadataJson),
    canCancel: inv.kind === "ADHOC" && inv.payments.length === 0,
    lines,
    invoiceUrl,
    receiptUrl,
    payments: inv.payments.map((payment) => ({
      amount: formatInr(payment.amount),
      method: payment.method || "",
      reference: payment.reference || "",
      notes: payment.notes || "",
      proofPath: payment.proofPath || "",
      paidAt: payment.paidAt ? payment.paidAt.toISOString() : "",
      amountValue: payment.amount,
      receiptId: payment.receipt?.id || "",
      receiptNo: payment.receipt?.receiptNo || "",
      receiptTotal: payment.receipt?.amount || 0,
      receiptUrl: payment.receipt ? `${publicOrigin()}/pay/r/${payment.receipt.shareToken}` : "",
    })),
  };
}

function staffLeaveDays(
  rows: {
    teacherId: string | null;
    staffId: string | null;
    from: string;
    to: string;
    reason: string;
    type: { name: string; paid: boolean };
  }[],
  kind: "teacher" | "staff",
  id: string
) {
  const out: { date: string; reason: string; paid: boolean; typeName: string }[] = [];
  for (const row of rows) {
    if (kind === "teacher" && row.teacherId !== id) continue;
    if (kind === "staff" && row.staffId !== id) continue;
    let cursor = row.from.slice(0, 10);
    const end = row.to.slice(0, 10);
    for (let i = 0; i < 62 && cursor && cursor <= end; i += 1) {
      out.push({
        date: cursor,
        reason: row.reason || row.type.name,
        paid: row.type.paid !== false,
        typeName: row.type.name,
      });
      cursor = addDays(cursor, 1);
    }
  }
  return out;
}

function mapPersonStaffDays(
  days: {
    teacherId: string | null;
    staffId: string | null;
    date: Date;
    status: string;
    remark: string;
    inAt: string;
    outAt: string;
    startTimeUsed: string;
    computedStatus: string | null;
    inVia?: string;
    outVia?: string;
    outLogJson?: string;
    shiftMarksJson?: string;
    geoJson?: string;
  }[],
  kind: "teacher" | "staff",
  id: string
) {
  const rows = days.filter((d) => (kind === "teacher" ? d.teacherId === id : d.staffId === id));
  const today = staffDayYmd(new Date());
  return [...collapseStaffDaysByDate(rows).entries()].map(([date, d]) => settleShiftDay({
    date,
    status: d.status,
    remark: d.remark || "",
    inAt: d.inAt || "",
    outAt: d.outAt || "",
    startTimeUsed: d.startTimeUsed || "",
    computedStatus: d.computedStatus || "",
    inVia: d.inVia || "",
    outVia: d.outVia || "",
    outLog: parseOutLog(d.outLogJson),
    ...(d.shiftMarksJson ? { shiftMarks: parseShiftMarks(d.shiftMarksJson) } : {}),
    // GPS accuracy of a check in / out by location (metres), so the office can see a rough one.
    inAcc: geoAccuracy(d.geoJson, "in"),
    outAcc: geoAccuracy(d.geoJson, "out"),
  }, date < today));
}

function geoAccuracy(raw: string | null | undefined, side: "in" | "out") {
  try {
    const acc = Number(JSON.parse(raw || "{}")?.[side]?.acc);
    return Number.isFinite(acc) && acc > 0 ? Math.round(acc) : null;
  } catch {
    return null;
  }
}

function staffDepartment(kind: "teacher" | "staff", portal?: string | null) {
  if (kind === "teacher") return "Academic";
  if (portal === "OFFICE") return "Administration";
  return "Support";
}

function currentRoll(row: { classId: string; enrollments?: { classId: string; rollNumber: number }[] }) {
  return row.enrollments?.find((enrollment) => enrollment.classId === row.classId)?.rollNumber || null;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

async function classFeeGaps(classes: { id: string; name: string; section: string; _count: { students: number } }[]) {
  const withStudents = classes.filter((c) => c._count.students > 0);
  if (!withStudents.length) return [];
  const now = new Date();
  const months = [0, 1].map((add) => {
    const d = new Date(now.getFullYear(), now.getMonth() + add, 1);
    return { period: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}` };
  });
  const templates = await prisma.feeTemplate.findMany({
    where: { classId: { in: withStudents.map((c) => c.id) } },
    select: { classId: true, startsPeriod: true, endsPeriod: true, _count: { select: { lines: true } } },
  });
  const covers = (classId: string, period: string) =>
    templates.some(
      (t) =>
        t.classId === classId &&
        t._count.lines > 0 &&
        (!t.startsPeriod || t.startsPeriod <= period) &&
        (!t.endsPeriod || period <= t.endsPeriod)
    );
  const gaps: { classId: string; classLabel: string; students: number; period: string; periodLabel: string }[] = [];
  for (const c of withStudents) {
    const missing = months.find((m) => !covers(c.id, m.period));
    if (missing) gaps.push({ classId: c.id, classLabel: `${c.name}-${c.section}`, students: c._count.students, period: missing.period, periodLabel: missing.label });
  }
  return gaps;
}

/** Office user who is "Also a teacher": a small summary for the office Desk ("My teaching today"). */
async function myTeachingToday(user: AccessUser) {
  const teacher = await prisma.teacher.findUnique({ where: { userId: user.id }, select: { id: true, teachingOnly: true } });
  if (!teacher?.teachingOnly) return null;
  const js = new Date().getDay();
  const weekday = js === 0 ? 7 : js;
  const [periodsToday, marksToEnter, papersToSet] = await Promise.all([
    prisma.timetableSlot
      .findMany({ where: { teacherId: teacher.id, weekday }, select: { id: true, combinedId: true, teacherId: true, periodId: true, weekday: true } })
      .then((rows) => groupCombined(rows).length),
    prisma.exam.count({
      where: { teacherId: teacher.id, date: { lte: new Date() }, workflowStatus: { in: ["SCHEDULED", "IN_PROGRESS", "MARKS_DRAFT", "CORRECTION_REQUIRED"] } },
    }),
    prisma.exam.count({ where: { setterId: teacher.id, paperAt: null, workflowStatus: { not: "PUBLISHED" } } }),
  ]);
  return { periodsToday, marksToEnter, papersToSet };
}

async function staffAttendanceSelf(user: AccessUser) {
  // An office employee who also teaches keeps ONE attendance record: their StaffMember row.
  const teacherRow = await prisma.teacher.findUnique({
    where: { userId: user.id },
    select: { id: true, employeeId: true, teachingOnly: true, user: { select: { name: true } } },
  });
  const teacher = teacherRow && !teacherRow.teachingOnly ? teacherRow : null;
  const staff = teacher
    ? null
    : await prisma.staffMember.findUnique({
        where: { userId: user.id },
        select: { id: true, name: true, employeeId: true },
      });
  if (!teacher && !staff) return null;
  const kind = teacher ? ("teacher" as const) : ("staff" as const);
  const id = teacher?.id || staff!.id;
  const stamp = staffDayYmd(new Date());
  const { from, to } = staffDayWindow(stamp);
  const rows = teacher
    ? await prisma.staffDay.findMany({ where: { teacherId: id, date: { gte: from, lte: to } } })
    : await prisma.staffDay.findMany({ where: { staffId: id, date: { gte: from, lte: to } } });
  const todayRow = rows.filter((row) => staffDayYmd(row.date) === stamp).find((row) => row.inAt) || rows.find((row) => staffDayYmd(row.date) === stamp) || null;
  const parts = shiftsOn((await loadShiftSpans([personKey(kind, id)])).get(personKey(kind, id)), stamp);
  // Two shifts: the phone shows the shift they are in (or came from last), not the first one of the day.
  const marks: ShiftMark[] = parts.length > 1 ? savedShiftMarks(parts, todayRow) : [];
  const latest = [...marks].reverse().find((m) => m.inAt);
  const shift = (latest && parts.find((p) => p.shiftId === latest.shiftId)) || parts[0];
  return {
    kind,
    id,
    name: teacher ? teacher.user.name : staff!.name,
    employeeId: teacher ? teacher.employeeId : staff!.employeeId,
    today: {
      date: stamp,
      marked: staffAttendanceInMark(todayRow),
      status: todayRow?.status || "",
      inAt: latest?.inAt || todayRow?.inAt || "",
      outAt: todayRow?.outAt || "",
      outLog: parseOutLog(todayRow?.outLogJson),
      ...(marks.length ? { shiftMarks: marks } : {}),
    },
    attendanceSetup: await loadStaffAttendanceSetup(),
    shift: shift ?? null,
  };
}

export function isBellNotice(n: { kind?: string | null; body?: string | null; recipients?: unknown[] }) {
  return isCircularNotice(n) || Boolean(n.recipients?.length);
}

function noticeSummary(n: { id: string; title: string; body: string; createdAt: Date; author: { name: string } }) {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    createdAt: inDate(n.createdAt),
    author: n.author.name,
  };
}

function parseJsonList(value: string | null | undefined, fallback: string[]) {
  try {
    const parsed = JSON.parse(value || "[]");
    if (!Array.isArray(parsed)) return fallback;
    const rows = parsed.map((item) => String(item || "").trim()).filter(Boolean);
    return rows.length ? rows : fallback;
  } catch {
    return fallback;
  }
}

async function timetableForClass(classId: string) {
  const [{ config, periods }, slots] = await Promise.all([getScheduleSetup(), getClassTimetable(classId)]);
  const weekdays = parseWeekdays(config?.weekdays);
  return {
    weekdays: weekdays.map((d) => ({ n: d, label: WEEKDAY_SHORT[d] || String(d) })),
    periods: periods.map((p) => ({ id: p.id, name: p.name, start: p.startsAt, end: p.endsAt })),
    slots: slots.map((s) => ({
      weekday: s.weekday,
      periodId: s.periodId,
      period: s.period.name,
      subject: slotLabel(s),
      activity: Boolean(!s.subject && s.activity),
      teacher: s.teacher?.user.name || "",
      room: s.room?.name || "",
      classLabel: s.class ? `${s.class.name}-${s.class.section}` : "",
    })),
  };
}

function serializeChild(
  child: NonNullable<Awaited<ReturnType<typeof getStudentBundle>>>,
  extras?: {
    timetable?: Awaited<ReturnType<typeof timetableForClass>> | null;
    upcoming?: { title: string; subject: string; date: string }[];
    hideResults?: boolean;
  }
) {
  const visible = extras?.hideResults ? [] : child.examResults.filter((r) => parentMaySeeExamResult(r.exam));
  const by = new Map<string, { marks: number; max: number; n: number }>();
  for (const r of visible) {
    const name = formatSubjectLabel(r.exam.subject.code, r.exam.subject.name);
    const cur = by.get(name) ?? { marks: 0, max: 0, n: 0 };
    cur.marks += r.marks;
    cur.max += r.exam.maxMarks;
    cur.n += 1;
    by.set(name, cur);
  }
  const scored = [...by.entries()].map(([name, v]) => {
    const pct = percent(v.marks, v.max);
    return { name, pct, n: v.n };
  });
  const listed = child.class.subjects ?? [];
  const names = listed.length ? listed.map((s) => s.name) : scored.map((s) => s.name);
  const subjects = names
    .map((name) => {
      const row = listed.find((s) => s.name === name);
      const marks = scored.find((s) => s.name === name);
      const pct = marks?.pct ?? 0;
      const n = marks?.n ?? 0;
      const week = (extras?.timetable?.slots ?? [])
        .filter((s) => s.subject === name)
        .map((s) => {
          const p = extras?.timetable?.periods.find((x) => x.id === s.periodId || x.name === s.period);
          const day = extras?.timetable?.weekdays.find((d) => d.n === s.weekday)?.label || "";
          return { day, period: s.period, start: p?.start || "", end: p?.end || "" };
        });
      const next = extras?.upcoming?.find((e) => e.subject === name);
      return {
        name,
        pct,
        n,
        hint: n ? (pct >= 80 ? "Push this." : pct < 70 ? "Build this." : "Steady.") : "No paper yet.",
        teacher: row?.teacher?.user.name || extras?.timetable?.slots.find((s) => s.subject === name)?.teacher || "",
        week,
        nextTest: next ? { title: next.title, date: next.date } : null,
      };
    })
    .sort((a, b) => b.pct - a.pct || a.name.localeCompare(b.name));

  const letter = studentLetter({
    name: child.name,
    interests: child.interests,
    results: visible,
    entries: child.contestEntries,
  });

  return {
    id: child.id,
    name: child.name,
    classLabel: `${child.class.name}-${child.class.section}`,
    rollNumber: currentRoll(child),
    admissionNo: child.admissionNo,
    born: child.dateOfBirth ? inDate(child.dateOfBirth) : "",
    email: child.user?.email || "",
    parentName: child.parent?.user.name || "",
    parentPhone: child.parent?.phone || "",
    parentEmail: child.parent?.user.email || "",
    interests: child.interests.map((i) => PATH_LABEL[i.tag] || i.tag),
    attendance: child.attendance.map((a) => ({
      id: a.id,
      date: inDate(a.date),
      rawDate: a.date.toISOString().slice(0, 10),
      status: a.status.toLowerCase(),
    })),
    subjects,
    tests: visible.map((r) => ({
      id: r.id,
      examId: r.exam.id,
      seriesId: r.exam.seriesId || r.exam.series?.id || "",
      seriesName: r.exam.series?.name || r.exam.title,
      title: r.exam.title,
      subject: formatSubjectLabel(r.exam.subject.code, r.exam.subject.name),
      date: inDate(r.exam.date),
      marks: r.marks,
      max: r.exam.maxMarks,
      pct: percent(r.marks, r.exam.maxMarks),
      remarks: r.remarks || "",
      absent: Boolean(r.absent),
    })),
    papers: child.papers
      .filter((p) => marksVisible(p.exam))
      .map((p) => ({
        id: p.id,
        examId: p.exam.id,
        seriesId: p.exam.seriesId || "",
        title: p.exam.title,
        type: p.type.replace("_", " ").toLowerCase(),
        subject: formatSubjectLabel(p.exam.subject.code, p.exam.subject.name),
        notes: p.notes || "",
        teacher: p.teacher.name,
        date: inDate(p.createdAt),
        fileName: p.fileName,
        fileUrl: p.filePath ? `${publicOrigin()}/api/files/${p.filePath}` : "",
      })),
    path: child.contestEntries.map((e) => ({
      id: e.id,
      title: e.contest.title,
      type: CONTEST_TYPE_LABEL[e.contest.type] || e.contest.type,
      level: LEVEL_LABEL[e.contest.level] || e.contest.level,
      description: e.contest.description || "",
      rank: e.rank,
      result: e.result || "",
      score: e.score,
    })),
    letter: { lines: letter.lines, paths: letter.paths },
    fees: child.feeInvoices.map(serializeFamilyFeeInvoice),
  };
}

function sittingReportReady(published: Awaited<ReturnType<typeof getPublishedSeries>>) {
  return published.some(
    (series) =>
      series.exams.length > 0 &&
      series.exams.every((exam) => marksVisible({ ...exam, series: { publishedAt: series.publishedAt } }))
  );
}

function serializeReports(
  child: NonNullable<Awaited<ReturnType<typeof getStudentBundle>>>,
  published: Awaited<ReturnType<typeof getPublishedSeries>>,
  config: Awaited<ReturnType<typeof prisma.schoolConfig.findUnique>>
) {
  const school = schoolFromConfig(config);
  const policy = gradePolicyFrom(config);
  const hold = reportCardFeeHoldFromConfig(child.feeInvoices, config);
  if (hold) return [];
  return published.flatMap((series) => {
    if (!series.exams.length) return [];
    const open = series.exams.filter((e) => marksVisible({ ...e, series: { publishedAt: series.publishedAt } }));
    if (open.length !== series.exams.length) return [];
    const exams = open.map((e) => ({
      id: e.id,
      title: e.title,
      maxMarks: e.maxMarks,
      date: inDate(e.date),
      subject: { ...subjectDto(e.subject), id: e.subject.id, name: e.subject.name },
    }));
    const marks = open.flatMap((e) =>
      e.results.map((r) => ({
        examId: e.id,
        studentId: r.studentId,
        marks: r.marks,
        absent: r.absent,
        remarks: r.remarks,
      }))
    );
    return [
      {
        seriesId: series.id,
        seriesName: series.name,
        sessionLabel: series.session.label,
        classLabel: `${child.class.name}-${child.class.section}`,
        school: {
          name: school.name,
          address: school.address,
          city: school.city,
          state: school.state,
          pincode: school.pincode,
          phone: school.phone,
          email: school.email,
          affiliation: school.affiliation,
          logoPath: school.logoPath,
          signPath: school.signPath,
          stampPath: school.stampPath,
          signatory: school.signatory,
          invoiceStyle: school.invoiceStyle,
        },
        exams,
        marks,
        classmates: [...new Set(marks.map((m) => m.studentId))].map((id) => ({
          id,
          name: id === child.id ? child.name : "",
        })),
        policy,
      },
    ];
  });
}

function serializeExamSessions(
  seriesList: Awaited<ReturnType<typeof getClassExamSeries>>,
  reports: { seriesId: string }[],
  hold: boolean,
) {
  const today = ymd(new Date());
  const publishedIds = new Set(reports.map((row) => row.seriesId));
  return seriesList
    .filter((series) => series.exams.length > 0)
    .map((series) => {
      const allPublished = series.exams.every((exam) => marksVisible(exam));
      const last = series.exams[series.exams.length - 1];
      const next = series.exams.find((exam) => ymd(exam.date) >= today) || series.exams[0];
      const completed = Boolean(last && ymd(last.date) < today);
      let status: "published" | "upcoming" | "held" | "unpublished" = "unpublished";
      if (allPublished && publishedIds.has(series.id)) status = "published";
      else if (allPublished && hold) status = "held";
      else if (series.exams.some((exam) => ymd(exam.date) >= today)) status = "upcoming";
      return {
        id: series.id,
        name: series.name,
        sessionLabel: series.session.label,
        status,
        examLabel: completed || allPublished ? "Exam completed" : "Exam scheduled",
        examDate: inDate((completed || allPublished ? last : next).date),
        resultDate: series.publishedAt ? inDate(series.publishedAt) : "—",
      };
    });
}

function serializeUpcoming(rows: Awaited<ReturnType<typeof getUpcomingExams>>) {
  const sittingResult = new Map<string, Date>();
  for (const exam of rows) {
    const id = exam.seriesId || exam.series?.id || "";
    if (exam.series?.publishedAt) sittingResult.set(id, exam.series.publishedAt);
  }
  for (const exam of rows) {
    const id = exam.seriesId || exam.series?.id || "";
    if (sittingResult.has(id) || !exam.resultOn) continue;
    const prev = sittingResult.get(id);
    if (!prev || exam.resultOn > prev) sittingResult.set(id, exam.resultOn);
  }
  return rows.filter((exam) => timetableVisible(exam)).map((exam) => {
    const id = exam.seriesId || exam.series?.id || "";
    const resultAt = sittingResult.get(id);
    return {
      id: exam.id,
      title: exam.title,
      subject: formatSubjectLabel(exam.subject.code, exam.subject.name),
      date: inDate(exam.date),
      time: inTime(exam.date),
      resultDate: resultAt ? inDate(resultAt) : "—",
      teacher: exam.teacher?.user.name || "",
      seriesId: id,
      seriesName: exam.series?.name || "",
    };
  });
}

async function parentStudentPayload(user: AccessUser, requestedChildId?: string | null) {
  if (user.portal === "STUDENT") {
    const me = await getStudentForUser(user.id);
    if (!me) return { kind: "STUDENT" as const, children: [], child: null, upcoming: [], timetable: null, notices: [], reports: [] };
    const child = await getStudentBundle(me.id);
    const [upcoming, timetable, noticeRows, published, config, classSeries] = await Promise.all([
      child
        ? getUpcomingExams(child.classId).then(serializeUpcoming)
        : Promise.resolve([]),
      child ? timetableForClass(child.classId) : Promise.resolve(null),
    noticesForUser(user).then((rows) =>
      rows
          .filter(isBellNotice)
          .slice(0, 3)
          .map(noticeSummary)
    ),
      child ? getPublishedSeries(child.classId) : Promise.resolve([]),
      prisma.schoolConfig.findUnique({ where: { id: "school" } }),
      child ? getClassExamSeries(child.classId) : Promise.resolve([]),
    ]);
    const leave = await leaveBundleFor({ portal: "STUDENT", studentIds: child ? [child.id] : [] });
    const reports = child ? serializeReports(child, published, config) : [];
    const reportCardHold =
      child && sittingReportReady(published) ? reportCardFeeHoldFromConfig(child.feeInvoices, config) : null;
    return {
      kind: "STUDENT" as const,
      children: child ? [{ id: child.id, name: child.name, classLabel: `${child.class.name}-${child.class.section}`, rollNumber: currentRoll(child), admissionNo: child.admissionNo }] : [],
      child: child ? serializeChild(child, { timetable, upcoming, hideResults: Boolean(reportCardHold) }) : null,
      upcoming,
      timetable,
      notices: noticeRows,
      reports,
      examSessions: serializeExamSessions(classSeries, reports, Boolean(reportCardHold)),
      reportCardHold,
      ...leave,
    };
  }

  const parent = await getParentWithChildren(user.id);
  const students = parent?.students ?? [];
  const childId = students.find((s) => s.id === requestedChildId)?.id ?? students[0]?.id ?? null;
  const child = childId ? await getStudentBundle(childId) : null;
  const [upcoming, timetable, noticeRows, published, config, classSeries, examTimetable] = await Promise.all([
    child
      ? getUpcomingExams(child.classId).then(serializeUpcoming)
      : Promise.resolve([]),
    child ? timetableForClass(child.classId) : Promise.resolve(null),
    noticesForUser(user).then((rows) =>
      rows
        .filter(isBellNotice)
        .slice(0, 4)
        .map(noticeSummary)
    ),
    child ? getPublishedSeries(child.classId) : Promise.resolve([]),
    prisma.schoolConfig.findUnique({ where: { id: "school" } }),
    child ? getClassExamSeries(child.classId) : Promise.resolve([]),
    child ? getClassExamPapers(child.classId).then(serializeUpcoming) : Promise.resolve([]),
  ]);
  const leave = await leaveBundleFor({ portal: "PARENT", studentIds: students.map((s) => s.id) });
  const parentPhone = parent?.phone || parent?.user.phone || "";
  const parentAddress = [parent?.address, parent?.city, parent?.state, parent?.pincode].filter(Boolean).join(", ");
  const reports = child ? serializeReports(child, published, config) : [];
  const reportCardHold =
    child && sittingReportReady(published) ? reportCardFeeHoldFromConfig(child.feeInvoices, config) : null;
  return {
    kind: "PARENT" as const,
    parent: parent
      ? {
          name: parent.user.name,
          email: realEmail(parent.user.email),
          phone: parentPhone,
          address: parent.address || "",
          city: parent.city || "",
          state: parent.state || "",
          pincode: parent.pincode || "",
          place: parentAddress,
        }
      : null,
    children: students.map((s) => ({
      id: s.id,
      name: s.name,
      classLabel: `${s.class.name}-${s.class.section}`,
      rollNumber: currentRoll(s),
      admissionNo: s.admissionNo,
      born: s.dateOfBirth ? inDate(s.dateOfBirth) : "",
      email: s.user?.email || "",
      interests: s.interests.map((i) => PATH_LABEL[i.tag] || i.tag),
      fees: s.feeInvoices.map(serializeFamilyFeeInvoice),
    })),
    child: child ? serializeChild(child, { timetable, upcoming, hideResults: Boolean(reportCardHold) }) : null,
    upcoming,
    examTimetable,
    timetable,
    notices: noticeRows,
    reports,
    examSessions: serializeExamSessions(classSeries, reports, Boolean(reportCardHold)),
    reportCardHold,
    ...leave,
  };
}

/** A teacher's class-teacher classes for staff and people rows: ids, labels and the role line. */
function classTeacherFields(links: { classId: string; class: { name: string; section: string } }[]) {
  const classes = sortClassesByLabel(links.map((link) => ({ id: link.classId, ...link.class })));
  const classLabels = classes.map((c) => `${c.name}-${c.section}`);
  return {
    role: classLabels.length ? `Class teacher ${classLabels.join(", ")}` : "Teacher",
    classIds: classes.map((c) => c.id),
    classLabels,
  };
}

async function teacherPayload(user: AccessUser) {
  const [desk, teacher, noticeRows] = await Promise.all([
    getTeacherDesk(user.id),
    getTeacherProfile(user.id),
    noticesForUser(user).then((rows) =>
      rows
        .filter(isBellNotice)
        .slice(0, 3)
        .map(noticeSummary)
    ),
  ]);
  // Classes this teacher is class teacher of (desk.homerooms is already in class order).
  const homeroomRows = desk?.homerooms ?? [];
  const homeroomIds = homeroomRows.map((h) => h.classId);
  const labelOfClass = new Map(homeroomRows.map((h) => [h.classId, h.classLabel]));
  const rosters = await Promise.all(homeroomIds.map((classId) => getClassRoster(classId)));
  const roster = rosters.flat();
  const today = ymd(new Date());
  const { config, periods } = await getScheduleSetup();
  const weekdays = parseWeekdays(config?.weekdays);
  const slots = teacher ? await getTeacherTimetable(teacher.id) : [];
  const hostClasses = teacher ? await teacherClassTestChoices(teacher.id) : [];
  const peopleExamPack = homeroomIds.length ? await getPeopleExamPack() : null;
  const seeFees = can(user, "fees.view");
  // Class teacher add / edit students (Roles → Teacher). Only sent with a class to work on.
  const classStudentAdd = homeroomIds.length > 0 && can(user, "class.students.add");
  const classStudentEdit = homeroomIds.length > 0 && can(user, "class.students.edit");
  const classRollsEdit = homeroomIds.length > 0 && can(user, "class.rolls.edit");
  const classStudents = classStudentAdd || classStudentEdit || classRollsEdit
    ? {
        canAdd: classStudentAdd,
        canEdit: classStudentEdit,
        canRolls: classRollsEdit,
        admissionForm: classStudentAdd
          ? admissionFormFields(
              await configuredAdmissionFormJson(
                (await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { admissionFormJson: true } }))?.admissionFormJson
              )
            )
          : [],
      }
    : undefined;
  return {
    kind: "TEACHER" as const,
    classStudents,
    staffAttendanceSelf: await staffAttendanceSelf(user),
    dayChanges: teacher ? await (await import("./timetable-day")).teacherDayChanges(teacher.id) : [],
    attendanceCovers: teacher ? await attendanceCoverRosters(teacher.id, today) : [],
    schoolDay: await loadSchoolDay(),
    classTeacher: homeroomRows.length > 0,
    homerooms: homeroomRows.map((h, i) => ({ ...h, roster: rosters[i].map((s) => rosterRow(s, today)) })),
    todos: desk?.todos ?? [],
    doneWork: desk?.doneWork ?? [],
    markSheets: desk?.markSheets ?? [],
    callHome: desk?.callHome ?? [],
    weekPapers: desk?.week ?? [],
    needsAttention: desk?.needsAttention ?? [],
    breakout: desk?.breakout ?? 0,
    notices: noticeRows,
    subjects: hostClasses.flatMap((row) => row.subjects),
    classes: await (async () => {
      const taken = await takenRollsByClass(hostClasses.map((row) => row.id));
      return hostClasses.map((row) => ({
        id: row.id,
        label: row.label,
        subjects: row.subjects,
        takenRolls: taken.get(row.id) || [],
      }));
    })(),
    people: roster.map((s) => {
      const totals = seeFees
        ? s.feeInvoices.reduce(
            (acc, inv) => {
              const paidAmt = inv.payments.reduce((n, payment) => n + payment.amount, 0);
              const balance = invoiceBalance({ ...inv, paid: paidAmt });
              acc.billed += inv.amount;
              acc.paid += paidAmt;
              acc.due += balance.dueNow;
              if (balance.display === "OVERDUE") acc.overdue += 1;
              return acc;
            },
            { billed: 0, paid: 0, due: 0, overdue: 0 }
          )
        : null;
      return {
        id: s.id,
        name: s.name,
        classId: s.classId,
        classLabel: labelOfClass.get(s.classId) || "",
        rollNumber: currentRoll(s),
        parent: s.parent?.user.name || "",
        parentPhone: s.parent?.phone || s.parent?.user.phone || "",
        admissionNo: s.admissionNo,
        path: s.interests.map((interest) => PATH_LABEL[interest.tag] || interest.tag),
        parentId: s.parent?.id || "",
        parentEmail: s.parent?.user.email || "",
        parentAddress: (s.parent ? placeLines(s.parent) : []).join(", ") || "",
        parentStreet: s.parent?.address || "",
        parentCity: s.parent?.city || "",
        parentState: s.parent?.state || "",
        parentPincode: s.parent?.pincode || "",
        admissionData: studentAnswersFrom(s),
        gender: s.gender,
        bloodGroup: s.bloodGroup,
        category: s.category,
        born: s.dateOfBirth ? s.dateOfBirth.toLocaleDateString("en-IN") : "",
        dateOfBirth: s.dateOfBirth ? ymd(s.dateOfBirth) : "",
        attendance: s.attendance.map((attendance) => ({ status: attendance.status })),
        ...(totals
          ? {
              feeLabel: totals.due > 0 ? `${formatInr(totals.due)} due` : "Paid up",
              feeTone: totals.due <= 0 ? "paid" : totals.overdue ? "overdue" : "due",
              billed: formatInr(totals.billed),
              paid: formatInr(totals.paid),
              dueNow: formatInr(totals.due),
              dueAmount: totals.due,
              overdueCount: totals.overdue,
              invoiceIds: s.feeInvoices.filter((invoice) => invoice.status !== "PAID").map((invoice) => invoice.id),
              invoices: s.feeInvoices.map(serializePeopleFeeInvoice),
            }
          : {}),
      };
    }),
    examPack: peopleExamPack
      ? {
          school: peopleExamPack.school,
          policy: peopleExamPack.policy,
          planBySession: peopleExamPack.planBySession,
          series: peopleExamPack.series.filter((series) => homeroomIds.includes(series.classId)),
        }
      : undefined,
    exams: (desk?.todos ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      hint: t.hint,
      examId: t.examId,
      kind: t.kind,
    })),
    sittings: (desk?.week ?? []).map((e) => ({
      id: e.id,
      title: e.title,
      hint: `${e.subject}${e.classLabel ? ` · ${e.classLabel}` : ""} · ${e.date}`,
    })),
    ...(await leaveBundleFor({
      portal: "TEACHER",
      userId: user.id,
      staffLeaveScope: can(user, "leave.decide") ? scopeFor(user, "leave.decide") : undefined,
      teacherId: teacher?.id || null,
      classIds: homeroomIds,
    })),
    ...(await teacherRecordExtras(user, weekdays, periods, slots)),
  };
}

/** One student in an attendance register (a homeroom's or a handed-over class's). */
function rosterRow(s: Awaited<ReturnType<typeof getClassRoster>>[number], today: string) {
  const todayRow = s.attendance.find((a) => ymd(a.date) === today);
  return {
    id: s.id,
    name: s.name,
    admissionNo: s.admissionNo,
    rollNumber: currentRoll(s),
    today: todayRow ? todayRow.status.toLowerCase() : "not marked",
    dateOfBirth: s.dateOfBirth ? ymd(s.dateOfBirth) : "",
    parentName: s.parent?.user.name || "",
    phone: s.parent?.phone || s.parent?.user.phone || "",
    days: s.attendance.map((a) => ({ date: ymd(a.date), status: a.status })),
  };
}

/** Classes handed to this teacher for today's attendance, with the register in the same shape as a homeroom's. */
async function attendanceCoverRosters(teacherId: string, today: string) {
  const { attendanceCoversFor } = await import("./class-attendance-cover");
  const covers = await attendanceCoversFor(teacherId, today);
  return Promise.all(
    covers.map(async (cover) => {
      const [students, classTeacher] = await Promise.all([
        getClassRoster(cover.classId),
        cover.absentTeacherId
          ? prisma.teacher.findUnique({ where: { id: cover.absentTeacherId }, select: { user: { select: { name: true } } } })
          : null,
      ]);
      const roster = students.map((s) => rosterRow(s, today));
      return {
        date: cover.date,
        classId: cover.classId,
        classLabel: `${cover.class.name}-${cover.class.section}`,
        forTeacher: classTeacher?.user.name || "",
        markedToday: roster.some((s) => s.today !== "not marked"),
        roster,
      };
    })
  );
}

async function teacherRecordExtras(
  user: AccessUser,
  weekdays: number[],
  periods: { id: string; name: string; startsAt: string; endsAt: string; isBreak: boolean; sortOrder: number }[],
  ownSlots: Awaited<ReturnType<typeof getTeacherTimetable>>
) {
  const extras = await teacherTeamExtras(user, weekdays, periods);
  // A combined lesson (one teacher, several classes at once) is one period for the teacher.
  const slots = groupCombined(ownSlots).map((lesson) => {
    const s = lesson[0];
    return {
      weekday: s.weekday,
      periodId: s.periodId,
      period: s.period.name,
      subject: [...new Set(lesson.map((x) => slotLabel(x)))].join(" / "),
      activity: Boolean(!s.subject && s.activity),
      teacher: s.teacher?.user.name || "",
      room: s.room?.name || "",
      classLabel: lesson.map((x) => (x.class ? `${x.class.name}-${x.class.section}` : "")).filter(Boolean).join(" + "),
      combined: lesson.length > 1,
    };
  });
  if ("timetable" in extras && extras.timetable) {
    return { ...extras, timetable: { ...extras.timetable, slots } };
  }
  return {
    ...extras,
    timetable: {
      weekdays: weekdays.map((d) => ({ n: d, label: WEEKDAY_SHORT[d] || String(d) })),
      periods: periods.map((p) => ({ id: p.id, name: p.name, start: p.startsAt, end: p.endsAt })),
      slots,
    },
  };
}

async function teacherTeamExtras(
  user: AccessUser,
  weekdays: number[],
  periods: { id: string; name: string; startsAt: string; endsAt: string; isBreak: boolean; sortOrder: number }[]
) {
  const reportIds = await reportUserIds(user.id);
  const managers = await listManagerOptions();
  if (!reportIds.length || !can(user, "timetable.view")) return { teamWeek: false, managers };
  const classIds = await teamClassIds(user.id);
  const [{ pulse }, setup, klasses, reports] = await Promise.all([
    getDeskPulse(),
    getScheduleSetup(),
    classIds.length
      ? prisma.class.findMany({
          where: { id: { in: classIds }, archivedAt: null },
          include: {
            slots: {
              include: { period: true, subject: true, teacher: { include: { user: true } }, room: true },
            },
            subjects: true,
          },
          orderBy: [{ name: "asc" }, { section: "asc" }],
        })
      : Promise.resolve([]),
    prisma.user.findMany({
      where: { id: { in: reportIds } },
      include: { teacher: { select: { id: true } }, staffMember: { select: { id: true } }, role: { select: { name: true } } },
      orderBy: { name: "asc" },
    }),
  ]);
  const reportTeacherIds = new Set(reports.map((r) => r.teacher?.id).filter((id): id is string => Boolean(id)));
  const combinedWith = await combinedWithLabels();
  const idleNow = pulse.idleTeachers
    .map((t) => ({
      id: t.id,
      name: t.user.name,
      employeeId: t.employeeId,
      team: reportTeacherIds.has(t.id),
    }))
    .sort((a, b) => Number(b.team) - Number(a.team) || a.name.localeCompare(b.name));
  const holes = pulse.unassigned.filter((h) => classIds.includes(h.classId));
  const teamWeek = classIds.length > 0 && scopeFor(user, "timetable.view") === "REPORTS";
  return {
    teamWeek,
    managers,
    team: {
      emptyPeriods: holes.length,
      idleNow,
      holes: holes.reduce<{ classId: string; classLabel: string; count: number }[]>((rows, hole) => {
        const hit = rows.find((r) => r.classId === hole.classId);
        if (hit) hit.count += 1;
        else rows.push({ classId: hole.classId, classLabel: hole.classLabel, count: 1 });
        return rows;
      }, []),
      people: reports.map((r) => ({
        userId: r.id,
        name: r.name,
        role: r.role.name,
        teacherId: r.teacher?.id || "",
      })),
    },
    ...(teamWeek
      ? {
          timetable: {
            weekdays: weekdays.map((d) => ({ n: d, label: WEEKDAY_SHORT[d] || String(d) })),
            periods: periods.map((p) => ({
              id: p.id,
              name: p.name,
              start: p.startsAt,
              end: p.endsAt,
              isBreak: p.isBreak,
              sortOrder: p.sortOrder,
            })),
            rooms: setup.rooms.map((r) => ({ id: r.id, name: r.name, kind: r.kind })),
            teachers: setup.teachers.map((t) => ({
              id: t.id,
              name: t.user.name,
              qualification: t.qualification || "",
              idle: idleNow.some((i) => i.id === t.id),
              team: reportTeacherIds.has(t.id),
              activities: parseTeacherActivities(t.activities),
              skills: labeledTeacherSkills(
                t.skills.map((s) => ({ subjectName: s.subjectName, classId: s.classId })),
                klasses,
                parseSubjectCatalog(setup.config?.subjectCatalog)
              ),
            })),
            weekCapacity: weekCapacity(weekdays.length, periods.filter((p) => !p.isBreak).length),
            classes: klasses.map((c) => ({
              id: c.id,
              label: `${c.name}-${c.section}`,
              name: c.name,
              section: c.section,
              subjects: (c.subjects || []).map((s) => subjectDto(s)),
              activities: parseActivityPlan(c.activityPlan),
              slots: c.slots.filter((s) => weekdays.includes(s.weekday)).map((s) => ({
                weekday: s.weekday,
                periodId: s.periodId,
                period: s.period.name,
                subjectId: s.subject?.id || "",
                subject: slotLabel(s),
      activity: Boolean(!s.subject && s.activity),
                teacherId: s.teacherId || "",
                teacher: s.teacher?.user.name || "",
                room: s.room?.name || "",
                combinedWith: combinedWith.get(s.id) ?? [],
              })),
            })),
          },
        }
      : {}),
  };
}

async function officePayload(user: AccessUser) {
  // Salary amounts, payroll runs and payments only reach people allowed to see salaries.
  const seeSalary = can(user, "salary.view");
  const sessionPack = await ensureSchoolSessions();
  const { sessions, current } = sessionPack;
  const [{ pulse, invoices, collection }, people, staff, config, platformConfig, roles, { config: sched, periods, rooms, teachers: weekTeachers }, classes, recentExams, holidays, examPack, activeFeeDocuments] =
    await Promise.all([
      getDeskPulse(),
      getPeople(),
      getStaffRoster(),
      prisma.schoolConfig.findUnique({ where: { id: "school" } }),
      prisma.platformConfig.findUnique({ where: { id: "global" } }),
      listRoles(),
      getScheduleSetup(),
      prisma.class.findMany({
        where: { archivedAt: null },
        include: {
          slots: {
            include: { period: true, subject: true, teacher: { include: { user: true } }, room: true },
          },
          subjects: true,
        },
        orderBy: [{ name: "asc" }, { section: "asc" }],
      }),
      prisma.exam.findMany({
        include: { subject: true, class: true },
        orderBy: { date: "desc" },
        take: 40,
      }),
      prisma.schoolHoliday.findMany({ where: { sessionId: { in: sessions.map((s) => s.id) } }, orderBy: { date: "asc" } }),
      getPeopleExamPack(),
      prisma.documentTemplate.findMany({
        where: { schoolId: "school", status: "ACTIVE", type: { in: ["FEE_INVOICE", "PAYMENT_RECEIPT"] } },
        select: { type: true },
      }),
    ]);
  const activeFeeDocumentTypes = new Set(activeFeeDocuments.map((row) => row.type));
  const weekdays = parseWeekdays(sched?.weekdays);
  // Periods left on days the school is closed are not in the grid, so they must not count anywhere.
  for (const klass of classes) klass.slots = klass.slots.filter((slot) => weekdays.includes(slot.weekday));
  const openBills = invoices.filter((i) => i.status !== "PAID");
  const overdue = openBills.filter((i) => daysLate(i.dueDate) > 0);
  const dueNow = openBills.reduce((sum, i) => {
    const paid = i.payments.reduce((s, p) => s + p.amount, 0);
    return sum + Math.max(0, i.amount - paid);
  }, 0);
  const subjectShortfallByClass = new Map<string, { classId: string; classLabel: string; count: number }>();
  for (const klass of classes) {
    const placedBySubject = new Map<string, number>();
    for (const slot of klass.slots) {
      if (!slot.subject?.id) continue;
      placedBySubject.set(slot.subject.id, (placedBySubject.get(slot.subject.id) ?? 0) + 1);
    }
    const count = klass.subjects.reduce((sum, subject) => {
      const need = Math.max(0, subject.weightage || 0);
      return sum + Math.max(0, need - (placedBySubject.get(subject.id) ?? 0));
    }, 0);
    if (count > 0) {
      subjectShortfallByClass.set(klass.id, {
        classId: klass.id,
        classLabel: `${klass.name}-${klass.section}`,
        count,
      });
    }
  }
  const holeMap = new Map<string, { classId: string; classLabel: string; count: number }>();
  for (const hole of pulse.unassigned) {
    const row = holeMap.get(hole.classId) ?? { classId: hole.classId, classLabel: hole.classLabel, count: 0 };
    row.count += 1;
    holeMap.set(hole.classId, row);
  }
  const emptyPeriods = [...holeMap.values()].reduce((sum, row) => sum + row.count, 0);
  const subjectLoadPending = [...subjectShortfallByClass.values()].reduce((sum, row) => sum + row.count, 0);
  const todayKey = ymd(new Date());
  const staffToday = staffDayYmd(new Date());
  const coverUntil = new Date();
  coverUntil.setDate(coverUntil.getDate() + 7);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [substituteAssignments, todayAttendance, attendanceCovers] = await Promise.all([
    prisma.substituteAssignment.findMany({
      where: { date: { gte: todayKey, lte: ymd(coverUntil) } },
      include: {
        substitute: { include: { user: true } },
        leaveRequest: { include: { teacher: { include: { user: true } } } },
      },
      orderBy: { date: "asc" },
    }),
    prisma.attendance.findMany({
      where: { date: today },
      select: { status: true, student: { select: { classId: true } } },
    }),
    // Classes whose attendance the office handed to another teacher today (class teacher out).
    prisma.classAttendanceCover.findMany({
      where: { date: staffToday },
      select: { classId: true, teacher: { select: { id: true, user: { select: { name: true, phone: true } } } } },
    }),
  ]);
  const attendanceCoverByClass = new Map(attendanceCovers.map((c) => [c.classId, c.teacher]));
  const attendanceByClass = new Map<string, { present: number; absent: number; marked: number }>();
  for (const row of todayAttendance) {
    const current = attendanceByClass.get(row.student.classId) ?? { present: 0, absent: 0, marked: 0 };
    current.marked += 1;
    if (row.status === "PRESENT" || row.status === "LATE") current.present += 1;
    else current.absent += 1;
    attendanceByClass.set(row.student.classId, current);
  }
  const combinedWith = await combinedWithLabels();
  const coverBySlot = new Map<string, typeof substituteAssignments>();
  for (const assignment of substituteAssignments) {
    const rows = coverBySlot.get(assignment.slotId) ?? [];
    rows.push(assignment);
    coverBySlot.set(assignment.slotId, rows);
  }
  const timetableScope = can(user, "timetable.view")
    ? scopeFor(user, "timetable.view")
    : can(user, "timetable.edit")
      ? scopeFor(user, "timetable.edit")
      : null;
  const teamWeek = timetableScope === "REPORTS";
  const scopedClassIds = teamWeek ? await teamClassIds(user.id) : [];
  const weekClasses = timetableScope === "SCHOOL" ? classes : classes.filter((c) => scopedClassIds.includes(c.id));
  const reportIds = await reportUserIds(user.id);
  const reportTeacherIds = new Set(
    (
      await prisma.user.findMany({
        where: { id: { in: reportIds } },
        select: { teacher: { select: { id: true } } },
      })
    )
      .map((r) => r.teacher?.id)
      .filter((id): id is string => Boolean(id))
  );
  const visibleRoomIds = new Set(weekClasses.flatMap((klass) => klass.slots.map((slot) => slot.roomId).filter(Boolean)));
  const visibleWeekTeachers =
    timetableScope === "SCHOOL" ? weekTeachers : weekTeachers.filter((teacher) => reportTeacherIds.has(teacher.id));
  const idleIds = new Set(pulse.idleTeachers.map((t) => t.id));
  const admissionLeads = can(user, "admissions.view") || can(user, "admissions.manage") || can(user, "school.edit")
      ? await prisma.admissionLead.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { events: { orderBy: { createdAt: "desc" } } },
      })
    : [];
  // One student row for the Students list (also used for Past students).
  function personRow(s: (typeof people.students)[number]) {
      const totals = s.feeInvoices.reduce(
        (acc, inv) => {
          const paidAmt = inv.payments.reduce((n, p) => n + p.amount, 0);
          const m = invoiceBalance({ ...inv, paid: paidAmt });
          acc.billed += inv.amount;
          acc.paid += paidAmt;
          acc.due += m.dueNow;
          if (m.display === "OVERDUE") acc.overdue += 1;
          return acc;
        },
        { billed: 0, paid: 0, due: 0, overdue: 0 }
      );
      return {
        id: s.id,
        name: s.name,
        classId: s.classId,
        classLabel: `${s.class.name}-${s.class.section}`,
        rollNumber: currentRoll(s),
        parent: s.parent?.user.name || "",
        parentPhone: s.parent?.phone || "",
        admissionNo: s.admissionNo,
        path: s.interests.map((i) => PATH_LABEL[i.tag] || i.tag),
        feeLabel: totals.due > 0 ? `${formatInr(totals.due)} due` : "Paid up",
        feeTone: totals.due <= 0 ? "paid" : totals.overdue ? "overdue" : "due",
        parentId: s.parent?.id || "",
        parentEmail: s.parent?.user.email || "",
        parentAddress: (s.parent ? placeLines(s.parent) : []).join(", ") || "",
        born: s.dateOfBirth ? s.dateOfBirth.toLocaleDateString("en-IN") : "",
        dateOfBirth: s.dateOfBirth ? ymd(s.dateOfBirth) : "",
        parentStreet: s.parent?.address || "",
        parentCity: s.parent?.city || "",
        parentState: s.parent?.state || "",
        parentPincode: s.parent?.pincode || "",
        admissionData: studentAnswersFrom(s),
        gender: s.gender,
        bloodGroup: s.bloodGroup,
        category: s.category,
        billed: formatInr(totals.billed),
        paid: formatInr(totals.paid),
        dueNow: formatInr(totals.due),
        dueAmount: totals.due,
        overdueCount: totals.overdue,
        attendance: s.attendance.map((a) => ({ status: a.status })),
        invoiceIds: s.feeInvoices.filter((inv) => inv.status !== "PAID").map((inv) => inv.id),
        feeAddOns: s.feeAddOns.map((addOn) => ({
          id: addOn.id,
          label: addOn.label,
          kind: addOn.kind,
          amount: addOn.amount,
          cadence: addOn.cadence,
          startsPeriod: addOn.startsPeriod,
          endsPeriod: addOn.endsPeriod,
          active: addOn.active,
        })),
        invoices: s.feeInvoices.map(serializePeopleFeeInvoice),
      };
  }

  return {
    kind: "OFFICE" as const,
    dayGaps: can(user, "timetable.edit") ? await (await import("./class-attendance-cover")).dayGaps(user).catch(() => null) : null,
    staffAttendanceSelf: await staffAttendanceSelf(user),
    staffAttendanceSetup: await loadStaffAttendanceSetup(),
    myTeaching: await myTeachingToday(user),
    onboarding: can(user, "onboarding.manage") && user.orgId ? await onboardingBundle(user) : null,
    desk: {
      label: pulse.label,
      emptyPeriods,
      subjectLoadPending,
      idleStaff: pulse.idleTeachers.length,
      teacherAbsent: pulse.emptyClasses.length,
      unmarked: pulse.unmarked,
      overdueCount: overdue.length,
      dueNow: formatInr(dueNow),
      pendingBills: openBills.length,
      school: config?.name || "School",
      holes: [...holeMap.values()].sort((a, b) => b.count - a.count),
      subjectShortfalls: [...subjectShortfallByClass.values()].sort((a, b) => b.count - a.count),
      // Classes with students but no fee structure for this month or next: no bills would be made for them.
      feeGaps: can(user, "fees.view") ? await classFeeGaps(people.classes) : [],
      idleNow: pulse.idleTeachers.map((t) => ({ id: t.id, name: t.user.name, employeeId: t.employeeId })),
      didNotCome: [
        ...pulse.emptyClasses.map((s) => ({
          id: s.id,
          label: `${s.class.name}-${s.class.section}${s.subject ? ` · ${s.subject.name}` : ""} · ${s.teacher?.user.name ?? "Teacher"}`,
        })),
        ...pulse.emptyLabs.map((s) => ({
          id: s.id,
          label: `${s.room?.name ?? "Lab"} · ${s.teacher?.user.name ?? "Teacher"}`,
        })),
      ],
      todayAmount: formatInr(collection.todayAmount),
      weekAmount: formatInr(collection.weekAmount),
      series: collection.series.map((d) => ({ label: d.label, amount: d.amount, isToday: d.isToday })),
      classAttendance: people.classes.map((klass) => {
        const total = klass._count.students;
        const marked = attendanceByClass.get(klass.id) ?? { present: 0, absent: 0, marked: 0 };
        // Every class teacher of this class (one teacher can also be class teacher of several classes).
        const classTeachers = people.teachers
          .filter((teacher) => teacher.classes.some((link) => link.classId === klass.id))
          .map((teacher) => {
            const day = staff.days.find((row) => row.teacherId === teacher.id && staffDayYmd(row.date) === staffToday);
            return {
              id: teacher.id,
              name: teacher.user.name,
              phone: teacher.user.phone || "",
              status: day?.status || "",
              managerName: teacher.user.manager?.name || "",
              managerPhone: teacher.user.manager?.phone || "",
            };
          });
        // Today's attendance handed to another teacher (class teacher out).
        const cover = attendanceCoverByClass.get(klass.id);
        return {
          classId: klass.id,
          label: `${klass.name}-${klass.section}`,
          total,
          present: marked.present,
          absent: marked.absent,
          unmarked: Math.max(0, total - marked.marked),
          percent: total ? Math.round((marked.present / total) * 100) : 0,
          classTeachers,
          coverTeacherId: cover?.id || "",
          coverName: cover?.user.name || "",
          coverPhone: cover?.user.phone || "",
        };
      }),
    },
    classes: await (async () => {
      const taken = await takenRollsByClass(people.classes.map((c) => c.id));
      return people.classes.map((c) => ({
        id: c.id,
        label: `${c.name}-${c.section}`,
        name: c.name,
        section: c.section,
        students: c._count.students,
        subjects: (c.subjects || []).map((s) => ({ ...subjectDto(s), teacherId: s.teacherId || "" })),
        takenRolls: taken.get(c.id) || [],
      }));
    })(),
    feeTemplates: (
      await prisma.feeTemplate.findMany({
        include: { lines: { orderBy: { sortOrder: "asc" } }, class: true },
      })
    ).map((t) => ({
      id: t.id,
      classId: t.classId,
      sessionId: t.sessionId || "",
      name: t.name,
      startsPeriod: t.startsPeriod,
      endsPeriod: t.endsPeriod,
      dueDay: t.dueDay,
      lateKind: t.lateKind,
      lateGraceDays: t.lateGraceDays,
      lateAmount: t.lateAmount,
      lateIntervalCount: t.lateIntervalCount,
      lateIntervalUnit: t.lateIntervalUnit,
      lines: t.lines.map((l) => ({ label: l.label, kind: l.kind, amount: l.amount, scope: l.scope || "ALL" })),
    })),
    feeCatalog: parseFeeCatalogState(config?.feeCatalogJson),
    admissionFeeLines: await (async () => {
      try {
        const rows = await prisma.admissionFeeLine.findMany({
          where: { active: true },
          orderBy: [{ classId: "asc" }, { sortOrder: "asc" }],
        });
        return rows.map((line) => ({
          id: line.id,
          classId: line.classId || "",
          label: line.label,
          amount: line.amount,
          sortOrder: line.sortOrder,
        }));
      } catch {
        return [];
      }
    })(),
    people: people.students.map((s) => personRow(s)),
    pastPeople: people.pastStudents.map((s) => ({
      ...personRow(s),
      classLabel: s.lastClassLabel || "Past student",
      rollNumber: null,
      leftOn: s.leftOn || "",
      leftReason: s.leftReason || "",
      former: true,
    })),
    joiningPeople: people.joiningStudents.map((s) => ({
      ...personRow(s),
      classId: s.joinsClassId || s.classId,
      classLabel: s.joinLabel || "Joining next year",
      rollNumber: null,
      joinsSessionId: s.joinsSessionId || "",
    })),
    peopleTeachers: people.teachers.map((t) => ({
      id: t.id,
      userId: t.userId,
      name: t.user.name,
      email: realEmail(t.user.email),
      phone: t.user.phone || "",
      employeeId: t.employeeId,
      ...classTeacherFields(t.classes),
      qualification: t.qualification || "",
      managerId: t.user.managerId || "",
      managerName: t.user.manager?.name || "",
    })),
    peopleParents: people.parents.map((p) => ({
      id: p.id,
      name: p.user.name,
      email: realEmail(p.user.email),
      phone: p.phone || "",
      address: placeLines(p).join(", "),
      street: p.address || "",
      city: p.city || "",
      state: p.state || "",
      pincode: p.pincode || "",
      children: p.students.map((s) => ({
        id: s.id,
        name: s.name,
        classId: s.classId,
        classLabel: `${s.class.name}-${s.class.section}`,
        rollNumber: currentRoll(s),
        admissionNo: s.admissionNo,
      })),
      childCount: p.students.length,
    })),
    staff: [
      ...staff.teachers.map((t) => {
        const today = mapPersonStaffDays(staff.days, "teacher", t.id).find((d) => d.date === staffToday);
        return {
          id: t.id,
          userId: t.userId,
          kind: "teacher" as const,
          name: t.user.name,
          email: realEmail(t.user.email),
          employeeId: t.employeeId,
          roleId: t.user.roleId,
          ...classTeacherFields(t.classes),
          phone: t.user.phone || "",
          qualification: t.qualification || "",
          address: t.address || "",
          city: t.city || "",
          state: t.state || "",
          pincode: t.pincode || "",
          joinedOn: t.joinedOn || "",
          today: today ? today.status : "",
          days: mapPersonStaffDays(staff.days, "teacher", t.id),
          leaveDays: staffLeaveDays(staff.leave, "teacher", t.id),
          shifts: staff.shiftSpans.get(personKey("teacher", t.id)) ?? [],
          salary: seeSalary ? salaryForMonth(t.salaryRevisions, monthOf(), t.monthlySalary) : undefined,
          salaryHistory: seeSalary ? salaryHistoryOf(t) : undefined,
          department: staffDepartment("teacher"),
          managerId: t.user.managerId || "",
          managerName: t.user.manager?.name || "",
          onboardingValues: staffAnswersFrom(t),
        };
      }),
      ...staff.staff.map((s) => {
        const today = mapPersonStaffDays(staff.days, "staff", s.id).find((d) => d.date === staffToday);
        return {
          id: s.id,
          userId: s.userId || "",
          kind: "staff" as const,
          name: s.name,
          email: s.user?.email || "",
          teaches: staff.teachingStaffIds.has(s.id),
          teachClassIds: staff.teachingClassesByStaff.get(s.id) || [],
          employeeId: s.employeeId,
          roleId: s.roleId || "",
          role: s.role?.name || s.title || "Staff",
          phone: s.phone || "",
          address: s.address || "",
          city: s.city || "",
          state: s.state || "",
          pincode: s.pincode || "",
          joinedOn: s.joinedOn || "",
          today: today ? today.status : "",
          days: mapPersonStaffDays(staff.days, "staff", s.id),
          leaveDays: staffLeaveDays(staff.leave, "staff", s.id),
          shifts: staff.shiftSpans.get(personKey("staff", s.id)) ?? [],
          salary: seeSalary ? salaryForMonth(s.salaryRevisions, monthOf(), s.monthlySalary) : undefined,
          salaryHistory: seeSalary ? salaryHistoryOf(s) : undefined,
          department: staffDepartment("staff", s.role?.portal),
          managerId: s.user?.managerId || "",
          managerName: s.user?.manager?.name || "",
          onboardingValues: staffAnswersFrom(s),
        };
      }),
    ],
    staffShifts: staff.shifts,
    payrollRules: parsePayrollRules(config?.payrollJson),
    staffPayroll: (seeSalary ? staff.payrollRuns : []).map((row) => ({
      personKey: row.personKey,
      month: row.month,
      status: row.status,
      salary: row.salary,
      workingDays: row.workingDays,
      payableDays: row.payableDays,
      attendanceAdj: row.attendanceAdj,
      otherAdj: row.otherAdj,
      finalAmount: row.finalAmount,
    })),
    staffSalaryPayments: (seeSalary ? staff.salaryPayments : []).map((row) => ({
      id: row.id,
      personKey: row.personKey,
      month: row.month,
      amount: row.amount,
      paidOn: row.paidOn,
      mode: row.mode,
      reference: row.reference,
      note: row.note,
      voided: Boolean(row.voidedAt),
      voidReason: row.voidReason,
      proofPath: row.proofPath || "",
    })),
    staffAudits: staff.audits.map((row) => ({
      personKey: row.personKey,
      date: row.date,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      reason: row.reason,
      at: row.createdAt.toISOString(),
    })),
    staffRoles: roles
      .filter((r) => r.portal !== "STUDENT")
      .map((r) => ({ id: r.id, name: r.name, portal: r.portal, slug: r.slug, isSystem: r.isSystem })),
    school: {
      name: config?.name || "School",
      phone: config?.phone || "",
      email: config?.email || "",
      address: config?.address || "",
      city: config?.city || "",
      state: config?.state || "",
      pincode: config?.pincode || "",
      affiliation: config?.affiliation || "",
      gstin: config?.gstin || "",
      pan: config?.pan || "",
      upiId: config?.upiId || "",
      bankName: config?.bankName || "",
      bankAccountName: config?.bankAccountName || "",
      bankAccountNumber: config?.bankAccountNumber || "",
      bankIfsc: config?.bankIfsc || "",
      signatory: config?.signatory || "",
      invoiceStyle: config?.invoiceStyle || "classic",
      logoPath: config?.logoPath || "",
      signPath: config?.signPath || "",
      stampPath: config?.stampPath || "",
      sessionStart: current.startsOn,
      sessionEnd: current.endsOn,
      sessionId: current.id,
      sessionLabel: current.label,
      admissionCharge: config?.admissionCharge || 0,
      admissionForm: admissionFormFields(effectiveFormJson(config?.admissionFormJson, platformConfig?.admissionFormJson)),
      websiteForm: applySchoolClassOptions(
        websiteFormFields(effectiveFormJson(config?.websiteFormJson, platformConfig?.websiteFormJson)),
        classLabelsFrom(people.classes)
      ),
      staffOnboardingForm: staffOnboardingFormFields(effectiveFormJson(config?.staffOnboardingFormJson, platformConfig?.staffOnboardingFormJson)),
      // Anekio defaults: the editor offers their fields (e.g. common documents) as quick adds.
      platformForms: {
        admission: admissionFormFields(platformConfig?.admissionFormJson),
        website: applySchoolClassOptions(websiteFormFields(platformConfig?.websiteFormJson), classLabelsFrom(people.classes)),
        staff: staffOnboardingFormFields(platformConfig?.staffOnboardingFormJson),
      },
      whatsappCommunityUrl: config?.whatsappCommunityUrl || "",
      website: {
        enabled: config?.websiteEnabled || false,
        slug: config?.websiteSlug || "",
        theme: config?.websiteTheme || "blue",
        heroTitle: config?.websiteHeroTitle || "",
        heroSubtitle: config?.websiteHeroSubtitle || "",
        about: config?.websiteAbout || "",
        highlights: parseJsonList(config?.websiteHighlights, ["CBSE aligned learning", "Safe campus", "Smart parent updates", "Admissions open"]),
        facilities: parseJsonList(config?.websiteFacilities, ["Digital classrooms", "Library", "Computer lab", "Sports", "Transport"]),
        gallery: parseJsonList(config?.websiteGallery, []),
        admissionOpen: config?.websiteAdmissionOpen ?? true,
        admissionNote: config?.websiteAdmissionNote || "Admissions are open. Submit an enquiry and our office will contact you.",
      },
      admissionLeads: admissionLeads.map((lead) => ({
        id: lead.id,
        studentName: lead.studentName,
        guardianName: lead.guardianName,
        phone: lead.phone,
        email: lead.email,
        classWanted: lead.classWanted,
        billingStartPeriod: lead.billingStartPeriod || "",
        message: lead.message,
        customFields: admissionCustomValues(lead.customFieldsJson),
        source: lead.source,
        status: lead.status,
        followUpAt: lead.followUpAt,
        notes: lead.notes,
        createdAt: lead.createdAt.toLocaleDateString("en-IN"),
        updatedAt: (lead.events[0]?.createdAt || lead.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }),
        events: lead.events.map((event) => ({
          id: event.id,
          kind: event.kind,
          title: event.title,
          body: event.body,
          actorName: event.actorName,
          createdAt: event.createdAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }),
        })),
      })),
      subjectCatalog: await subjectCatalogForSchool(config),
      activityCatalog: parseActivityCatalog(config?.activityCatalog),
      schoolDay: parseSchoolDay(config?.schoolDayJson),
      sessions: sessions.map((s) => ({
        id: s.id,
        label: s.label,
        startsOn: s.startsOn,
        endsOn: s.endsOn,
        current: s.current,
      })),
      holidays: holidays.map((h) => ({ id: h.id, sessionId: h.sessionId || "", date: h.date, name: h.name })),
      policy: gradePolicyFrom(config),
      plan: parseExamPlan(current.examPlanJson),
      pay: payFormFromSecrets(paySecretsFromRow(config)),
      whatsappBeta: await orgHasFeature("whatsapp"),
      documentsReady: {
        feeInvoice: activeFeeDocumentTypes.has("FEE_INVOICE"),
        paymentReceipt: activeFeeDocumentTypes.has("PAYMENT_RECEIPT"),
      },
    },
    fees: people.students
      .flatMap((s) =>
        s.feeInvoices.map((inv) => {
          const paid = inv.payments.reduce((n, p) => n + p.amount, 0);
          const remaining = Math.max(0, inv.amount - paid);
          const late = inv.status !== "PAID" && daysLate(inv.dueDate) > 0;
          return {
            id: inv.id,
            title: inv.title,
            student: s.name,
            studentId: s.id,
            classId: s.classId,
            classLabel: `${s.class.name}-${s.class.section}`,
            amount: formatInr(inv.amount),
            paid: formatInr(paid),
            remaining,
            status: remaining <= 0 ? "paid" : late ? "overdue" : inv.status.toLowerCase(),
          };
        })
      )
      .slice(0, 80),
    exams: people.classes.map((c) => ({
      id: c.id,
      label: `${c.name}-${c.section}`,
      students: c._count.students,
    })),
    examPack: {
      school: examPack.school,
      policy: examPack.policy,
      planBySession: Object.fromEntries(
        sessions.map((s) => [s.id, examPack.planBySession[s.id] ?? effectiveExamPlan(s.examPlanJson, [])])
      ),
      series: examPack.series,
    },
    examList: recentExams.map((e) => ({
      id: e.id,
      title: e.title,
      classId: e.classId,
      label: `${formatSubjectLabel(e.subject.code, e.subject.name)} · ${e.class.name}-${e.class.section}`,
    })),
    examStudents: people.students.map((s) => ({ id: s.id, name: s.name, admissionNo: s.admissionNo, rollNumber: currentRoll(s), classId: s.classId })),
    examPapers: people.classes.flatMap((c) =>
      (c.subjects || []).map((sub) => ({
        id: sub.id,
        name: sub.name,
        code: sub.code,
        label: formatSubjectLabel(sub.code, sub.name),
        classId: c.id,
      }))
    ),
    roles: can(user, "roles.manage") ? roles.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      portal: r.portal,
      description: r.description,
      isSystem: r.isSystem,
      users: r._count.users,
      grants: r.grants.map((g) => g.permission),
      grantScopes: Object.fromEntries(
        r.grants.map((g) => [g.permission, g.scope ?? scopePolicyFor(g.permission).defaultScope])
      ),
    })) : [],
    officeUsers: can(user, "roles.manage") ? await prisma.user.findMany({
      where: { role: { portal: "OFFICE" } },
      select: {
        id: true,
        name: true,
        email: true,
        roleId: true,
        managerId: true,
        manager: { select: { name: true } },
      },
      orderBy: { name: "asc" },
    }).then((rows) =>
      rows.map((u) => ({
        id: u.id,
        name: u.name,
        email: realEmail(u.email),
        roleId: u.roleId,
        managerId: u.managerId || "",
        managerName: u.manager?.name || "",
      }))
    ) : [],
    teamWeek,
    managers: await listManagerOptions(),
    permissionCatalog: can(user, "roles.manage") ? PERMISSIONS.map((p) => ({
      key: p.key,
      group: p.group,
      label: p.label,
      hint: p.hint,
      see: "see" in p && Boolean(p.see),
      portals: [...p.portals],
      scopes: [...scopePolicyFor(p.key).scopes],
      defaultScope: scopePolicyFor(p.key).defaultScope,
      scopePolicies: Object.fromEntries(
        p.portals.map((portal) => [portal, scopePolicyFor(p.key, portal)])
      ),
    })) : [],
    teachers: people.teachers.map((t) => ({ id: t.id, name: t.user.name })),
    timetable: {
      weekdays: timetableScope ? weekdays.map((d) => ({ n: d, label: WEEKDAY_SHORT[d] || String(d) })) : [],
      periods: timetableScope ? periods.map((p) => ({
        id: p.id,
        name: p.name,
        start: p.startsAt,
        end: p.endsAt,
        isBreak: p.isBreak,
        sortOrder: p.sortOrder,
      })) : [],
      rooms: timetableScope ? rooms.filter((room) => timetableScope === "SCHOOL" || visibleRoomIds.has(room.id)).map((r) => ({ id: r.id, name: r.name, kind: r.kind })) : [],
      teachers: visibleWeekTeachers.map((t) => ({
        id: t.id,
        name: t.user.name,
        qualification: t.qualification || "",
        idle: idleIds.has(t.id),
        team: reportTeacherIds.has(t.id),
        activities: parseTeacherActivities(t.activities),
        skills: labeledTeacherSkills(
          t.skills.map((s) => ({ subjectName: s.subjectName, classId: s.classId })),
          weekClasses,
          parseSubjectCatalog(config?.subjectCatalog)
        ),
      })),
      weekCapacity: timetableScope ? weekCapacity(weekdays.length, periods.filter((p) => !p.isBreak).length) : 0,
      classes: weekClasses.map((c) => ({
        id: c.id,
        label: `${c.name}-${c.section}`,
        name: c.name,
        section: c.section,
        subjects: (c.subjects || []).map((s) => subjectDto(s)),
        activities: parseActivityPlan(c.activityPlan),
        slots: c.slots.map((s) => ({
          id: s.id,
          weekday: s.weekday,
          periodId: s.periodId,
          period: s.period.name,
          subjectId: s.subject?.id || "",
          subject: slotLabel(s),
      activity: Boolean(!s.subject && s.activity),
          teacherId: s.teacherId || "",
          teacher: s.teacher?.user.name || "",
          room: s.room?.name || "",
          combinedWith: combinedWith.get(s.id) ?? [],
          covers: (coverBySlot.get(s.id) ?? []).map((assignment) => ({
            date: assignment.date,
            status: assignment.status,
            substituteId: assignment.substituteId || "",
            substitute: assignment.substitute?.user.name || "",
            absentTeacher: assignment.leaveRequest?.teacher?.user.name || s.teacher?.user.name || "Teacher",
          })),
        })),
      })),
    },
    documentStudio: can(user, "documents.view") || can(user, "documents.issue") || can(user, "school.edit") ? await documentStudioBundle(user) : null,
    ...(await leaveBundleFor({
      portal: "OFFICE",
      userId: user.id,
      staffLeaveScope: can(user, "leave.decide") ? scopeFor(user, "leave.decide") : undefined,
      staffId:
        (await prisma.staffMember.findUnique({ where: { userId: user.id }, select: { id: true } }))?.id ||
        (await ensureStaffRecord(user).catch(() => null)) ||
        null,
    })),
  };
}

export async function recordPayload(user: AccessUser, childId?: string | null) {
  const subscriptionLock = await subscriptionLockForUser(user.id);
  if (subscriptionLock) {
    // Only the school's admins can pay; everyone else is told to ask them. Admins still see their plan and invoices.
    const canRenew = user.portal === "OFFICE" && (can(user, "subscription.manage") || can(user, "school.edit"));
    return {
      kind: user.portal,
      subscriptionLock: { ...subscriptionLock, canRenew },
      ...(canRenew ? { subscription: await subscriptionOverviewForUser(user.id) } : {}),
    };
  }
  if (user.portal === "PARENT" || user.portal === "STUDENT") {
    return parentStudentPayload(user, childId);
  }
  if (user.portal === "TEACHER") return teacherPayload(user);
  const office = await officePayload(user);
  if (!can(user, "subscription.manage") && !can(user, "school.edit")) return office;
  return { ...office, subscription: await subscriptionOverviewForUser(user.id) };
}
