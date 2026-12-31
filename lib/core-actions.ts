import bcrypt from "bcryptjs";
import { assertSeatsFor } from "./seats";
import { ensurePreparedYear, markJoiningNextYear } from "./promotion";
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { AttendanceStatus, PaymentMethod, PathTag, Portal, PayrollStatus, Prisma, RoomKind, StaffKind } from "@prisma/client";
import { sendAisensyWhatsApp } from "./aisensy";
import { classLabel as waClassLabel, notifyAbsentOnWhatsApp, notifyReceiptOnWhatsApp, schoolWhatsApp, sendSchoolFeeDue } from "./school-whatsapp";
import { getPayShareChannels, type PayShareChannelId } from "./comms";
import { cancelReceipt, createReceiptTx, recordReceipt } from "./fee-ledger";
import { issueDueFeesCore } from "./fee-run";
import { feePeriod, feePeriodBefore, invoiceBalance, OPENING_LINE_LABEL, openingInvoiceTitle, parseFeeCatalogState, payRangeLabel, pickAdmissionFeeLines, serializeFeeCatalogState } from "./fees";
import { buildStudentMonthPayPath } from "./pay";
import { admissionNumberContext, cleanAdmissionFormat, planNextAdmissionNo, nextAdmissionNo, withAdmissionNoRetry } from "./admission-number";
import { sendResendEmail } from "./resend";
import { publicOrigin } from "./utils";
import {
  can,
  LOCKED_KEYS,
  PERMISSION_KEYS,
  permissionsForPortal,
  scopeFor,
  scopePolicyFor,
  validScopeFor,
  type AccessScope,
  type AccessUser,
} from "./permissions";
import { normalizeMobile, requireMobile } from "./phone";
import { prisma } from "./prisma";
import { roleIdBySlug, slugFromName } from "./roles";
import { closedReason, paperDates, parseHolidayText, snapToSchoolDay, type PaperCadence } from "./calendar";
import {
  classifyFromIn,
  minutesLate as lateMinutes,
  normalizeHHmm,
  parsePayrollRules,
  parseShiftMarks,
  settleShiftDay,
  personKey,
  shiftMinutes,
  shiftOn,
  shiftsOn,
  tapShift,
  type PayrollRules,
  type ShiftMark,
} from "./payroll";
import { loadShiftSpans, rulesOn, savedShiftMarks, shiftDayData } from "./staff-shifts";
import { hasLiveSalaryPayments } from "./salary-payments";
import { loadSchoolCalendar } from "./leave";
import { cleanActivity } from "./timetable-activity";
import { collapseStaffDaysByDate, earliestStaffInAt, parseOutLog, staffAttendanceInMark, staffDayInstant, staffDayWindow, staffDayYmd } from "./staff-day";
import { addDays, examPlanWeight, effectiveExamPlan, DEFAULT_EXAM_PLAN, parseExamPlan, ymd } from "./exams";
import { teacherCanEditMarks, teacherMayEnterMarks, teacherMarksBlock } from "./exam-workflow";
import { teacherIdsBySubjectName, teacherMayHostClassTest } from "./exam-evaluators";
import { validateExamMark } from "./exam-marks";
import { notifySchedulePublished, notifySeriesAssigned } from "./exam-events";
import { storedNoticeKind, normalizeWhatsAppGroupUrl } from "./notices";
import { notifyNoticePublished, notifyNoticeRecipients } from "./push";
import { PAY_GATEWAYS, type PayGateway } from "./pay-config";
import { formatQualification, parseWeekdays, weekCapacity } from "./schedule";
import {
  catalogEntryFromName,
  catalogHasSubject,
  formatClassList,
  formatSubjectLabel,
  gradeNameOf,
  matchCatalogEntry,
  matchClassSubject,
  parseSubjectCatalog,
  serializeSubjectCatalog,
  reconcileTeacherSkillNames,
  skillMatchesSubject,
  validateSubjectCode,
} from "./subject-code";
import { validateSchoolWebsiteSlug } from "./host-routing";
import { ensureVercelSchoolWebsiteDomain } from "./vercel-domains";
import { currentTenantOrg, runWithoutTenant } from "./tenant-context";
import { assignStudentRollNumber, setClassRollNumbers } from "./student-rolls";
import {
  createSchoolSession,
  deleteSchoolSession,
  ensureSchoolSessions,
  setCurrentSchoolSession,
  syncCurrentSessionDates,
} from "./school-session";
import { placeFields, parseMonthlySalary, requireJoinedOn, STAFF_FIRST_PASSWORD, todayJoinedOn } from "./staff-profile";
import { assertManagerChoice, defaultManagerIdForRole, managerIdForNewUser, teamClassIds } from "./reports";
import { admissionCustomValues, admissionFormFields, admissionFormJson, admissionLeadInput, applySchoolClassOptions, effectiveAdmissionFormJson, isPersonName, parentAdmissionContact, staffOnboardingFormFields, staffOnboardingFormJson, studentAdmissionCustomValues, websiteFormFields, websiteFormJson } from "./admission-form";
import { configuredAdmissionFormJson, configuredFormJson, liveSchoolClassLabels } from "./admission-form-config";
import { markOnboardingConfigured } from "./onboarding";
import {
  assertStudentAccess,
  checkedClassTeacherPicks,
  classTeacherOnly,
  CLASS_ROLLS_EDIT,
  CLASS_STUDENTS_ADD,
  CLASS_STUDENTS_EDIT,
  ownClassIdsFor,
  setClassTeacherClasses,
} from "./class-teacher-access";
import { saveStaffAnswers, saveStudentAnswers, studentFieldTypes } from "./custom-fields";
import { monthOf, recordSalary } from "./salary-history";
import { lessonGroupFor, tidyCombined } from "./timetable-combined";

function need(user: AccessUser, ...keys: string[]) {
  if (!keys.some((k) => can(user, k))) throw new Error("No access.");
}

const STAFF_ATTENDANCE_QR_TTL_MS = 2 * 60 * 1000;
const staffAttendanceQrTokens = new Map<
  string,
  {
    orgId: string | null;
    kind: "teacher" | "staff";
    id: string;
    name: string;
    employeeId: string;
    expiresAt: number;
    usedAt?: number;
  }
>();

function staffAttendanceQrPayload(token: string) {
  return `anekio:staff-attendance:${token}`;
}

function staffAttendanceTokenFromCode(code: string) {
  const raw = code.trim();
  const direct = raw.match(/^anekio:staff-attendance:([A-Za-z0-9_-]+)$/i);
  if (direct) return direct[1];
  const path = raw.match(/\/staff-attendance\/scan\/([A-Za-z0-9_-]+)/i);
  return path ? path[1] : raw;
}

function currentSchoolTime() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const hour = parts.find((part) => part.type === "hour")?.value || "";
  const minute = parts.find((part) => part.type === "minute")?.value || "";
  return hour && minute ? `${hour}:${minute}` : "";
}

async function resolveStaffAttendanceSelf(user: AccessUser) {
  // Same person as the record's staffAttendanceSelf: an office employee who also teaches (teachingOnly)
  // keeps ONE attendance record, their StaffMember row, so QR / location marks land where the board reads.
  const teacherRow = await prisma.teacher.findUnique({
    where: { userId: user.id },
    select: { id: true, orgId: true, employeeId: true, teachingOnly: true, user: { select: { name: true } } },
  });
  const teacher = teacherRow && !teacherRow.teachingOnly ? teacherRow : null;
  if (teacher) {
    return {
      kind: "teacher" as const,
      id: teacher.id,
      orgId: teacher.orgId || null,
      name: teacher.user.name,
      employeeId: teacher.employeeId,
    };
  }
  const staff = await prisma.staffMember.findUnique({
    where: { userId: user.id },
    select: { id: true, orgId: true, name: true, employeeId: true },
  });
  if (!staff) return null;
  return {
    kind: "staff" as const,
    id: staff.id,
    orgId: staff.orgId || null,
    name: staff.name,
    employeeId: staff.employeeId,
  };
}

function needSchoolScope(user: AccessUser, key: string) {
  need(user, key);
  if (scopeFor(user, key) !== "SCHOOL") throw new Error("This setting needs school-wide access.");
}

function missingAdmissionLeadRequirements(configFieldsValue: unknown, lead: { customFieldsJson?: string | null }) {
  const customValues = (() => {
    try {
      const parsed = JSON.parse(lead.customFieldsJson || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  })();
  return admissionFormFields(configFieldsValue)
    .filter((field) => field.visible && field.required && !field.builtin)
    .filter((field) => !String(customValues[field.id] || "").trim())
    .map((field) => field.label);
}

export async function changeOwnPasswordCore(
  user: AccessUser,
  input: { current: string; next: string }
) {
  const current = String(input.current || "");
  const next = String(input.next || "").trim();
  if (next.length < 6) throw new Error("New password must be at least 6 characters");
  const row = await prisma.user.findUnique({ where: { id: user.id } });
  if (!row) throw new Error("Account missing");
  const ok = await bcrypt.compare(current, row.password);
  if (!ok) throw new Error("Current password is wrong");
  await prisma.user.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash(next, 10) },
  });
}

const PATH_TAGS = ["OLYMPIAD", "SPORTS", "SPELLING", "SCIENCE", "ARTS"] as const;

async function assertPhoneFree(phone: string, exceptUserId?: string) {
  const taken = await prisma.user.findFirst({
    where: { phone, ...(exceptUserId ? { NOT: { id: exceptUserId } } : {}) },
  });
  if (taken) throw new Error("That number already has a login");
}

async function nextEmployeeId(prefix: "S" | "T", orgId: string | null) {
  const existing =
    prefix === "T"
      ? await prisma.teacher.findMany({ where: { orgId }, select: { employeeId: true } })
      : await prisma.staffMember.findMany({ where: { orgId }, select: { employeeId: true } });
  const nums = existing
    .map((row) => Number(String(row.employeeId).replace(/\D/g, "")))
    .filter((n) => Number.isFinite(n));
  const start = prefix === "T" ? 100 : 200;
  return `${prefix}-${(nums.length ? Math.max(...nums) : start) + 1}`;
}

type CreateStudentInput = Parameters<typeof createStudentNow>[1] & {
  /** Admit for next year: the student starts in `classId` when the prepared year begins (lib/promotion.ts). */
  forNextYear?: boolean;
};

export async function createStudentCore(user: AccessUser, input: CreateStudentInput) {
  if (input.forNextYear && classTeacherOnly(user, CLASS_STUDENTS_ADD)) {
    throw new Error("Only the office can admit for next year.");
  }
  if (!input.forNextYear) {
    return withAdmissionNoRetry(() => createStudentNow(user, input));
  }
  need(user, "people.edit");
  const next = await ensurePreparedYear();
  // Billing can't start before that year does.
  const nextStart = next.startsOn.slice(0, 7);
  const billingStartPeriod = !input.billingStartPeriod || input.billingStartPeriod < nextStart ? nextStart : input.billingStartPeriod;
  const result = await withAdmissionNoRetry(() => createStudentNow(user, { ...input, billingStartPeriod }));
  await markJoiningNextYear(result.studentId, input.classId);
  return { ...result, joinsYear: next.label };
}

async function createStudentNow(
  user: AccessUser,
  input: {
    name: string;
    classId: string;
    parentId?: string;
    parentName?: string;
    parentPhone?: string;
    dateOfBirth: string;
    billingStartPeriod?: string;
    tags?: string[];
    rollNumber?: number | null;
    collectAdmissionFee?: boolean;
    paymentMethod?: string;
    paymentReference?: string;
    parentEmail?: string;
    customValues?: Record<string, unknown>;
    /** Admitting an enquiry: its answers are copied to the student and the enquiry is marked Admitted. */
    leadId?: string;
    /** Unpaid fees from before this student joined Anekio. Creates a backlog invoice on admit. */
    openingDueAmount?: number | string;
    openingDueDate?: string;
    openingDueLines?: { label?: string; amount?: number | string }[];
    /** Already in the school: skip the one-time admission fee; record old due only. */
    existingStudent?: boolean;
  }
) {
  await assertSeatsFor(user.orgId, 1);
  need(user, "people.edit", CLASS_STUDENTS_ADD);
  if (classTeacherOnly(user, CLASS_STUDENTS_ADD)) {
    // Class teacher: own class only, and no money. No admission fee, no old due, no payment, no enquiry.
    const ownClassIds = await ownClassIdsFor(user);
    if (!ownClassIds.length) throw new Error("Only a class teacher can add students.");
    if (input.classId && !ownClassIds.includes(input.classId)) throw new Error("You can add students to your own class only.");
    if (!input.classId && ownClassIds.length > 1) throw new Error("Pick which of your classes to add the student to.");
    if (input.leadId) throw new Error("Only the office can admit from an enquiry.");
    input = {
      ...input,
      classId: input.classId || ownClassIds[0],
      parentId: "",
      billingStartPeriod: undefined,
      collectAdmissionFee: false,
      paymentMethod: undefined,
      paymentReference: undefined,
      existingStudent: true,
      openingDueAmount: 0,
      openingDueLines: [],
      openingDueDate: undefined,
    };
  }
  const name = input.name.trim();
  if (!isPersonName(name)) throw new Error("Student name should be a real name, not numbers.");
  const leadId = String(input.leadId || "").trim();
  const lead = leadId ? await prisma.admissionLead.findFirst({ where: { id: leadId } }) : null;
  if (leadId) {
    if (!lead) throw new Error("Enquiry not found.");
    if (lead.status === "ADMITTED") throw new Error("This enquiry is already admitted.");
    const already = await prisma.student.findFirst({ where: { admissionLeadId: leadId }, select: { admissionNo: true } });
    if (already) throw new Error(`This enquiry is already admitted as ${already.admissionNo}.`);
  }
  const admissionConfig = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { admissionFormJson: true } });
  const admissionFields = await configuredAdmissionFormJson(admissionConfig?.admissionFormJson);
  // Enquiry answers (incl. website-only fields and uploaded files) are the base; what the office enters wins.
  // Saved at create: core answers into Student columns, the school's own fields into StudentFieldValue.
  const admissionAnswers = {
    ...(lead ? admissionCustomValues(lead.customFieldsJson) : {}),
    ...studentAdmissionCustomValues(admissionFields, input.customValues),
  };
  const answerTypes = await studentFieldTypes();
  const parentEmail = String(input.parentEmail || "").trim().toLowerCase();
  if (parentEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parentEmail)) throw new Error("Enter a valid parent email.");
  const billingStartPeriod = String(input.billingStartPeriod || feePeriod(new Date().getFullYear(), new Date().getMonth()));
  feePeriodBefore(billingStartPeriod);
  const requestedParentId = String(input.parentId || "").trim();
  const existingParentId = requestedParentId === "__new__" ? "" : requestedParentId;
  const parentName = String(input.parentName || "").trim();
  // Parent fields are optional. A parent login is created only when a mobile is given.
  const formFields = admissionFormFields(admissionFields);
  const formRequires = (id: string) => formFields.some((field) => field.id === id && field.visible && field.required);
  const rawParentPhone = String(input.parentPhone || "").trim();
  const parentPhone = existingParentId || !rawParentPhone ? "" : requireMobile(rawParentPhone, "the parent");
  const parentContact = parentAdmissionContact({ parentName, parentPhone, parentEmail });
  if (!existingParentId) {
    const phoneLabel = formFields.find((field) => field.id === "phone")?.label || "Parent mobile";
    const nameLabel = formFields.find((field) => field.id === "guardianName")?.label || "Parent name";
    const emailLabel = formFields.find((field) => field.id === "email")?.label || "Parent email";
    if (!parentPhone && formRequires("phone")) throw new Error(`${phoneLabel} is required.`);
    if (!parentName && formRequires("guardianName")) throw new Error(`${nameLabel} is required.`);
    if (!parentEmail && formRequires("email")) throw new Error(`${emailLabel} is required.`);
    if (parentContact.filled && !parentContact.canCreate) {
      throw new Error(`Add the ${phoneLabel.toLowerCase()}, or leave the parent details empty.`);
    }
    if (parentName && !isPersonName(parentName)) throw new Error(`${nameLabel} should be a real name, not numbers.`);
  }
  const tags = (input.tags || []).filter((t): t is PathTag => PATH_TAGS.includes(t as PathTag));
  const requestedRoll = Number(input.rollNumber);
  const rollNumber = Number.isInteger(requestedRoll) && requestedRoll > 0 ? requestedRoll : null;
  const existingStudent = Boolean(input.existingStudent);
  const collectAdmissionFee = Boolean(input.collectAdmissionFee) && !existingStudent;
  const paymentMethod = parsePayMethod(input.paymentMethod);
  const paymentReference = String(input.paymentReference || "").trim() || null;
  if (!name || !input.classId) {
    throw new Error("Missing student fields");
  }
  // Date of birth follows the admission form (no saved form: still required, as before).
  const dobField = formFields.find((field) => field.id === "dateOfBirth");
  const dobRequired = formFields.length ? Boolean(dobField?.visible && dobField.required) : true;
  const bornOn = String(input.dateOfBirth || "").trim() ? new Date(String(input.dateOfBirth)) : null;
  if (bornOn && Number.isNaN(bornOn.getTime())) throw new Error("Pick a valid date of birth.");
  if (!bornOn && dobRequired) throw new Error(`${dobField?.label || "Date of birth"} is required.`);
  if (collectAdmissionFee) {
    need(user, "fees.collect");
    assertPayRefs(paymentMethod, paymentReference);
  }
  const openingDueLines = existingStudent
    ? parseAdmitOpeningDueLines(input.openingDueLines, input.openingDueAmount)
    : [];
  const openingDueAmount = openingDueLines.reduce((sum, line) => sum + line.amount, 0);
  const openingDueDateText = String(input.openingDueDate || "").trim();
  const openingDueDate = openingDueAmount > 0
    ? (openingDueDateText ? new Date(`${openingDueDateText}T00:00:00`) : new Date())
    : null;
  if (openingDueAmount > 0 && openingDueDate && Number.isNaN(openingDueDate.getTime())) {
    throw new Error("Pick a valid due date for the old due.");
  }

  // Admission numbers are assigned on the server so every entry point follows
  // the same sequence. Retry a unique conflict in the unlikely case of concurrent admissions.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        let parentId: string | null = existingParentId;
        if (parentId) {
          const parent = await tx.parent.findFirst({ where: { id: parentId }, select: { id: true } });
          if (!parent) throw new Error("Pick a valid parent.");
        } else if (parentContact.canCreate) {
          const parentUser = await tx.user.findFirst({
            where: { OR: [...(parentPhone ? [{ phone: parentPhone }] : []), ...(parentEmail ? [{ email: parentEmail }] : [])] },
            include: { parent: true, role: { select: { portal: true } } },
          });
          if (parentUser?.parent) {
            parentId = parentUser.parent.id;
          } else if (parentUser) {
            // Staff (teacher, office) who is also a parent: same login, one more hat. Their staff profile is untouched.
            if (parentUser.role.portal === "STUDENT") throw new Error("That number is a student's own login. Use the parent's number.");
            const hat = await tx.parent.create({ data: { orgId: user.orgId ?? null, userId: parentUser.id, phone: parentPhone || parentUser.phone || null } });
            parentId = hat.id;
          } else {
            const emailTaken = parentEmail ? await tx.user.findFirst({ where: { email: parentEmail }, select: { id: true } }) : null;
            if (emailTaken && !parentPhone) throw new Error("That email is already on another profile.");
            const createdParent = await tx.user.create({
              data: {
                orgId: user.orgId ?? null,
                name: parentName || `Parent of ${name}`,
                email: parentEmail && !emailTaken ? parentEmail : null,
                password: await bcrypt.hash("12345", 10),
                roleId: await roleIdBySlug("PARENT"),
                phone: parentPhone || null,
                parent: { create: { orgId: user.orgId ?? null, phone: parentPhone || null } },
              },
              include: { parent: true },
            });
            parentId = createdParent.parent?.id || "";
          }
          if (!parentId) throw new Error("Could not prepare the parent.");
        } else {
          parentId = null;
        }
        const config = await tx.schoolConfig.findUnique({ where: { id: "school" } });
        const admissionRows = await tx.admissionFeeLine.findMany({
          where: { classId: input.classId, active: true },
          orderBy: { sortOrder: "asc" },
        });
        const admissionLines = existingStudent ? [] : pickAdmissionFeeLines([], admissionRows, config?.admissionCharge || 0);
        const admissionCharge = admissionLines.reduce((sum, line) => sum + line.amount, 0);
        // Always automatic: highest serial + 1 in the school's format (lib/admission-number.ts).
        const admissionNo = await nextAdmissionNo(tx, user.orgId ?? null);
        const student = await tx.student.create({
          data: {
            orgId: user.orgId ?? null,
            name,
            admissionNo,
            classId: input.classId,
            parentId,
            dateOfBirth: bornOn,
            billingStartPeriod,
            admissionLeadId: lead?.id ?? null,
            admittedAt: new Date(),
            interests: { create: tags.map((tag) => ({ tag })) },
          },
        });
        await saveStudentAnswers(tx, student.id, { orgId: user.orgId ?? null, actorId: user.id, answers: admissionAnswers, types: answerTypes });
        await assignStudentRollNumber(tx, {
          studentId: student.id,
          classId: input.classId,
          orgId: user.orgId ?? null,
          rollNumber,
        });
        const admissionInvoice = admissionCharge > 0
          ? await tx.feeInvoice.create({
              data: {
                orgId: user.orgId ?? null,
                studentId: student.id,
                classId: input.classId,
                period: `ADMISSION-${student.id}`,
                title: "One-time admission fee",
                amount: admissionCharge,
                linesJson: JSON.stringify(admissionLines),
                dueDate: new Date(),
                status: collectAdmissionFee ? "PAID" : "DUE",
                ...(collectAdmissionFee
                  ? {
                      payments: {
                        create: {
                          orgId: user.orgId ?? null,
                          amount: admissionCharge,
                          method: paymentMethod,
                          reference: paymentReference || null,
                          notes: "Collected while adding student",
                          receiptId: (
                            await createReceiptTx(tx, {
                              orgId: user.orgId ?? null,
                              studentId: student.id,
                              amount: admissionCharge,
                              method: paymentMethod,
                              reference: paymentReference || null,
                              notes: "Collected while adding student",
                            })
                          ).id,
                        },
                      },
                    }
                  : {}),
              },
            })
          : null;
        const openingInvoice = openingDueAmount > 0 && openingDueDate
          ? await tx.feeInvoice.create({
              data: {
                orgId: user.orgId ?? null,
                studentId: student.id,
                classId: input.classId,
                period: "OPENING",
                kind: "OPENING",
                generatedThrough: feePeriodBefore(billingStartPeriod),
                title: openingInvoiceTitle(feePeriodBefore(billingStartPeriod), openingDueDate),
                amount: openingDueAmount,
                linesJson: JSON.stringify(openingDueLines),
                dueDate: openingDueDate,
                shareToken: randomUUID(),
                status: "DUE",
              },
            })
          : null;
        if (lead) {
          const klass = await tx.class.findFirst({ where: { id: input.classId }, select: { name: true, section: true } });
          await tx.admissionLead.update({ where: { id: lead.id }, data: { status: "ADMITTED" } });
          await tx.admissionLeadEvent.create({
            data: {
              orgId: user.orgId ?? null,
              leadId: lead.id,
              kind: "ADMITTED",
              title: "Student admitted",
              body: `Admission no ${student.admissionNo}${klass ? ` · ${klass.name}-${klass.section}` : ""}`,
              actorName: user.name || "School office",
            },
          });
        }
        return {
          studentId: student.id,
          admissionNo: student.admissionNo,
          admissionInvoiceId: admissionInvoice?.id,
          admissionCharge,
          admissionCollected: collectAdmissionFee && admissionCharge > 0,
          openingInvoiceId: openingInvoice?.id,
          openingDue: openingDueAmount,
        };
      });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      const message = error instanceof Error ? error.message : String(error);
      // Neon/Prisma versions do not consistently expose meta.target, so rely on
      // the stable error code and message instead of one constraint's metadata.
      if (attempt < 9 && (code === "P2002" || message.includes("Unique constraint failed"))) continue;
      throw error;
    }
  }

  throw new Error("Could not assign an admission number");
}

function parseAdmitOpeningDueLines(
  lines: { label?: string; amount?: number | string }[] | undefined,
  amountFallback?: number | string
) {
  const rows = Array.isArray(lines) ? lines.slice(0, 4) : [];
  const parsed = rows.map((row, index) => {
    const amountText = String(row?.amount ?? "").replace(/,/g, "").trim();
    if (!amountText) return null;
    if (!/^\d+$/.test(amountText)) throw new Error("Old due must be a whole number of rupees.");
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount < 0) throw new Error("Old due must be zero or more.");
    if (amount === 0) return null;
    const label = String(row?.label || "").trim().slice(0, 80) || (index === 0 ? OPENING_LINE_LABEL : `Old due ${index + 1}`);
    return { label, kind: "FLAT" as const, amount };
  }).filter((row): row is { label: string; kind: "FLAT"; amount: number } => Boolean(row));
  if (parsed.length) return parsed;
  const openingDueText = String(amountFallback ?? "").replace(/,/g, "").trim();
  if (!openingDueText) return [];
  if (!/^\d+$/.test(openingDueText)) throw new Error("Old due must be a whole number of rupees.");
  const amount = Number(openingDueText);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Old due must be zero or more.");
  return amount > 0 ? [{ label: OPENING_LINE_LABEL, kind: "FLAT" as const, amount }] : [];
}

function normalizeAdmissionFeeLines(input: unknown) {
  const rows = Array.isArray(input) ? input : [];
  return rows
    .map((row, index) => {
      const value = row && typeof row === "object" ? row as Record<string, unknown> : {};
      return {
        label: String(value.label || "").trim().slice(0, 80),
        amount: Math.max(0, Math.round(Number(value.amount || 0))),
        sortOrder: index,
      };
    })
    .filter((row) => row.label || row.amount > 0)
    .map((row) => ({ ...row, label: row.label || "Admission fee" }));
}

export async function saveAdmissionFeeSetupCore(
  user: AccessUser,
  input: { classId?: string; lines?: unknown; amount?: number }
) {
  need(user, "fees.configure");
  const classId = String(input.classId || "").trim();
  let lines = normalizeAdmissionFeeLines(input.lines);
  if (!lines.length && input.amount != null) {
    const amount = Math.max(0, Math.round(Number(input.amount) || 0));
    lines = [{ label: "Admission fee", amount, sortOrder: 0 }];
  }
  const orgId = user.orgId ?? null;
  const orgFilter = orgId ? { orgId } : { orgId: null };
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const classes = await prisma.class.findMany({
    where: { archivedAt: null, ...(orgId ? { orgId } : {}) },
    select: { id: true },
  });
  if (!classes.length) throw new Error("Add a class in Settings first.");
  const targetIds = classId ? classes.filter((row) => row.id === classId).map((row) => row.id) : classes.map((row) => row.id);
  if (classId && !targetIds.length) throw new Error("Pick a valid class.");
  await prisma.$transaction(async (tx) => {
    await tx.admissionFeeLine.deleteMany({
      where: classId ? { ...orgFilter, classId } : orgFilter,
    });
    if (lines.length) {
      await tx.admissionFeeLine.createMany({
        data: targetIds.flatMap((id) => lines.map((line) => ({ orgId, classId: id, ...line }))),
      });
    }
    if (!classId) {
      await tx.schoolConfig.upsert({
        where: { id: "school" },
        update: { admissionCharge: total },
        create: { id: "school", admissionCharge: total },
      });
    }
  });
  return { lines, classIds: targetIds, amount: total };
}

export async function admitLeadAsStudentCore(
  user: AccessUser,
  input: {
    leadId?: string;
    studentName?: string;
    admissionNo?: string;
    classId?: string;
    dateOfBirth?: string;
    guardianName?: string;
    parentEmail?: string;
    parentPhone?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    paymentMethod?: string;
    paymentReference?: string;
  }
) {
  await assertSeatsFor(user.orgId, 1);
  need(user, "admissions.manage");
  const leadId = String(input.leadId || "").trim();
  const studentName = String(input.studentName || "").trim();
  const classId = String(input.classId || "").trim();
  const dateOfBirth = String(input.dateOfBirth || "").trim();
  const guardianName = String(input.guardianName || "").trim();
  const parentEmail = String(input.parentEmail || "").toLowerCase().trim();
  const parentPhone = requireMobile(String(input.parentPhone || ""), "the parent");
  const address = String(input.address || "").trim();
  const city = String(input.city || "").trim();
  const state = String(input.state || "").trim();
  const pincode = String(input.pincode || "").trim();
  const paymentMethod = String(input.paymentMethod || "").trim().toUpperCase();
  const paymentReference = String(input.paymentReference || "").trim();
  if (!leadId) throw new Error("Pick a lead first.");
  if (!studentName || !classId || !dateOfBirth || !guardianName || !parentEmail || !parentPhone || !address || !city || !state || !pincode) {
    throw new Error("Fill all required admission fields before adding the student.");
  }
  const born = new Date(dateOfBirth);
  if (Number.isNaN(born.getTime())) throw new Error("Pick a valid date of birth.");

  const leadAnswerTypes = await studentFieldTypes();
  const admitted = await prisma.$transaction(async (tx) => {
    const lead = await tx.admissionLead.findUnique({ where: { id: leadId } });
    if (!lead) throw new Error("Lead not found.");

    const klass = await tx.class.findUnique({ where: { id: classId } });
    if (!klass || klass.archivedAt) throw new Error("Pick a valid class.");
    const config = await tx.schoolConfig.findUnique({ where: { id: "school" } });
    const orgFilter = user.orgId ? { orgId: user.orgId } : { orgId: null };
    const classAdmissionRows = await tx.admissionFeeLine.findMany({
      where: { classId, active: true },
      orderBy: { sortOrder: "asc" },
    });
    const fallbackRows = classAdmissionRows.length
      ? []
      : await tx.admissionFeeLine.findMany({
          where: { ...orgFilter, active: true },
          orderBy: [{ classId: "asc" }, { sortOrder: "asc" }],
        });
    const sharedClassId = fallbackRows[0]?.classId;
    const admissionLines = pickAdmissionFeeLines(
      [],
      classAdmissionRows.length ? classAdmissionRows : fallbackRows.filter((row) => row.classId === sharedClassId),
      config?.admissionCharge || 0
    );
    const admissionCharge = admissionLines.reduce((sum, line) => sum + line.amount, 0);
    const platform = await tx.platformConfig.findUnique({ where: { id: "global" }, select: { admissionFormJson: true } });
    const missingLeadRequirements = missingAdmissionLeadRequirements(effectiveAdmissionFormJson(config?.admissionFormJson, platform?.admissionFormJson), lead);
    if (missingLeadRequirements.length) {
      throw new Error(`Before admitting this student, complete: ${missingLeadRequirements.join(", ")}.`);
    }
    const allowedPaymentMethods = new Set(["CASH", "UPI", "RAZORPAY", "CASHFREE", "BILLDESK", "BANK", "CHEQUE"]);
    if (admissionCharge > 0 && !allowedPaymentMethods.has(paymentMethod)) {
      throw new Error("Record the one-time admission fee payment before adding the student.");
    }
    if (admissionCharge > 0 && paymentMethod !== "CASH" && !paymentReference) {
      throw new Error("Enter the payment reference for the one-time admission fee.");
    }
    // Admission numbers are automatic; any typed number is ignored.
    const admissionNo = await nextAdmissionNo(tx, user.orgId ?? null);

    const emailOwner = await tx.user.findFirst({ where: { email: parentEmail }, include: { parent: true } });
    const phoneOwner = await tx.user.findFirst({ where: { phone: parentPhone }, include: { parent: true } });
    if (emailOwner && phoneOwner && emailOwner.id !== phoneOwner.id) {
      throw new Error("Email and phone belong to different parent logins.");
    }
    const parentUser = emailOwner || phoneOwner;
    let parentId = parentUser?.parent?.id || "";
    if (parentUser && !parentId) throw new Error("That login is not a parent account.");
    if (parentUser) {
      await tx.user.update({
        where: { id: parentUser.id },
        data: {
          name: guardianName,
          email: parentEmail,
          phone: parentUser.phone || parentPhone,
        },
      });
      await tx.parent.update({ where: { id: parentId }, data: { phone: parentPhone, address, city, state, pincode } });
    } else {
      const created = await tx.user.create({
        data: {
          name: guardianName,
          email: parentEmail,
          password: await bcrypt.hash("12345", 10),
          roleId: await roleIdBySlug("PARENT"),
          phone: parentPhone,
          parent: { create: { phone: parentPhone, address, city, state, pincode } },
        },
        include: { parent: true },
      });
      parentId = created.parent?.id || "";
    }
    if (!parentId) throw new Error("Could not prepare parent account.");

    const student = await tx.student.create({
      data: {
        orgId: user.orgId ?? null,
        name: studentName,
        admissionNo,
        classId,
        parentId,
        dateOfBirth: born,
        billingStartPeriod: lead.billingStartPeriod || feePeriod(new Date().getFullYear(), new Date().getMonth()),
        admissionLeadId: lead.id,
        admittedAt: new Date(),
      },
    });
    // The enquiry's answers: core ones into Student columns, the rest into StudentFieldValue.
    await saveStudentAnswers(tx, student.id, { orgId: user.orgId ?? null, actorId: user.id, answers: admissionCustomValues(lead.customFieldsJson), types: leadAnswerTypes });
    await assignStudentRollNumber(tx, { studentId: student.id, classId, orgId: user.orgId ?? null });
    if (admissionCharge > 0) {
      await tx.feeInvoice.create({
        data: {
          orgId: user.orgId ?? null,
          studentId: student.id,
          classId,
          period: `ADMISSION-${student.id}`,
          title: "One-time admission fee",
          amount: admissionCharge,
          linesJson: JSON.stringify(admissionLines),
          dueDate: new Date(),
          status: "PAID",
          payments: {
            create: {
              orgId: user.orgId ?? null,
              amount: admissionCharge,
              method: paymentMethod as PaymentMethod,
              reference: paymentReference || null,
              notes: "Collected as a one-time admission fee",
              receiptId: (
                await createReceiptTx(tx, {
                  orgId: user.orgId ?? null,
                  studentId: student.id,
                  amount: admissionCharge,
                  method: paymentMethod as PaymentMethod,
                  reference: paymentReference || null,
                  notes: "Collected as a one-time admission fee",
                })
              ).id,
            },
          },
        },
      });
    }
    const actorName = user.name || "School office";
    await tx.admissionLead.update({
      where: { id: leadId },
      data: {
        studentName,
        guardianName,
        phone: parentPhone,
        email: parentEmail,
        classWanted: `${klass.name}-${klass.section}`,
        status: "ADMITTED",
      },
    });
    await tx.admissionLeadEvent.create({
      data: {
        leadId,
        kind: "ADMITTED",
        title: "Student admitted",
        body: `Admission no ${admissionNo} · ${klass.name}-${klass.section}${admissionCharge > 0 ? ` · one-time admission fee ₹${admissionCharge.toLocaleString("en-IN")} paid by ${paymentMethod}` : ""}`,
        actorName,
      },
    });
    return { studentId: student.id, admissionNo };
  });
  return admitted;
}

export async function updateStudentCore(
  user: AccessUser,
  input: {
    studentId: string;
    name: string;
    admissionNo: string;
    classId: string;
    parentId: string;
    dateOfBirth: string;
    tags?: string[];
    parentName?: string;
    parentEmail?: string;
    parentPhone?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    /** Unlink: the student leaves their current parent. With a mobile they get that number's parent (or a new one); without, no parent. */
    unlinkParent?: boolean;
  }
) {
  need(user, "people.edit", CLASS_STUDENTS_EDIT);
  if (classTeacherOnly(user, CLASS_STUDENTS_EDIT)) {
    // Class teacher: own class only. Class and admission number stay with the office.
    await assertStudentAccess(user, String(input.studentId || ""), [CLASS_STUDENTS_EDIT]);
    const current = await prisma.student.findUnique({ where: { id: String(input.studentId || "") }, select: { classId: true, admissionNo: true } });
    if (!current) throw new Error("Student missing");
    if (input.classId && input.classId !== current.classId) throw new Error("Ask the office to move a student to another class.");
    if (input.admissionNo && input.admissionNo.trim() !== current.admissionNo) throw new Error("Ask the office to change the admission number.");
    input = { ...input, classId: current.classId, admissionNo: current.admissionNo };
  }
  const id = String(input.studentId || "");
  const name = input.name.trim();
  let admissionNo = String(input.admissionNo || "").trim();
  const classId = String(input.classId || "");
  const unlinkParent = input.unlinkParent === true;
  let parentId = unlinkParent ? "" : String(input.parentId || "");
  const dob = String(input.dateOfBirth || "");
  const tags = (input.tags || []).filter((t): t is PathTag => PATH_TAGS.includes(t as PathTag));
  const parentName = String(input.parentName || "").trim();
  const parentEmail = String(input.parentEmail || "").toLowerCase().trim();
  // A student admitted without a parent can be saved as is, or given a parent by entering a mobile here.
  const rawParentPhone = String(input.parentPhone || "").trim();
  const parentPhone = parentId || rawParentPhone ? requireMobile(rawParentPhone, "the parent") : "";
  const address = String(input.address || "").trim();
  const city = String(input.city || "").trim();
  const state = String(input.state || "").trim();
  const pincode = String(input.pincode || "").trim();
  if (!id || !name || !classId) {
    throw new Error("Missing student fields");
  }
  const student = await prisma.student.findUnique({ where: { id } });
  if (!student) throw new Error("Student missing");
  // Admission numbers change only through changeAdmissionNumberCore (school admin, logged).
  admissionNo = student.admissionNo;
  if (!parentId && !parentPhone) {
    if (parentName || parentEmail) throw new Error("Add the parent's mobile, or leave the parent details empty.");
    const takenNo = await prisma.student.findFirst({ where: { admissionNo, NOT: { id } }, select: { id: true } });
    if (takenNo) throw new Error("That admission number is already used");
    await prisma.$transaction(async (tx) => {
      await tx.student.update({
        where: { id },
        data: { name, admissionNo, classId, dateOfBirth: dob ? new Date(dob) : null, ...(unlinkParent ? { parentId: null } : {}) },
      });
      await assignStudentRollNumber(tx, { studentId: id, classId, orgId: student.orgId ?? user.orgId ?? null });
      await tx.studentInterest.deleteMany({ where: { studentId: id } });
      if (tags.length) await tx.studentInterest.createMany({ data: tags.map((tag) => ({ studentId: id, tag })) });
    });
    return;
  }
  // The mobile already belongs to a parent here: the student joins them, and that parent's own details stay as they are.
  let joinsExistingParent = false;
  if (!parentId) {
    // Adding a parent later: link the existing login for this mobile, or create one.
    const orgId = student.orgId ?? user.orgId ?? null;
    const phoneUser = await prisma.user.findFirst({ where: { phone: parentPhone }, include: { parent: true, role: { select: { portal: true } } } });
    if (phoneUser?.parent) {
      parentId = phoneUser.parent.id;
      joinsExistingParent = parentId !== student.parentId;
    } else if (phoneUser) {
      if (phoneUser.role.portal === "STUDENT") throw new Error("That number is a student's own login. Use the parent's number.");
      parentId = (await prisma.parent.create({ data: { orgId, userId: phoneUser.id, phone: parentPhone } })).id;
    } else {
      const emailTaken = parentEmail ? await prisma.user.findFirst({ where: { email: parentEmail }, select: { id: true } }) : null;
      if (emailTaken) throw new Error("That email is already on another profile");
      const created = await prisma.user.create({
        data: {
          orgId,
          name: parentName || `Parent of ${name}`,
          email: parentEmail || null,
          password: await bcrypt.hash("12345", 10),
          roleId: await roleIdBySlug("PARENT"),
          phone: parentPhone,
          parent: { create: { orgId, phone: parentPhone } },
        },
        include: { parent: true },
      });
      parentId = created.parent?.id || "";
    }
    if (!parentId) throw new Error("Could not prepare the parent.");
  }
  const takenAdm = await prisma.student.findFirst({
    where: { admissionNo, NOT: { id } },
    select: { id: true },
  });
  if (takenAdm) throw new Error("That admission number is already used");
  const parent = await prisma.parent.findUnique({
    where: { id: parentId },
    include: { user: true },
  });
  if (!parent) throw new Error("Parent missing");
  if ((input.parentId && !unlinkParent && input.parentId !== student.parentId) || joinsExistingParent) {
    // Linked to another parent already in the school (sibling): move the student only, that parent's details stay.
    if ((parent.orgId ?? null) !== (student.orgId ?? null)) throw new Error("Parent missing");
    await prisma.$transaction(async (tx) => {
      await tx.student.update({ where: { id }, data: { name, admissionNo, classId, parentId, dateOfBirth: dob ? new Date(dob) : null } });
      await assignStudentRollNumber(tx, { studentId: id, classId, orgId: student.orgId ?? user.orgId ?? null });
      await tx.studentInterest.deleteMany({ where: { studentId: id } });
      if (tags.length) await tx.studentInterest.createMany({ data: tags.map((tag) => ({ studentId: id, tag })) });
    });
    return;
  }
  if (parentEmail && parentEmail !== parent.user.email) {
    const taken = await prisma.user.findFirst({ where: { email: parentEmail } });
    if (taken && taken.id !== parent.userId) {
      throw new Error("That email is already on another profile");
    }
  }
  const sibling = await prisma.parent.findFirst({
    where: { phone: parentPhone, NOT: { id: parentId } },
    include: { user: { select: { name: true } } },
  });
  if (sibling) throw new Error(`${parentPhone} is already ${sibling.user.name}'s number (a parent here). Tap "Link" to add this student to them.`);
  await assertPhoneFree(parentPhone, parent.userId);
  await prisma.$transaction(async (tx) => {
    await tx.student.update({
      where: { id },
      data: {
        name,
        admissionNo,
        classId,
        parentId,
        dateOfBirth: dob ? new Date(dob) : null,
      },
    });
    await assignStudentRollNumber(tx, { studentId: id, classId, orgId: student.orgId ?? user.orgId ?? null });
    await tx.studentInterest.deleteMany({ where: { studentId: id } });
    if (tags.length) {
      await tx.studentInterest.createMany({ data: tags.map((tag) => ({ studentId: id, tag })) });
    }
    await tx.parent.update({
      where: { id: parentId },
      data: {
        phone: parentPhone,
        address,
        city,
        state,
        pincode,
        user: {
          update: {
            ...(parentName ? { name: parentName } : {}),
            ...(parentEmail ? { email: parentEmail } : {}),
            phone: parentPhone,
          },
        },
      },
    });
  });
}

export async function updateParentCore(
  user: AccessUser,
  input: {
    parentId: string;
    name: string;
    email: string;
    phone?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    password?: string;
  }
) {
  need(user, "people.edit");
  const id = String(input.parentId || "");
  const name = input.name.trim();
  const email = (input.email || "").toLowerCase().trim();
  const mobile = requireMobile(String(input.phone || ""), "the parent");
  const address = String(input.address || "").trim();
  const city = String(input.city || "").trim();
  const state = String(input.state || "").trim();
  const pincode = String(input.pincode || "").trim();
  const password = String(input.password || "");
  if (!id || !name) throw new Error("Name is required");
  const parent = await prisma.parent.findUnique({ where: { id }, include: { user: true } });
  if (!parent) throw new Error("Parent missing");
  if (email && email !== parent.user.email) {
    const taken = await prisma.user.findFirst({ where: { email } });
    if (taken && taken.id !== parent.userId) {
      throw new Error("That email is already on another profile");
    }
  }
  if (mobile) await assertPhoneFree(mobile, parent.userId);
  await prisma.parent.update({
    where: { id },
    data: {
      phone: mobile,
      address,
      city,
      state,
      pincode,
      user: {
        update: {
          name,
          email: email || null,
          phone: mobile,
          ...(password.trim() ? { password: await bcrypt.hash(password.trim(), 10) } : {}),
        },
      },
    },
  });
}

export async function updateTeacherCore(
  user: AccessUser,
  input: {
    teacherId: string;
    name: string;
    email: string;
    phone?: string;
    employeeId: string;
    roleId?: string;
    joinedOn?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    qualification?: string;
    password?: string;
    managerId?: string | null;
    monthlySalary?: number | string;
    /** YYYY-MM the new salary applies from (default: this month). */
    salaryEffectiveFrom?: string;
    salaryReason?: string;
    /** "Class teacher of": every class this teacher is class teacher of. Omitted = unchanged. */
    classIds?: string[];
    customValues?: Record<string, string>;
  }
) {
  need(user, "staff.edit", "people.edit");
  const id = String(input.teacherId || "");
  const name = input.name.trim();
  const email = (input.email || "").toLowerCase().trim();
  const mobile = requireMobile(String(input.phone || ""), "the teacher");
  const employeeId = String(input.employeeId || "").trim();
  const joinedOn = input.joinedOn ? requireJoinedOn(input.joinedOn) : undefined;
  const place = placeFields(input);
  const qualification = String(input.customValues?.qualification ?? input.qualification ?? "").trim();
  const password = String(input.password || "");
  if (!id || !name || !employeeId) throw new Error("Name and employee id are required");
  const teacher = await prisma.teacher.findUnique({ where: { id }, include: { user: true } });
  if (!teacher) throw new Error("Teacher missing");
  const onboardingAnswers = await staffOnboardingValues(input.customValues);
  let roleId: string | undefined;
  if (input.roleId) {
    const role = await prisma.role.findUnique({ where: { id: input.roleId } });
    if (!role || role.portal !== "TEACHER") throw new Error("Pick a teacher role");
    roleId = role.id;
  }
  if (email && email !== teacher.user.email) {
    const taken = await prisma.user.findFirst({ where: { email } });
    if (taken && taken.id !== teacher.userId) {
      throw new Error("That email is already on another profile");
    }
  }
  if (employeeId !== teacher.employeeId) {
    const taken = await prisma.teacher.findFirst({
      where: { employeeId, NOT: { id } },
      select: { id: true },
    });
    if (taken) throw new Error("That employee id is already used");
  }
  await assertPhoneFree(mobile, teacher.userId);
  const classIds = input.classIds !== undefined ? await checkedClassTeacherPicks(input.classIds) : undefined;
  const userPatch: { name: string; email: string | null; phone: string; password?: string; managerId?: string | null } = {
    name,
    email: email || null,
    phone: mobile,
    ...(roleId ? { roleId } : {}),
    ...(password.trim() ? { password: await bcrypt.hash(password.trim(), 10) } : {}),
  };
  if (input.managerId !== undefined) {
    userPatch.managerId = await assertManagerChoice(user, teacher.userId, input.managerId || null);
  }
  await prisma.teacher.update({
    where: { id },
    data: {
      employeeId,
      ...(joinedOn ? { joinedOn } : {}),
      ...place,
      qualification: qualification || null,
      // A raise from a later month is only history for now; today's salary changes when that month comes.
      ...(input.monthlySalary !== undefined && can(user, "salary.approve") && !(String(input.salaryEffectiveFrom || "") > monthOf())
        ? { monthlySalary: parseMonthlySalary(input.monthlySalary) }
        : {}),
      user: { update: userPatch },
    },
  });
  if (onboardingAnswers) await saveStaffAnswers(prisma, "teacher", id, { orgId: teacher.orgId ?? null, actorId: user.id, answers: onboardingAnswers, replace: true });
  if (input.monthlySalary !== undefined && can(user, "salary.approve")) {
    await recordSalary(prisma, "teacher", id, { orgId: teacher.orgId ?? null, amount: parseMonthlySalary(input.monthlySalary), effectiveFrom: input.salaryEffectiveFrom, reason: input.salaryReason, actorId: user.id });
  }
  if (classIds) await setClassTeacherClasses(id, classIds);
}

export async function updateStaffMemberCore(
  user: AccessUser,
  input: {
    staffId: string;
    name: string;
    phone: string;
    roleId: string;
    joinedOn: string;
    email?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    managerId?: string | null;
    monthlySalary?: number | string;
    /** YYYY-MM the new salary applies from (default: this month). */
    salaryEffectiveFrom?: string;
    salaryReason?: string;
    customValues?: Record<string, string>;
  }
) {
  need(user, "staff.edit");
  const id = String(input.staffId || "").trim();
  const name = String(input.name || "").trim();
  const phone = requireMobile(input.phone || "", "the employee");
  const joinedOn = requireJoinedOn(input.joinedOn);
  const email = String(input.email || "").toLowerCase().trim();
  const place = placeFields(input);
  if (!id || !name) throw new Error("Enter their name");
  if (!input.roleId) throw new Error("Pick a role");
  const staff = await prisma.staffMember.findUnique({ where: { id }, include: { user: true } });
  if (!staff) throw new Error("Employee missing");
  const onboardingAnswers = await staffOnboardingValues(input.customValues);
  const role = await prisma.role.findUnique({ where: { id: input.roleId } });
  if (!role || role.portal === "STUDENT" || role.portal === "PARENT" || role.portal === "TEACHER") {
    throw new Error("Pick an employee role");
  }
  if (staff.userId) await assertPhoneFree(phone, staff.userId);
  else await assertPhoneFree(phone);
  if (email && staff.userId && email !== staff.user?.email) {
    const taken = await prisma.user.findFirst({ where: { email } });
    if (taken && taken.id !== staff.userId) throw new Error("That email is already in the school");
  }
  const title = role.name;
  const kind: StaffKind = role.portal === "OFFICE" ? "OFFICE" : "SUPPORT";
  if (staff.userId) {
    await prisma.user.update({
      where: { id: staff.userId },
      data: {
        name,
        phone,
        roleId: role.id,
        ...(email ? { email } : {}),
        managerId: await assertManagerChoice(
          user,
          staff.userId,
          input.managerId === undefined ? staff.user?.managerId || null : input.managerId || null
        ),
      },
    });
  }
  await prisma.staffMember.update({
    where: { id },
    data: {
      name,
      title,
      phone,
      role: { connect: { id: role.id } },
      joinedOn,
      kind,
      ...place,
      // A raise from a later month is only history for now; today's salary changes when that month comes.
      ...(input.monthlySalary !== undefined && can(user, "salary.approve") && !(String(input.salaryEffectiveFrom || "") > monthOf())
        ? { monthlySalary: parseMonthlySalary(input.monthlySalary) }
        : {}),
    },
  });
  if (onboardingAnswers) await saveStaffAnswers(prisma, "staff", staff.id, { orgId: staff.orgId ?? null, actorId: user.id, answers: onboardingAnswers, replace: true });
  if (input.monthlySalary !== undefined && can(user, "salary.approve")) {
    await recordSalary(prisma, "staff", staff.id, { orgId: staff.orgId ?? null, amount: parseMonthlySalary(input.monthlySalary), effectiveFrom: input.salaryEffectiveFrom, reason: input.salaryReason, actorId: user.id });
  }
}

export async function setManagerCore(user: AccessUser, input: { userId?: string; managerId?: string | null }) {
  const userId = String(input.userId || "").trim();
  if (!userId) throw new Error("Pick a person");
  const managerId = await assertManagerChoice(user, userId, input.managerId === undefined ? null : input.managerId);
  await prisma.user.update({ where: { id: userId }, data: { managerId } });
}

export async function createParentCore(
  user: AccessUser,
  input: { name: string; email: string; phone?: string; password?: string; address?: string; city?: string; state?: string; pincode?: string }
) {
  need(user, "people.edit");
  const name = input.name.trim();
  const email = (input.email || "").toLowerCase().trim();
  const mobile = requireMobile(input.phone || "", "the parent");
  if (!name) throw new Error("Name is required");
  await assertPhoneFree(mobile);
  await prisma.user.create({
    data: {
      name,
      email: email || null,
      password: await bcrypt.hash(input.password || "12345", 10),
      roleId: await roleIdBySlug("PARENT"),
      phone: mobile,
      parent: {
        create: {
          phone: mobile,
          address: input.address || "",
          city: input.city || "",
          state: input.state || "",
          pincode: input.pincode || "",
        },
      },
    },
  });
}

export async function createTeacherCore(
  user: AccessUser,
  input: {
    name: string;
    email: string;
    phone?: string;
    password?: string;
    employeeId?: string;
    qualification?: string[] | string;
    qualificationNotes?: string;
    offers?: { subjectName?: string; subjectCode?: string; classId: string }[];
    monthlySalary?: number | string;
  }
) {
  need(user, "staff.edit");
  const name = input.name.trim();
  const email = (input.email || "").toLowerCase().trim();
  const mobile = requireMobile(input.phone || "", "the teacher");
  if (!name) throw new Error("Name is required");
  await assertPhoneFree(mobile);
  let employeeId = (input.employeeId || "").trim();
  if (!employeeId) employeeId = await nextEmployeeId("T", user.orgId ?? null);
  const offers = await catalogTeacherOffers(input.offers);
  const classIds = [...new Set(offers.map((o) => o.classId))];
  const tags = Array.isArray(input.qualification)
    ? input.qualification
    : input.qualification
      ? [input.qualification]
      : [];
  const qualification = formatQualification(tags, input.qualificationNotes || "");
  const roleId = await roleIdBySlug("TEACHER");
  const created = await prisma.user.create({
    data: {
      name,
      email: email || null,
      password: await bcrypt.hash(input.password || "12345", 10),
      roleId,
      phone: mobile,
      managerId: await defaultManagerIdForRole("TEACHER", "TEACHER"),
      teacher: {
        create: {
          orgId: user.orgId ?? null,
          employeeId,
          joinedOn: todayJoinedOn(),
          monthlySalary: parseMonthlySalary(can(user, "salary.approve") ? input.monthlySalary : undefined),
          ...(qualification ? { qualification } : {}),
          ...(classIds[0] ? { classId: classIds[0] } : {}),
          skills: {
            create: offers.map((o) => ({ subjectName: o.subjectName, classId: o.classId })),
          },
          classes: { create: classIds.map((id) => ({ classId: id })) },
        },
      },
    },
    include: { teacher: true },
  });
  if (created.teacher) {
    await assignSubjectTeachers(created.teacher.id, offers);
    await recordSalary(prisma, "teacher", created.teacher.id, { orgId: user.orgId ?? null, amount: created.teacher.monthlySalary, effectiveFrom: monthOf(created.teacher.joinedOn), reason: "Joining salary", actorId: user.id });
  }
}

async function assertWeightsFitWeek(weights: { name: string; weightage: number }[]) {
  const [config, periods] = await Promise.all([
    prisma.schoolConfig.findUnique({ where: { id: "school" } }),
    prisma.period.findMany(),
  ]);
  const cap = weekCapacity(parseWeekdays(config?.weekdays).length, periods.filter((p) => !p.isBreak).length);
  if (cap <= 0) throw new Error("Set school days and teaching periods first. There is no week to fill.");
  const sum = weights.reduce((n, row) => n + row.weightage, 0);
  for (const row of weights) {
    if (row.weightage > cap) {
      throw new Error(
        `${row.name} is ${row.weightage} periods. This week only has ${cap}. A subject cannot be larger than the week.`
      );
    }
  }
  if (sum > cap) {
    throw new Error(`These subjects add up to ${sum} periods. This week only has ${cap}. Reduce weightage until the sum fits.`);
  }
  return cap;
}

async function catalogTeacherOffers(
  raw?: { subjectName?: string; subjectCode?: string; classId: string }[]
) {
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const catalog = parseSubjectCatalog(config?.subjectCatalog);
  const offers = (raw || []).filter((row) => row.classId && (row.subjectName || row.subjectCode));
  const classIds = [...new Set(offers.map((row) => row.classId))];
  const classes = classIds.length
    ? await prisma.class.findMany({
        where: { id: { in: classIds } },
        include: { subjects: true },
      })
    : [];
  const resolved: { subjectName: string; classId: string; subjectId: string }[] = [];
  for (const row of offers) {
    const matched = matchCatalogEntry(catalog, {
      code: row.subjectCode || row.subjectName,
      name: row.subjectName,
    });
    if (!matched) {
      throw new Error(`${row.subjectName || row.subjectCode} is not in the school subject catalog.`);
    }
    const klass = classes.find((item) => item.id === row.classId);
    if (!klass) throw new Error("Class required");
    const planned = matchClassSubject(klass.subjects, { code: matched.code, subjectName: matched.name });
    if (!planned) {
      const label = `${klass.name}-${klass.section}`;
      throw new Error(
        `${matched.name} is not part of ${label}'s class curriculum. Add it to the class plan first.`
      );
    }
    resolved.push({ subjectName: planned.name, classId: row.classId, subjectId: planned.id });
  }
  return resolved;
}

async function assignSubjectTeachers(
  teacherId: string,
  offers: { subjectId: string }[]
) {
  for (const offer of offers) {
    await prisma.subject.update({ where: { id: offer.subjectId }, data: { teacherId } });
  }
}

export async function createClassCore(
  user: AccessUser,
  input: {
    name: string;
    section?: string;
    teacherId?: string;
    subjects?: { code?: string; name: string; weightage: number }[];
  }
) {
  need(user, "people.edit", "school.edit");
  const name = input.name.trim();
  const section = (input.section || "A").trim().toUpperCase();
  if (!name) throw new Error("Class and section required");
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const catalog = parseSubjectCatalog(config?.subjectCatalog);
  const weights = (input.subjects || [])
    .map((s) => {
      const subjectName = s.name.trim();
      if (!subjectName && !s.code) return null;
      const matched = matchCatalogEntry(catalog, { code: s.code, name: subjectName });
      if (!matched) {
        throw new Error(`${s.code || subjectName} is not in the school subject catalog.`);
      }
      return {
        code: matched.code,
        name: matched.name,
        weightage: Math.max(0, Number(s.weightage) || 0),
      };
    })
    .filter((s): s is { code: string; name: string; weightage: number } => Boolean(s));
  if (weights.length) await assertWeightsFitWeek(weights);
  const existingClass = await prisma.class.findFirst({ where: { name, section } });
  const klass = existingClass
    ? await prisma.class.update({ where: { id: existingClass.id }, data: { archivedAt: null } })
    : await prisma.class.create({ data: { name, section } });
  const teacherId = (input.teacherId || "").trim();
  if (teacherId) {
    const teacher = await prisma.teacher.findUnique({ where: { id: teacherId }, select: { id: true } });
    if (teacher) {
      await prisma.teacherClass.upsert({
        where: { teacherId_classId: { teacherId, classId: klass.id } },
        update: { classTeacher: true },
        create: { teacherId, classId: klass.id, classTeacher: true },
      });
    }
  }
  if (weights.length) {
    await saveClassCurriculumCore(user, { classId: klass.id, subjects: weights });
    return;
  }
  const sibling = await prisma.class.findFirst({
    where: { name, id: { not: klass.id }, archivedAt: null },
    include: { subjects: true },
  });
  for (const row of sibling?.subjects || []) {
    const existing = await prisma.subject.findFirst({
      where: { classId: klass.id, OR: [{ code: row.code }, { name: row.name }] },
    });
    if (existing) continue;
    await prisma.subject.create({
      data: { classId: klass.id, code: row.code, name: row.name, weightage: row.weightage },
    });
  }
}

export async function updateClassCore(
  user: AccessUser,
  input: { classId?: string; name?: string; section?: string }
) {
  need(user, "people.edit", "school.edit");
  const classId = String(input.classId || "").trim();
  if (!classId) throw new Error("Class required");
  const klass = await prisma.class.findUnique({ where: { id: classId } });
  if (!klass || klass.archivedAt) throw new Error("Class not found");
  const name = String(input.name ?? klass.name).trim();
  const section = String(input.section ?? klass.section ?? "A").trim().toUpperCase();
  if (!name) throw new Error("Class and section required");
  const clash = await prisma.class.findFirst({
    where: { name, section, id: { not: classId } },
    select: { id: true, archivedAt: true },
  });
  if (clash) throw new Error(`${name}-${section} already exists`);
  await prisma.class.update({ where: { id: classId }, data: { name, section } });
}

export async function markAttendanceCore(
  user: AccessUser,
  input: { date: string; rows: { studentId: string; status: AttendanceStatus }[] }
) {
  need(user, "attendance.mark");
  const stamp = String(input.date || "").slice(0, 10);
  const todayLocal = ymd(new Date());
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (stamp > todayLocal && stamp > todayUtc) {
    throw new Error("Cannot mark a future date.");
  }
  const cal = await loadSchoolCalendar();
  const closed = closedReason(stamp, cal);
  if (closed) {
    throw new Error(
      /off$/i.test(closed) ? `${closed}. Attendance is not marked.` : `${closed} — school closed. Attendance is not marked.`
    );
  }
  const { assertAttendanceClasses } = await import("./class-attendance-cover");
  await assertAttendanceClasses(user, stamp, input.rows.map((row) => row.studentId));
  const day = new Date(input.date);
  day.setHours(0, 0, 0, 0);
  for (const row of input.rows) {
    await prisma.attendance.upsert({
      where: { studentId_date: { studentId: row.studentId, date: day } },
      update: { status: row.status, markedById: user.id },
      create: { studentId: row.studentId, date: day, status: row.status, markedById: user.id },
    });
  }
  if (stamp === todayLocal) {
    void notifyAbsentOnWhatsApp(input.rows.filter((row) => row.status === "ABSENT").map((row) => row.studentId), stamp);
  }
}

async function staffDaysOnStamp(kind: "teacher" | "staff", id: string, stamp: string) {
  const { from, to } = staffDayWindow(stamp);
  const rows = await runWithoutTenant(() =>
    kind === "teacher"
      ? prisma.staffDay.findMany({ where: { teacherId: id, date: { gte: from, lte: to } } })
      : prisma.staffDay.findMany({ where: { staffId: id, date: { gte: from, lte: to } } })
  );
  return rows.filter((row) => staffDayYmd(row.date) === stamp);
}

async function findStaffDayOnStamp(kind: "teacher" | "staff", id: string, stamp: string) {
  const rows = await staffDaysOnStamp(kind, id, stamp);
  return rows.find((row) => row.inAt) || rows[0] || null;
}

async function deleteStaffDaysOnStamp(kind: "teacher" | "staff", id: string, stamp: string) {
  const rows = await staffDaysOnStamp(kind, id, stamp);
  if (!rows.length) return;
  await prisma.staffDay.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
}

async function writeStaffDayOnStamp(
  kind: "teacher" | "staff",
  id: string,
  stamp: string,
  data: {
    status: AttendanceStatus;
    markedById: string;
    inAt: string;
    outAt: string;
    startTimeUsed: string;
    computedStatus: AttendanceStatus | null;
    remark?: string;
    inVia?: string;
    outVia?: string;
    geoJson?: string;
    outLogJson?: string;
    shiftMarksJson?: string;
  }
) {
  const instant = staffDayInstant(stamp);
  const orgId = currentTenantOrg() ?? null;
  const rows = await staffDaysOnStamp(kind, id, stamp);
  const keep = rows.find((row) => row.inAt) || rows[0];
  const extras = rows.filter((row) => row.id !== keep?.id).map((row) => row.id);
  if (extras.length) {
    await runWithoutTenant(() => prisma.staffDay.deleteMany({ where: { id: { in: extras } } }));
  }
  if (keep) {
    await runWithoutTenant(() =>
      prisma.staffDay.update({
        where: { id: keep.id },
        data: { ...data, orgId: orgId ?? keep.orgId },
      })
    );
    return;
  }
  if (kind === "teacher") {
    await prisma.staffDay.create({ data: { teacherId: id, date: instant, orgId, ...data } });
  } else {
    await prisma.staffDay.create({ data: { staffId: id, date: instant, orgId, ...data } });
  }
}

/**
 * Today's staff attendance for a teacher also drives the day's routine: absent / leave puts their
 * periods into "needs cover", present again takes them (and any class attendance hand-over) back.
 * Never blocks the attendance save.
 */
async function syncTeacherDayFromStaffMark(authorId: string, kind: "teacher" | "staff", id: string, stamp: string, out: boolean) {
  if (stamp !== staffDayYmd(new Date())) return;
  try {
    const teacherId =
      kind === "teacher" ? id : (await prisma.teacher.findFirst({ where: { staffMemberId: id }, select: { id: true } }))?.id;
    if (!teacherId) return;
    const { syncTeacherOutFromStaffDay } = await import("./timetable-day");
    await syncTeacherOutFromStaffDay(authorId, teacherId, stamp, out);
  } catch (error) {
    console.error("[staff-attendance] could not update the day's routine", error);
  }
}

type OfficeShiftRow = { shiftId: string; status: string; inAt?: string; outAt?: string; seenInAt?: string };

/** The office's marks put on each shift of a two-shift day. Returns the day unchanged where staff checked in themselves meanwhile. */
function officeShiftMarks(
  before: ShiftMark[],
  row: { status: AttendanceStatus; inAt?: string; outAt?: string; seenInAt?: string; shifts?: OfficeShiftRow[] },
  savedOut: string
) {
  if (Array.isArray(row.shifts)) {
    return before.map((mark) => {
      const next = row.shifts!.find((s) => s.shiftId === mark.shiftId);
      if (!next || (mark.inAt && mark.via && (next.seenInAt ?? "") !== mark.inAt)) return mark;
      if (next.status === "ABSENT") return { ...mark, status: "ABSENT" as const, inAt: "", outAt: "", via: undefined };
      const inAt = normalizeHHmm(next.inAt || "") || mark.inAt;
      const outAt = next.outAt === undefined ? mark.outAt : normalizeHHmm(next.outAt);
      const status = classifyFromIn(inAt, mark.startTime, mark.graceMinutes)?.status ?? (next.status === "LATE" ? ("LATE" as const) : ("PRESENT" as const));
      return { ...mark, status, inAt, outAt };
    });
  }
  // An app that only knows one mark for the day.
  const seen = before.find((m) => m.inAt);
  if (seen?.via && (row.seenInAt ?? "") !== seen.inAt) return before;
  if (row.status === "ABSENT") return before.map((m) => ({ ...m, status: "ABSENT" as const, inAt: "", outAt: "", via: undefined }));
  const inAt = normalizeHHmm(row.inAt || "");
  const outAt = normalizeHHmm(row.outAt || "");
  let marks = before;
  if (inAt && inAt !== seen?.inAt) {
    if (seen) marks = before.map((m) => (m === seen ? { ...m, inAt, status: classifyFromIn(inAt, m.startTime, m.graceMinutes)?.status ?? "PRESENT" } : m));
    else marks = tapShift(before.map((m) => ({ ...m, status: "" as const, outAt: "" })), inAt).marks;
  } else if (!inAt && !marks.some((m) => m.status && m.status !== "ABSENT")) {
    marks = marks.map((m, i) => (i === 0 ? { ...m, status: row.status === "LATE" ? ("LATE" as const) : ("PRESENT" as const) } : m));
  }
  return outAt && outAt !== savedOut ? tapShift(marks, outAt, "", true).marks : marks;
}

export async function markStaffAttendanceCore(
  user: AccessUser,
  input: {
    date: string;
    rows: {
      kind: "teacher" | "staff";
      id: string;
      status: AttendanceStatus;
      inAt?: string;
      outAt?: string;
      clear?: boolean;
      /** The in time the office screen showed when it loaded. Missing on older apps. */
      seenInAt?: string;
      /** People with two shifts: a mark per shift. Shifts left out stay as they are. */
      shifts?: OfficeShiftRow[];
    }[];
  }
) {
  need(user, "staff.edit", "staff.attendance");
  const stamp = String(input.date || "").slice(0, 10);
  if (stamp > staffDayYmd(new Date())) {
    throw new Error("Cannot mark a future date.");
  }
  const cal = await loadSchoolCalendar();
  const closed = closedReason(stamp, cal);
  if (closed) {
    throw new Error(
      /off$/i.test(closed) ? `${closed}. Attendance is not marked.` : `${closed} — school closed. Attendance is not marked.`
    );
  }
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const rules = parsePayrollRules(config?.payrollJson);
  const spans = await loadShiftSpans(input.rows.map((row) => personKey(row.kind, row.id)));
  const written: { kind: "teacher" | "staff"; id: string; date: string; status: AttendanceStatus; inAt: string }[] = [];
  for (const row of input.rows) {
    if (row.clear) {
      await deleteStaffDaysOnStamp(row.kind, row.id, stamp);
      written.push({ kind: row.kind, id: row.id, date: stamp, status: "ABSENT", inAt: "" });
      await syncTeacherDayFromStaffMark(user.id, row.kind, row.id, stamp, false);
      continue;
    }
    let inAt = row.inAt;
    let outAt = row.outAt;
    const existing = await findStaffDayOnStamp(row.kind, row.id, stamp);
    const parts = shiftsOn(spans.get(personKey(row.kind, row.id)), stamp);
    if (parts.length > 1 && row.status !== "LEAVE") {
      const before = savedShiftMarks(parts, existing);
      const marks = officeShiftMarks(before, row, existing?.outAt || "");
      const same = JSON.stringify(marks) === JSON.stringify(before);
      // The office changed a shift's mark: that decides the day again, over an earlier hand correction.
      const next = shiftDayData(marks, same ? existing : null);
      await writeStaffDayOnStamp(row.kind, row.id, stamp, {
        ...next,
        markedById: user.id,
        outLogJson: next.outAt && next.outAt !== (existing?.outAt || "") ? withOut(existing?.outLogJson, next.outAt, "office") : existing?.outLogJson || "",
      });
      written.push({ kind: row.kind, id: row.id, date: stamp, status: next.status, inAt: next.inAt });
      await syncTeacherDayFromStaffMark(user.id, row.kind, row.id, stamp, next.status === "ABSENT" || next.status === "LEAVE");
      continue;
    }
    if (existing?.inAt && existing.inVia && (row.seenInAt ?? "") !== existing.inAt) {
      // They checked in themselves (location / beacon / QR) after this screen loaded: keep it.
      written.push({ kind: row.kind, id: row.id, date: stamp, status: existing.status, inAt: existing.inAt });
      continue;
    }
    if (row.status === "ABSENT") {
      inAt = "";
      outAt = "";
    } else if (row.status !== "LEAVE" && !String(row.inAt || "").trim()) {
      // "Save the day" with no time typed: keep the time staff marked themselves (QR / location).
      if (existing?.inAt) {
        inAt = existing.inAt;
        if (!String(row.outAt || "").trim()) outAt = existing.outAt;
      }
    }
    const next = classifyStaffDay(row.status, inAt, outAt, rulesOn(rules, spans, row, stamp));
    // A changed out time from the office is one more out of the day.
    const outLogJson = !next.outAt
      ? ""
      : next.outAt !== (existing?.outAt || "")
        ? withOut(existing?.outLogJson, next.outAt, "office")
        : existing?.outLogJson || "";
    await writeStaffDayOnStamp(row.kind, row.id, stamp, {
      outLogJson,
      shiftMarksJson: "",
      status: next.status,
      markedById: user.id,
      inAt: next.inAt,
      outAt: next.outAt,
      startTimeUsed: next.startTimeUsed,
      computedStatus: next.computedStatus,
    });
    written.push({ kind: row.kind, id: row.id, date: stamp, status: next.status, inAt: next.inAt });
    await syncTeacherDayFromStaffMark(user.id, row.kind, row.id, stamp, next.status === "ABSENT" || next.status === "LEAVE");
  }
  return { days: written };
}

export async function generateStaffAttendanceQrCore(user: AccessUser) {
  const self = await resolveStaffAttendanceSelf(user);
  if (!self) throw new Error("No staff profile is linked to this account.");
  await (await import("./staff-attendance-setup")).assertQrAttendanceOn();
  const stamp = staffDayYmd(new Date());
  const token = randomUUID().replace(/-/g, "");
  const expiresAt = Date.now() + STAFF_ATTENDANCE_QR_TTL_MS;
  staffAttendanceQrTokens.set(token, { ...self, expiresAt });
  const qrText = staffAttendanceQrPayload(token);
  const todayRows = await staffDaysOnStamp(self.kind, self.id, staffDayYmd(new Date())).catch(() => []);
  const checkedInAt = todayRows.find((row) => row.inAt)?.inAt || "";
  const checkedOutAt = todayRows.find((row) => row.inAt)?.outAt || "";
  const qrDataUrl = await QRCode.toDataURL(qrText, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 560,
    color: { dark: "#102a43", light: "#ffffff" },
  });
  return {
    token,
    qrText,
    qrDataUrl,
    expiresAt: new Date(expiresAt).toISOString(),
    ttlSeconds: Math.floor(STAFF_ATTENDANCE_QR_TTL_MS / 1000),
    checkedInAt,
    checkedOutAt,
    person: {
      kind: self.kind,
      id: self.id,
      name: self.name,
      employeeId: self.employeeId,
    },
  };
}

export async function scanStaffAttendanceQrCore(user: AccessUser, input: { code: string }) {
  need(user, "staff.edit", "staff.attendance");
  await (await import("./staff-attendance-setup")).assertQrAttendanceOn();
  const token = staffAttendanceTokenFromCode(String(input.code || ""));
  if (!token) throw new Error("Scan a staff attendance QR.");
  const ticket = staffAttendanceQrTokens.get(token);
  if (!ticket) throw new Error("This staff attendance QR is not valid.");
  if ((ticket.orgId || null) !== (user.orgId || null)) throw new Error("This QR is for another school.");
  if (ticket.usedAt) throw new Error("This staff attendance QR was already used.");
  if (ticket.expiresAt < Date.now()) {
    staffAttendanceQrTokens.delete(token);
    throw new Error("This staff attendance QR has expired.");
  }

  const result = await stampStaffInOut(ticket, user.id, "qr", "Marked by attendance QR scan.");
  ticket.usedAt = Date.now();
  staffAttendanceQrTokens.set(token, ticket);
  return result;
}

type StaffPerson = { kind: "teacher" | "staff"; id: string; name: string; employeeId: string };

function withOut(raw: string | null | undefined, at: string, via: string) {
  return JSON.stringify([...parseOutLog(raw), { at, via }].slice(-20));
}
type StaffFix = { lat: number; lng: number; acc: number; m: number } | { rssi: number };

function mergeGeo(raw: string | null | undefined, side: "in" | "out", fix?: StaffFix) {
  let prev: Record<string, unknown> = {};
  try {
    prev = raw ? JSON.parse(raw) : {};
  } catch {
    prev = {};
  }
  if (fix) prev[side] = fix;
  else delete prev[side];
  return Object.keys(prev).length ? JSON.stringify(prev) : "";
}

/**
 * Today's in / out for one person: the first mark of the day is the entry, any later one (10+ minutes on)
 * is the exit, and the last exit wins. Shared by the QR desk and "Mark here" by location.
 */
async function stampStaffInOut(
  person: StaffPerson,
  markerId: string,
  via: "qr" | "location" | "beacon",
  remark: string,
  fix?: StaffFix
) {
  const stamp = staffDayYmd(new Date());
  const cal = await loadSchoolCalendar();
  const closed = closedReason(stamp, cal);
  if (closed) {
    throw new Error(
      /off$/i.test(closed) ? `${closed}. Attendance is not marked.` : `${closed} — school closed. Attendance is not marked.`
    );
  }

  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const rules = parsePayrollRules(config?.payrollJson);
  const inAt = currentSchoolTime();
  const existing = await findStaffDayOnStamp(person.kind, person.id, stamp);
  const who = { kind: person.kind, id: person.id, name: person.name, employeeId: person.employeeId };
  const spans = await loadShiftSpans([personKey(person.kind, person.id)]);
  const parts = shiftsOn(spans.get(personKey(person.kind, person.id)), stamp);
  if (parts.length > 1) {
    const { kind, index, marks } = tapShift(savedShiftMarks(parts, existing), inAt, via);
    const next = shiftDayData(marks, existing);
    const isOut = kind === "out";
    const firstIn = !isOut && !existing?.inAt;
    await writeStaffDayOnStamp(person.kind, person.id, stamp, {
      ...next,
      markedById: isOut ? existing?.markedById || markerId : markerId,
      ...(isOut ? { outVia: via, outLogJson: withOut(existing?.outLogJson, inAt, via) } : { outVia: "" }),
      ...(firstIn ? { inVia: via, remark, outLogJson: "" } : {}),
      ...(isOut || firstIn ? { geoJson: mergeGeo(firstIn ? "" : existing?.geoJson, isOut ? "out" : "in", fix) } : {}),
    });
    if (!isOut) await syncTeacherDayFromStaffMark(markerId, person.kind, person.id, stamp, false);
    const mark = marks[index];
    return { person: who, date: stamp, status: mark.status, inAt: mark.inAt || mark.startTime, outAt: isOut ? inAt : "", checkedOut: isOut, shift: mark.name };
  }
  if (existing && staffAttendanceInMark(existing)) {
    // Already in: any later mark is an out (no minimum gap). The last one of the day wins; entry never changes.
    await writeStaffDayOnStamp(person.kind, person.id, stamp, {
      status: existing.status,
      markedById: existing.markedById || markerId,
      inAt: existing.inAt,
      outAt: inAt,
      startTimeUsed: existing.startTimeUsed,
      computedStatus: existing.computedStatus,
      outVia: via,
      geoJson: mergeGeo(existing.geoJson, "out", fix),
      outLogJson: withOut(existing.outLogJson, inAt, via),
    });
    return { person: who, date: stamp, status: existing.status, inAt: existing.inAt, outAt: inAt, checkedOut: true };
  }
  const preservedInAt = earliestStaffInAt(existing?.inAt, inAt) || inAt;
  const next = classifyStaffDay("PRESENT", preservedInAt, "", rulesOn(rules, spans, person, stamp));
  await writeStaffDayOnStamp(person.kind, person.id, stamp, {
    status: next.status,
    markedById: markerId,
    inAt: next.inAt,
    outAt: next.outAt,
    startTimeUsed: next.startTimeUsed,
    computedStatus: next.computedStatus,
    remark,
    inVia: via,
    outVia: "",
    geoJson: mergeGeo("", "in", fix),
    outLogJson: "",
    shiftMarksJson: "",
  });
  await syncTeacherDayFromStaffMark(markerId, person.kind, person.id, stamp, false);
  return { person: who, date: stamp, status: next.status, inAt: next.inAt, outAt: "", checkedOut: false };
}

/** "Mark here": staff mark their own in / out from their phone when it is at school. */
export async function markStaffAttendanceHereCore(
  user: AccessUser,
  input: {
    lat?: number;
    lng?: number;
    accuracy?: number;
    mocked?: boolean;
    earlyReason?: string;
    beacon?: import("./staff-attendance-setup").BeaconHit | null;
  }
) {
  const self = await resolveStaffAttendanceSelf(user);
  if (!self) throw new Error("No staff profile is linked to this account.");
  const { loadStaffAttendanceSetup, checkSelfMark, assertBeaconCode } = await import("./staff-attendance-setup");
  const setup = await loadStaffAttendanceSetup();
  const { via, fix } = checkSelfMark(setup, input);
  if (via === "beacon" && setup.beaconSecure) await assertBeaconCode(input.beacon ?? undefined);
  const remark = via === "beacon" ? "Marked by the school beacon." : "Marked by location at school.";
  const result = await stampStaffInOut(self, user.id, via, remark, fix);
  const reason = String(input.earlyReason || "").trim().slice(0, 120);
  const early = result.checkedOut && reason ? await leftEarly(user, self, result.date, result.outAt, reason) : null;
  return "m" in fix ? { ...result, via, meters: fix.m, accuracy: fix.acc, early } : { ...result, via, rssi: fix.rssi, early };
}

/**
 * "My attendance": one month of the signed-in staff member's own days, newest first, with a summary.
 * Same record the office sees (in / out, how it was marked, late, left early, leave, closed days).
 */
export async function myAttendanceMonthCore(user: AccessUser, input: { month?: string }) {
  const self = await resolveStaffAttendanceSelf(user);
  if (!self) throw new Error("No staff profile is linked to this account.");
  const today = staffDayYmd(new Date());
  const month = /^\d{4}-\d{2}$/.test(String(input.month || "")) ? String(input.month) : today.slice(0, 7);
  if (month > today.slice(0, 7)) throw new Error("That month has not started yet.");
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = `${month}-01`;
  const last = `${month}-${String(lastDay).padStart(2, "0")}`;
  const where = self.kind === "teacher" ? { teacherId: self.id } : { staffId: self.id };
  const rows = await prisma.staffDay.findMany({
    where: { ...where, date: { gte: staffDayWindow(first).from, lte: staffDayWindow(last).to } },
  });
  const byDate = collapseStaffDaysByDate(rows);
  const leaves = await prisma.leaveRequest.findMany({
    where: { ...where, status: "ACTIVE", from: { lte: last }, to: { gte: first } },
    include: { type: { select: { name: true } } },
  });
  const leaveOn = (date: string) => leaves.find((l) => l.from.slice(0, 10) <= date && l.to.slice(0, 10) >= date);
  const cal = await loadSchoolCalendar();
  const { minutesLate } = await import("./payroll");
  // Phone school-day breaks (teachers' phones), per date.
  const { phoneBreaks } = await import("./school-day");
  const events = await prisma.staffPhoneEvent.findMany({
    where: { userId: user.id, date: { gte: first, lte: last } },
    orderBy: { at: "asc" },
  });
  const eventsOn = new Map<string, typeof events>();
  for (const e of events) eventsOn.set(e.date, [...(eventsOn.get(e.date) || []), e]);
  const istTime = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "";
  const breaksOn = (date: string) =>
    phoneBreaks(eventsOn.get(date) || []).map((b) => ({ from: istTime(b.from), to: istTime(b.to), reason: b.reason, minutes: b.minutes }));
  const span = (a: string, b: string) => {
    const t = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
    return a && b ? Math.max(0, t(b) - t(a)) : 0;
  };

  type Day = {
    date: string;
    status: "PRESENT" | "LATE" | "HALF_DAY" | "ABSENT" | "LEAVE" | "OFF" | "NONE";
    inAt: string;
    outAt: string;
    inVia: string;
    outVia: string;
    minutes: number;
    lateMin: number;
    early: string;
    note: string;
    outs: { at: string; via: string }[];
    breaks: { from: string; to: string; reason: string; minutes: number }[];
  };
  const days: Day[] = [];
  for (let d = lastDay; d >= 1; d -= 1) {
    const date = `${month}-${String(d).padStart(2, "0")}`;
    if (date > today) continue;
    const row = byDate.get(date);
    const leave = leaveOn(date);
    const off = closedReason(date, cal);
    if (!row && !leave && off) {
      days.push({ date, status: "OFF", inAt: "", outAt: "", inVia: "", outVia: "", minutes: 0, lateMin: 0, early: "", note: off, outs: [], breaks: breaksOn(date) });
      continue;
    }
    const inAt = row?.inAt || "";
    const outAt = row?.outAt || "";
    const late = row && (row.status === "LATE" || row.computedStatus === "LATE") ? minutesLate(inAt, row.startTimeUsed || "") : 0;
    const marks = parseShiftMarks(row?.shiftMarksJson);
    const remark = row?.remark || "";
    const early = remark.startsWith("Left early") ? remark.split("·").slice(1).join("·").trim() : "";
    const status: Day["status"] = row ? (settleShiftDay({ status: row.status, computedStatus: row.computedStatus, shiftMarks: marks }, date < today).status as Day["status"]) : leave ? "LEAVE" : "NONE";
    days.push({
      date,
      status,
      inAt,
      outAt,
      inVia: row?.inVia || "",
      outVia: row?.outVia || "",
      minutes: marks.length ? shiftMinutes(marks) : span(inAt, outAt),
      lateMin: marks.length ? marks.reduce((sum, m) => sum + (m.status === "LATE" ? lateMinutes(m.inAt, m.startTime) : 0), 0) : late,
      early,
      note: status === "LEAVE" ? leave?.type.name || "Leave" : early || remark.startsWith("Marked by") ? "" : remark,
      outs: parseOutLog(row?.outLogJson),
      breaks: breaksOn(date),
    });
  }
  const worked = days.filter((d) => d.minutes > 0);
  return {
    month,
    days,
    summary: {
      present: days.filter((d) => d.status === "PRESENT" || d.status === "LATE" || d.status === "HALF_DAY").length,
      late: days.filter((d) => d.lateMin > 0 || d.status === "LATE").length,
      early: days.filter((d) => d.early).length,
      leave: days.filter((d) => d.status === "LEAVE").length,
      absent: days.filter((d) => d.status === "ABSENT").length,
      avgMinutes: worked.length ? Math.round(worked.reduce((t, d) => t + d.minutes, 0) / worked.length) : 0,
      breakMinutes: days.reduce((t, d) => t + d.breaks.reduce((n, b) => n + b.minutes, 0), 0),
    },
  };
}

/**
 * Marked out before the school day was over, with a reason: noted on the day, the rest of their periods
 * go to "needs cover", and the office is told. Pay is not touched (the office decides half day / leave).
 */
async function leftEarly(user: AccessUser, self: StaffPerson, stamp: string, outAt: string, reason: string) {
  const row = await findStaffDayOnStamp(self.kind, self.id, stamp);
  if (row) await prisma.staffDay.update({ where: { id: row.id }, data: { remark: `Left early ${outAt} · ${reason}` } });
  const teacherId =
    self.kind === "teacher" ? self.id : (await prisma.teacher.findFirst({ where: { staffMemberId: self.id }, select: { id: true } }))?.id;
  let periods = 0;
  if (teacherId) {
    try {
      const { openTeacherPeriodsFrom, LEFT_EARLY_NOTE } = await import("./timetable-day");
      periods = await openTeacherPeriodsFrom(user.id, teacherId, stamp, outAt, `${LEFT_EARLY_NOTE}: ${reason}`);
    } catch (error) {
      console.error("[staff-attendance] could not open periods for cover", error);
    }
  }
  try {
    const office = await prisma.user.findMany({
      where: {
        role: {
          portal: "OFFICE",
          OR: [{ slug: "ADMIN" }, { grants: { some: { permission: { in: ["staff.attendance", "staff.edit", "timetable.edit"] } } } }],
        },
      },
      select: { id: true },
    });
    const userIds = office.map((u) => u.id).filter((id) => id !== user.id);
    if (userIds.length) {
      const title = `${self.name} left early at ${outAt}`;
      const body = periods
        ? `${reason}. ${periods} period${periods === 1 ? "" : "s"} today need cover.`
        : `${reason}.`;
      const notice = await prisma.notice.create({
        data: {
          eventKey: `LEFT_EARLY:${self.kind}:${self.id}:${stamp}:${outAt}`,
          title,
          body,
          kind: "OFFICE",
          priority: "ACTION",
          authorId: user.id,
          recipients: { create: userIds.map((userId) => ({ userId })) },
        },
      });
      const { notifyNoticeRecipients } = await import("./push");
      void notifyNoticeRecipients({ noticeId: notice.id, title, body, userIds }).catch(() => undefined);
    }
  } catch (error) {
    console.error("[staff-attendance] could not tell the office", error);
  }
  return { reason, periods };
}

function classifyStaffDay(
  rawStatus: AttendanceStatus,
  inAtRaw: string | undefined,
  outAtRaw: string | undefined,
  rules: PayrollRules
) {
  const inAt = normalizeHHmm(inAtRaw || "");
  const outAt = normalizeHHmm(outAtRaw || "");
  if (rawStatus === "LEAVE" || rawStatus === "ABSENT") {
    return { status: rawStatus, inAt, outAt, startTimeUsed: "", computedStatus: null as AttendanceStatus | null };
  }
  if (inAt) {
    const hit = classifyFromIn(inAt, rules.startTime, rules.graceMinutes);
    if (hit) {
      return {
        status: hit.status as AttendanceStatus,
        inAt,
        outAt,
        startTimeUsed: hit.startTimeUsed,
        computedStatus: hit.status as AttendanceStatus,
      };
    }
  }
  return {
    status: rawStatus,
    inAt,
    outAt,
    startTimeUsed: "",
    computedStatus: null as AttendanceStatus | null,
  };
}

const STAFF_MARKS = new Set<AttendanceStatus>(["PRESENT", "ABSENT", "LATE", "LEAVE", "HALF_DAY"]);

export async function correctStaffAttendanceCore(
  user: AccessUser,
  input: {
    kind: "teacher" | "staff";
    id: string;
    date: string;
    status: AttendanceStatus;
    reason: string;
    unlockApproved?: boolean;
  }
) {
  need(user, "staff.edit", "staff.attendance");
  const stamp = String(input.date || "").slice(0, 10);
  if (stamp > staffDayYmd(new Date())) throw new Error("Cannot mark a future date.");
  const status = STAFF_MARKS.has(input.status) ? input.status : null;
  if (!status) throw new Error("Pick a valid attendance status.");
  const reason = String(input.reason || "").trim();
  const cal = await loadSchoolCalendar();
  const closed = closedReason(stamp, cal);
  if (closed) {
    throw new Error(
      /off$/i.test(closed) ? `${closed}. Attendance is not marked.` : `${closed} — school closed. Attendance is not marked.`
    );
  }
  const key = personKey(input.kind, input.id);
  const month = stamp.slice(0, 7);
  const run = await prisma.staffPayrollRun.findUnique({ where: { personKey_month: { personKey: key, month } } });
  if (run && run.status !== "PENDING" && !can(user, "salary.approve")) {
    throw new Error("This month's salary is already approved. Ask someone who approves salaries to change it.");
  }
  if (run && run.status !== "PENDING" && !input.unlockApproved) {
    throw new Error("This month is already approved. Confirm to change attendance.");
  }
  if (run && run.status !== "PENDING" && (await hasLiveSalaryPayments(key, month))) {
    throw new Error("Salary payments are recorded for this month. Cancel them before changing attendance.");
  }
  const existing = await findStaffDayOnStamp(input.kind, input.id, stamp);
  const shiftMarks = parseShiftMarks(existing?.shiftMarksJson);
  const settled = existing && settleShiftDay({ status: existing.status, computedStatus: existing.computedStatus, shiftMarks }, stamp < staffDayYmd(new Date()));
  const fromStatus = (settled?.status || "") as AttendanceStatus | "";
  // The office says they did the whole day: shifts nobody marked count as worked.
  const wholeDay = Boolean(existing && fromStatus !== existing.status && (status === "PRESENT" || status === "LATE"));
  if (fromStatus && fromStatus !== status && !reason) {
    throw new Error("Add a reason for this attendance correction.");
  }
  const computedStatus =
    fromStatus === "LATE" && status === "PRESENT"
      ? AttendanceStatus.LATE
      : existing?.computedStatus ?? null;
  const auditReason =
    fromStatus === "LATE" && status === "PRESENT" && reason
      ? `LATE→PRESENT: ${reason}`
      : reason || "Attendance recorded.";
  const patch = {
    status,
    markedById: user.id,
    remark: reason || existing?.remark || "",
    computedStatus,
  };
  await writeStaffDayOnStamp(input.kind, input.id, stamp, {
    ...patch,
    inAt: existing?.inAt || "",
    outAt: existing?.outAt || "",
    startTimeUsed: existing?.startTimeUsed || "",
    ...(wholeDay ? { shiftMarksJson: JSON.stringify(shiftMarks.map((m) => (m.status ? m : { ...m, status: "PRESENT" }))) } : {}),
  });
  if (fromStatus !== status) {
    await syncTeacherDayFromStaffMark(user.id, input.kind, input.id, stamp, status === "ABSENT" || status === "LEAVE");
    await prisma.staffAttendanceAudit.create({
      data: {
        personKey: key,
        date: stamp,
        fromStatus: fromStatus || "UNMARKED",
        toStatus: status,
        reason: auditReason,
        actorId: user.id,
      },
    });
  }
  if (run && run.status !== "PENDING" && input.unlockApproved) {
    await prisma.staffPayrollRun.update({
      where: { id: run.id },
      data: { status: "PENDING", approvedAt: null, approvedById: null },
    });
  }
}

export async function saveStaffPayrollCore(
  user: AccessUser,
  input: {
    kind: "teacher" | "staff";
    id: string;
    month: string;
    status: "PENDING" | "APPROVED" | "PAID";
    salary: number;
    workingDays: number;
    payableDays: number;
    attendanceAdj: number;
    otherAdj?: number;
    finalAmount: number;
    snapshot?: Record<string, unknown>;
  }
) {
  need(user, "salary.approve");
  const month = String(input.month || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Pick a month.");
  const key = personKey(input.kind, input.id);
  const nextStatus =
    input.status === "PAID" ? PayrollStatus.PAID : input.status === "APPROVED" ? PayrollStatus.APPROVED : PayrollStatus.PENDING;
  const existing = await prisma.staffPayrollRun.findUnique({ where: { personKey_month: { personKey: key, month } } });
  if (existing && existing.status !== "PENDING" && nextStatus === "PENDING") {
    // allow saving pending after unlock via attendance correction, but never under recorded payments
    if (await hasLiveSalaryPayments(key, month)) {
      throw new Error("Salary payments are recorded for this month. Cancel them before reopening it.");
    }
  } else if (existing && existing.status === "APPROVED" && nextStatus === "APPROVED") {
    throw new Error("This payment is already approved.");
  } else if (existing && existing.status === "PAID") {
    throw new Error("This payment is already marked paid.");
  }
  await prisma.staffPayrollRun.upsert({
    where: { personKey_month: { personKey: key, month } },
    update: {
      status: nextStatus,
      salary: Math.round(input.salary),
      workingDays: Math.round(input.workingDays),
      payableDays: input.payableDays,
      attendanceAdj: Math.round(input.attendanceAdj),
      otherAdj: Math.round(input.otherAdj || 0),
      finalAmount: Math.round(input.finalAmount),
      snapshotJson: JSON.stringify(input.snapshot || {}),
      approvedAt: nextStatus === "PENDING" ? null : existing?.approvedAt || new Date(),
      approvedById: nextStatus === "PENDING" ? null : user.id,
    },
    create: {
      personKey: key,
      month,
      status: nextStatus,
      salary: Math.round(input.salary),
      workingDays: Math.round(input.workingDays),
      payableDays: input.payableDays,
      attendanceAdj: Math.round(input.attendanceAdj),
      otherAdj: Math.round(input.otherAdj || 0),
      finalAmount: Math.round(input.finalAmount),
      snapshotJson: JSON.stringify(input.snapshot || {}),
      approvedAt: nextStatus === "PENDING" ? null : new Date(),
      approvedById: nextStatus === "PENDING" ? null : user.id,
    },
  });
}

export async function createStaffMemberCore(
  user: AccessUser,
  input: {
    name: string;
    phone: string;
    roleId: string;
    joinedOn: string;
    password?: string;
    email?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    managerId?: string | null;
    monthlySalary?: number | string;
    /** "Class teacher of" (teacher roles only). */
    classIds?: string[];
    customValues?: Record<string, string>;
  }
): Promise<{ kind: "teacher" | "staff" | "parent"; id: string }> {
  need(user, "staff.edit");
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Enter their name");
  if (!isPersonName(name)) throw new Error("Name should be a real name, not numbers.");
  const phone = normalizeMobile(input.phone);
  if (!phone) throw new Error("Enter a 10-digit mobile number");
  if (!input.roleId) throw new Error("Pick a role");
  const joinedOn = requireJoinedOn(input.joinedOn);
  const place = placeFields(input);
  const role = await prisma.role.findUnique({ where: { id: input.roleId } });
  if (!role) throw new Error("Role missing");
  const email = (input.email || "").toLowerCase().trim();
  const password = (input.password || "").trim() || STAFF_FIRST_PASSWORD;
  if (email && role.portal === "STUDENT") {
    throw new Error("Add students from Students — they need a class.");
  }
  const title = role.name;
  const kind: StaffKind = role.portal === "OFFICE" ? "OFFICE" : role.portal === "TEACHER" ? "OTHER" : "SUPPORT";
  await assertPhoneFree(phone);
  const loginEmail = email || null;
  const taken = loginEmail ? await prisma.user.findFirst({ where: { email: loginEmail } }) : null;
  if (taken) throw new Error("That email is already in the school");
  const hash = await bcrypt.hash(password, 10);
  const managerId = await managerIdForNewUser(user, role, input.managerId);
  // Only people who approve salaries set the amount; others get the default and it is set later.
  const monthlySalary = parseMonthlySalary(can(user, "salary.approve") ? input.monthlySalary : undefined);
  const onboardingAnswers = (await staffOnboardingValues(input.customValues)) ?? {};
  if (role.portal === "TEACHER") {
    const classIds = await checkedClassTeacherPicks(input.classIds);
    const employeeId = await nextEmployeeId("T", user.orgId ?? null);
    const created = await prisma.user.create({
      data: {
        name,
        email: loginEmail,
        phone,
        password: hash,
        roleId: role.id,
        managerId,
        teacher: {
          create: {
            orgId: user.orgId ?? null,
            employeeId,
            joinedOn,
            monthlySalary,
            ...(String(input.customValues?.qualification || "").trim() ? { qualification: String(input.customValues?.qualification).trim().slice(0, 200) } : {}),
            ...place,
          },
        },
      },
      include: { teacher: true },
    });
    if (classIds.length && created.teacher) await setClassTeacherClasses(created.teacher.id, classIds);
    if (created.teacher) {
      await saveStaffAnswers(prisma, "teacher", created.teacher.id, { orgId: user.orgId ?? null, actorId: user.id, answers: onboardingAnswers });
      await recordSalary(prisma, "teacher", created.teacher.id, { orgId: user.orgId ?? null, amount: created.teacher.monthlySalary, effectiveFrom: monthOf(created.teacher.joinedOn), reason: "Joining salary", actorId: user.id });
    }
    return { kind: "teacher", id: created.teacher?.id || "" };
  } else if (role.portal === "PARENT") {
    const createdParent = await prisma.user.create({
      data: {
        name,
        email: loginEmail,
        phone,
        password: hash,
        roleId: role.id,
        parent: { create: { phone, ...place } },
      },
    });
    return { kind: "parent", id: createdParent.id };
  } else {
    const employeeId = await nextEmployeeId("S", user.orgId ?? null);
    const createdStaff = await prisma.user.create({
      data: {
        name,
        email: loginEmail,
        phone,
        password: hash,
        roleId: role.id,
        managerId,
        staffMember: { create: { orgId: user.orgId ?? null, name, title, phone, kind, employeeId, roleId: role.id, joinedOn, monthlySalary, ...place } },
      },
      include: { staffMember: true },
    });
    if (createdStaff.staffMember) {
      await saveStaffAnswers(prisma, "staff", createdStaff.staffMember.id, { orgId: user.orgId ?? null, actorId: user.id, answers: onboardingAnswers });
      await recordSalary(prisma, "staff", createdStaff.staffMember.id, { orgId: user.orgId ?? null, amount: createdStaff.staffMember.monthlySalary, effectiveFrom: monthOf(createdStaff.staffMember.joinedOn), reason: "Joining salary", actorId: user.id });
    }
    return { kind: "staff", id: createdStaff.staffMember?.id || "" };
  }
}

/** The staff onboarding form the school uses (its own, or the Anekio default). */
async function staffOnboardingFields() {
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { staffOnboardingFormJson: true } });
  return staffOnboardingFormFields(await configuredFormJson("staff", config?.staffOnboardingFormJson));
}

/**
 * The text answers to the staff onboarding form (core and the school's own fields, not files), "" for blank ones so an
 * edit can clear them. undefined when the caller sent no answers, so old clients don't wipe anything.
 */
async function staffOnboardingValues(values?: Record<string, string>) {
  if (!values || typeof values !== "object") return undefined;
  const fields = await staffOnboardingFields();
  const out: Record<string, string> = {};
  for (const field of fields) {
    if (field.type === "file") continue;
    if (field.builtin && field.id !== "department" && field.id !== "qualification") continue;
    out[field.id] = String(values[field.id] ?? "").trim().slice(0, 2000);
  }
  return out;
}

export async function setStaffOnboardingFileCore(
  user: AccessUser,
  input: { kind?: string; id?: string; fieldId?: string; path?: string }
) {
  need(user, "staff.edit");
  const kind = input.kind === "teacher" ? "teacher" : "staff";
  const id = String(input.id || "").trim();
  const fieldId = String(input.fieldId || "").trim();
  const path = String(input.path || "").replace(/^\/+/, "");
  const field = (await staffOnboardingFields()).find((row) => row.id === fieldId && row.type === "file" && !row.builtin);
  if (!field) throw new Error("That staff form field does not take a file.");
  if (!path.startsWith("private/") || !path.includes(`/staff/${kind}-${id}/documents/`)) throw new Error("Upload the file for this employee first.");
  const row =
    kind === "teacher"
      ? await prisma.teacher.findFirst({ where: { id }, select: { id: true, orgId: true } })
      : await prisma.staffMember.findFirst({ where: { id }, select: { id: true, orgId: true } });
  if (!row) throw new Error(kind === "teacher" ? "Teacher not found." : "Employee not found.");
  await saveStaffAnswers(prisma, kind, row.id, { orgId: row.orgId ?? null, actorId: user.id, answers: { [fieldId]: path } });
}

const NOTICE_PORTALS = ["PARENT", "TEACHER", "STUDENT", "OFFICE"] as const;

export async function publishNoticeCore(
  user: AccessUser,
  input: {
    title: string;
    body: string;
    audience: string[];
    classIds?: string[];
    allClasses?: boolean;
    kind?: string;
  }
) {
  need(user, "notices.publish");
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title) throw new Error("Give the notice a title");
  if (!body) throw new Error("Write the notice");
  const portals = [...new Set(input.audience)].filter((p): p is (typeof NOTICE_PORTALS)[number] =>
    NOTICE_PORTALS.includes(p as (typeof NOTICE_PORTALS)[number])
  );
  if (!portals.length) throw new Error("Pick who should see this");
  const classIds = input.allClasses ? [] : [...new Set((input.classIds || []).filter(Boolean))];
  if (!input.allClasses && !classIds.length) throw new Error("Pick a class, or All classes");
  const kind = storedNoticeKind(input.kind);
  const notice = await prisma.notice.create({
    data: {
      title,
      body,
      kind,
      priority: "INFO",
      authorId: user.id,
      audiences: { create: portals.map((portal) => ({ portal })) },
      classes: classIds.length ? { create: classIds.map((classId) => ({ classId })) } : undefined,
    },
  });
  void notifyNoticePublished({
    noticeId: notice.id,
    title,
    body,
    portals,
    classIds,
    authorId: user.id,
  }).catch(() => undefined);
}

export async function submitParentQueryCore(
  user: AccessUser,
  input: {
    studentId?: string;
    target?: string;
    subject?: string;
    message?: string;
  }
) {
  if (user.portal !== "PARENT") throw new Error("Only parents can send this.");
  const target = input.target === "teacher" ? "teacher" : "office";
  const subject = String(input.subject || "").trim();
  const message = String(input.message || "").trim();
  if (!subject) throw new Error("Add a short subject");
  if (!message) throw new Error("Write the query");

  const parent = await prisma.parent.findUnique({
    where: { userId: user.id },
    include: {
      students: {
        include: {
          class: {
            include: {
              teacherLinks: {
                where: { classTeacher: true, teacher: { archivedAt: null } },
                select: { teacher: { select: { user: { select: { name: true } } } } },
              },
            },
          },
        },
      },
    },
  });
  if (!parent?.students.length) throw new Error("No child is linked to this parent.");
  const child = parent.students.find((s) => s.id === input.studentId) || parent.students[0];
  const classLabel = `${child.class.name}-${child.class.section}`;
  const classTeacher = child.class.teacherLinks.map((link) => link.teacher.user.name).join(", ") || "Class teacher";
  const portals = target === "teacher" ? [Portal.TEACHER] : [Portal.OFFICE];
  const classIds = target === "teacher" ? [child.classId] : [];
  const title = target === "teacher" ? `Parent consult: ${subject}` : `Parent query: ${subject}`;
  const body =
    target === "teacher"
      ? `${child.name} · ${classLabel} · Parent: ${user.name}\nFor ${classTeacher}\n\n${message}`
      : `${child.name} · ${classLabel} · Parent: ${user.name}\n\n${message}`;

  const notice = await prisma.notice.create({
    data: {
      title,
      body,
      kind: "FEEDBACK",
      priority: "INFO",
      authorId: user.id,
      studentId: child.id,
      classes: classIds.length ? { create: classIds.map((classId) => ({ classId })) } : undefined,
      audiences: { create: portals.map((portal) => ({ portal })) },
    },
  });
  void notifyNoticePublished({
    noticeId: notice.id,
    title,
    body,
    portals,
    classIds,
    authorId: user.id,
  }).catch(() => undefined);
}

async function studentForParentQuery(notice: { studentId: string | null; body: string }) {
  if (notice.studentId) {
    return prisma.student.findUnique({
      where: { id: notice.studentId },
      include: { class: true, parent: { include: { user: true } } },
    });
  }
  const firstLine = notice.body.split("\n")[0] || "";
  const studentName = firstLine.split("·")[0]?.trim();
  if (!studentName) return null;
  return prisma.student.findFirst({
    where: { name: studentName },
    include: { class: true, parent: { include: { user: true } } },
  });
}

function cleanParentQuerySubject(title: string) {
  return title.replace(/^(Reply:|Parent (query|consult|reply):|Note ·)\s*/i, "").trim() || "General query";
}

function inboxStatusForBody(body: string) {
  const matches = [...body.matchAll(/Status:\s*(OPEN|WAITING|URGENT|CLOSED)/gi)];
  return matches.at(-1)?.[1]?.toUpperCase() || "OPEN";
}

async function activeParentThreadForReply(input: { originalId: string; studentId: string; subject: string }) {
  const rows = await prisma.notice.findMany({
    where: {
      kind: "FEEDBACK",
      studentId: input.studentId,
      title: {
        in: [`Parent query: ${input.subject}`, `Parent consult: ${input.subject}`],
      },
    },
    include: { audiences: true, classes: true },
    orderBy: { createdAt: "desc" },
  });
  return rows.find((row) => row.id === input.originalId && inboxStatusForBody(row.body) !== "CLOSED")
    || rows.find((row) => inboxStatusForBody(row.body) !== "CLOSED")
    || null;
}

function normalizeMentionName(value: string) {
  return String(value || "")
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9 .'-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function staffUsersMentionedIn(input: { authorId: string; internalNote: string; assignee: string }) {
  const candidates = await prisma.user.findMany({
    where: {
      id: { not: input.authorId },
      role: { portal: { in: [Portal.OFFICE, Portal.TEACHER] } },
    },
    select: { id: true, name: true },
  });
  const assignee = normalizeMentionName(input.assignee);
  const note = ` ${normalizeMentionName(input.internalNote)} `;
  const mentionText = ` ${String(input.internalNote || "")
    .toLowerCase()
    .replace(/[^@a-z0-9 .'-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
  const mentioned = candidates
    .filter((candidate) => {
      const fullName = normalizeMentionName(candidate.name);
      if (!fullName) return false;
      const firstName = fullName.split(" ")[0] || fullName;
      return (
        assignee === fullName ||
        assignee.startsWith(`${fullName} `) ||
        mentionText.includes(`@${fullName} `) ||
        note.includes(` ${fullName} `) ||
        (firstName.length >= 3 && mentionText.includes(`@${firstName} `))
      );
    })
    .map((candidate) => candidate.id);
  return [...new Set(mentioned)];
}

export async function replyParentQueryCore(
  user: AccessUser,
  input: {
    noticeId?: string;
    reply?: string;
    internalNote?: string;
    status?: string;
    assignee?: string;
  }
) {
  need(user, "inbox.manage");
  const noticeId = String(input.noticeId || "");
  const reply = String(input.reply || "").trim();
  const internalNote = String(input.internalNote || "").trim();
  const status = String(input.status || "OPEN").toUpperCase();
  const assignee = String(input.assignee || "").trim();
  if (!noticeId) throw new Error("Pick a query.");
  if (!reply && !internalNote && !assignee && status === "OPEN") throw new Error("Write a reply, note, assignment, or status.");
  const original = await prisma.notice.findUnique({
    where: { id: noticeId },
    include: { audiences: true, classes: true },
  });
  if (!original || original.kind !== "FEEDBACK") throw new Error("Parent query not found.");
  const student = await studentForParentQuery(original);
  if (!student?.parent?.userId) throw new Error("Could not find the parent for this query.");
  if (user.portal === Portal.PARENT) {
    if (student.parent.userId !== user.id) throw new Error("No access to this message.");
    if (!reply) throw new Error("Write a reply to send to the school.");
    const subject = cleanParentQuerySubject(original.title);
    const activeThread = await activeParentThreadForReply({ originalId: original.id, studentId: student.id, subject });
    const now = new Date();
    const parentReplyEvent = `\n\n--- inbox:${now.toISOString()} ---\nParent replied: ${reply}`;
    if (activeThread) {
      await Promise.all([
        prisma.notice.update({
          where: { id: activeThread.id },
          data: { body: `${activeThread.body}${parentReplyEvent}` },
        }),
        original.id !== activeThread.id
          ? prisma.notice.update({
              where: { id: original.id },
              data: { body: `${original.body}${parentReplyEvent}` },
            })
          : Promise.resolve(),
      ]);
      void notifyNoticePublished({
        noticeId: activeThread.id,
        title: activeThread.title,
        body: reply,
        portals: [Portal.OFFICE, Portal.TEACHER],
        classIds: activeThread.classes.map((row) => row.classId),
        authorId: user.id,
      }).catch(() => undefined);
      return;
    }
    throw new Error("This chat is closed. Raise a new query to start a new issue.");
  }
  const now = new Date();
  const timeline = [
    "",
    `--- inbox:${now.toISOString()} ---`,
    `Status: ${status}`,
    assignee ? `Assigned: ${assignee}` : "",
    internalNote ? `Internal note: ${internalNote}` : "",
    reply ? `Reply sent by ${user.name || user.roleName}: ${reply}` : "",
  ].filter(Boolean).join("\n");
  await prisma.notice.update({
    where: { id: original.id },
    data: {
      priority: status === "CLOSED" ? "DONE" : status === "URGENT" ? "ACTION" : original.priority,
      body: `${original.body}\n${timeline}`,
    },
  });
  if (internalNote || assignee) {
    const mentionedUserIds = await staffUsersMentionedIn({ authorId: user.id, internalNote, assignee });
    if (mentionedUserIds.length) {
      const subject = cleanParentQuerySubject(original.title);
      const body = [
        `${user.name || user.roleName} mentioned you in ${subject}.`,
        `${student.name} · ${student.class.name}-${student.class.section} · Parent: ${student.parent.user.name}`,
        internalNote || (assignee ? `Assigned: ${assignee}` : ""),
      ].filter(Boolean).join("\n\n");
      const mentionNotice = await prisma.notice.create({
        data: {
          title: `Mentioned in ${subject}`,
          body,
          kind: "FEEDBACK",
          priority: "ACTION",
          authorId: user.id,
          studentId: student.id,
          recipients: { create: mentionedUserIds.map((userId) => ({ userId })) },
        },
      });
      void notifyNoticeRecipients({
        noticeId: mentionNotice.id,
        title: mentionNotice.title,
        body,
        userIds: mentionedUserIds,
      }).catch(() => undefined);
    }
  }
  if (reply) {
    const title = `Reply: ${original.title.replace(/^Parent (query|consult):\s*/i, "")}`;
    const body = `${student.name} · ${student.class.name}-${student.class.section} · From: ${user.name || user.roleName}\n\n${reply}`;
    const parentReply = await prisma.notice.create({
      data: {
        title,
        body,
        kind: "FEEDBACK",
        priority: "INFO",
        authorId: user.id,
        studentId: student.id,
        audiences: { create: [{ portal: Portal.PARENT }] },
      },
    });
    void notifyNoticePublished({
      noticeId: parentReply.id,
      title,
      body,
      portals: [Portal.PARENT],
      classIds: [],
      authorId: user.id,
    }).catch(() => undefined);
  }
}

function keepSecret(next: string | undefined, current?: string | null) {
  if (next === undefined) return current || "";
  return next.trim() || current || "";
}

const WEBSITE_SLUG_TAKEN = "That website address is already used by another school. Choose a different one.";

async function websiteSlugAvailable(websiteSlug: string, currentConfigId?: string) {
  // A slug is globally unique, so this lookup must bypass the request's tenant scope.
  const owner = await runWithoutTenant(() => prisma.schoolConfig.findUnique({
    where: { websiteSlug },
    select: { id: true },
  }));
  return !owner || owner.id === currentConfigId;
}

function rethrowWebsiteSlugConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    const target = error.meta?.target;
    if (Array.isArray(target) && target.includes("websiteSlug")) throw new Error(WEBSITE_SLUG_TAKEN);
  }
  throw error;
}

export async function checkSchoolWebsiteSlugCore(user: AccessUser, input: { websiteSlug?: string }) {
  need(user, "admissions.manage");
  const websiteSlug = validateSchoolWebsiteSlug(input.websiteSlug || "");
  const existing = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { id: true } });
  return { slug: websiteSlug, available: await websiteSlugAvailable(websiteSlug, existing?.id) };
}

function cleanStringList(next: string | undefined, current: string | null | undefined, fallback: string[]) {
  const source = next === undefined ? current : next;
  try {
    const parsed = JSON.parse(source || "[]");
    if (Array.isArray(parsed)) {
      const values = parsed.map((item) => String(item || "").trim()).filter(Boolean).slice(0, 12);
      return JSON.stringify(values.length ? values : fallback);
    }
  } catch {
    const values = String(source || "").split(/\n|,/).map((item) => item.trim()).filter(Boolean).slice(0, 12);
    return JSON.stringify(values.length ? values : fallback);
  }
  return JSON.stringify(fallback);
}

export async function saveSchoolIdentityCore(
  user: AccessUser,
  input: {
    name?: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    phone?: string;
    email?: string;
    affiliation?: string;
    gstin?: string;
    pan?: string;
    sessionStart?: string;
    sessionEnd?: string;
    upiId?: string;
    bankName?: string;
    bankAccountName?: string;
    bankAccountNumber?: string;
    bankIfsc?: string;
    payGateway?: string;
    payTestMode?: boolean;
    razorpayKeyId?: string;
    razorpayKeySecret?: string;
    razorpayWebhookSecret?: string;
    cashfreeAppId?: string;
    cashfreeSecretKey?: string;
    billdeskMerchantId?: string;
    billdeskClientId?: string;
    billdeskSecret?: string;
    aisensyApiKey?: string;
    aisensyCampaign?: string;
    resendApiKey?: string;
    resendFromEmail?: string;
    signatory?: string;
    logoPath?: string;
    signPath?: string;
    stampPath?: string;
    invoiceStyle?: string;
    whatsappCommunityUrl?: string;
    admissionCharge?: number;
  }
) {
  need(user, "admissions.manage");
  const existing = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const schoolName = (input.name || existing?.name || "Anekio School").trim() || "Anekio School";
  const payGateway = (PAY_GATEWAYS.some((g) => g.id === input.payGateway)
    ? input.payGateway
    : existing?.payGateway || "NONE") as PayGateway;
  const community = (input.whatsappCommunityUrl || "").trim();
  const schoolAsset = (next: string | undefined, current?: string | null) => {
    if (next === undefined) return current || "";
    const value = next.trim();
    const allowed =
      value.startsWith("school/") ||
      value.startsWith("public/school/branding/") ||
      value.startsWith("private/school/branding/") ||
      /^public\/schools\/[^/]+\/branding\//.test(value) ||
      /^private\/schools\/[^/]+\/branding\//.test(value);
    if (value && !allowed) throw new Error("Invalid school asset.");
    return value;
  };
  const data = {
    name: schoolName,
    address: (input.address || "").trim(),
    city: (input.city || "").trim(),
    state: (input.state || "").trim(),
    pincode: (input.pincode || "").trim(),
    phone: (input.phone || "").trim(),
    email: (input.email || "").trim(),
    affiliation: (input.affiliation || "").trim(),
    gstin: (input.gstin || "").trim(),
    pan: (input.pan || "").trim(),
    sessionStart: (input.sessionStart || "").trim(),
    sessionEnd: (input.sessionEnd || "").trim(),
    upiId: (input.upiId || "").trim(),
    bankName: (input.bankName || "").trim(),
    bankAccountName: (input.bankAccountName || "").trim(),
    bankAccountNumber: (input.bankAccountNumber || "").trim(),
    bankIfsc: (input.bankIfsc || "").trim().toUpperCase(),
    payGateway,
    payTestMode: payGateway === "NONE" ? existing?.payTestMode ?? true : Boolean(input.payTestMode),
    razorpayKeyId: keepSecret(input.razorpayKeyId, existing?.razorpayKeyId),
    razorpayKeySecret: keepSecret(input.razorpayKeySecret, existing?.razorpayKeySecret),
    razorpayWebhookSecret: keepSecret(input.razorpayWebhookSecret, existing?.razorpayWebhookSecret),
    cashfreeAppId: keepSecret(input.cashfreeAppId, existing?.cashfreeAppId),
    cashfreeSecretKey: keepSecret(input.cashfreeSecretKey, existing?.cashfreeSecretKey),
    billdeskMerchantId: keepSecret(input.billdeskMerchantId, existing?.billdeskMerchantId),
    billdeskClientId: keepSecret(input.billdeskClientId, existing?.billdeskClientId),
    billdeskSecret: keepSecret(input.billdeskSecret, existing?.billdeskSecret),
    aisensyApiKey: keepSecret(input.aisensyApiKey, existing?.aisensyApiKey),
    aisensyCampaign: keepSecret(input.aisensyCampaign, existing?.aisensyCampaign) || "fee_reminder",
    resendApiKey: keepSecret(input.resendApiKey, existing?.resendApiKey),
    resendFromEmail: (input.resendFromEmail ?? existing?.resendFromEmail ?? "").trim(),
    signatory: (input.signatory || "").trim(),
    logoPath: schoolAsset(input.logoPath, existing?.logoPath),
    signPath: schoolAsset(input.signPath, existing?.signPath),
    stampPath: schoolAsset(input.stampPath, existing?.stampPath),
    invoiceStyle: ["classic", "compact", "formal"].includes(input.invoiceStyle || "")
      ? input.invoiceStyle!
      : existing?.invoiceStyle || "classic",
    whatsappCommunityUrl: community ? normalizeWhatsAppGroupUrl(community) : "",
    admissionCharge: Math.max(0, Math.round(Number(input.admissionCharge ?? existing?.admissionCharge ?? 0))),
  };
  if (data.sessionStart && data.sessionEnd && data.sessionEnd < data.sessionStart) {
    throw new Error("Session end must be after session start.");
  }
  if (existing) {
    await prisma.schoolConfig.update({ where: { id: existing.id }, data });
  } else {
    await prisma.schoolConfig.create({ data: { id: "school", weekdays: "[1,2,3,4,5,6]", subjectCatalog: "[]", ...data } });
  }
  if (data.sessionStart && data.sessionEnd) {
    await syncCurrentSessionDates(data.sessionStart, data.sessionEnd);
  }
}

export async function saveSchoolWebsiteCore(
  user: AccessUser,
  input: {
    websiteEnabled?: boolean;
    websiteSlug?: string;
    websiteTheme?: string;
    websiteHeroTitle?: string;
    websiteHeroSubtitle?: string;
    websiteAbout?: string;
    websiteHighlights?: string;
    websiteFacilities?: string;
    websiteGallery?: string;
    websiteAdmissionOpen?: boolean;
    websiteAdmissionNote?: string;
  }
) {
  need(user, "admissions.manage");
  const existing = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const schoolName = (existing?.name || "Anekio School").trim() || "Anekio School";
  const requestedWebsiteSlug = input.websiteSlug === undefined ? existing?.websiteSlug || "" : input.websiteSlug.trim();
  const websiteEnabled = input.websiteEnabled ?? existing?.websiteEnabled ?? false;
  if (websiteEnabled && !requestedWebsiteSlug) throw new Error("Enter a website address before enabling the school website.");
  const websiteSlug = requestedWebsiteSlug ? validateSchoolWebsiteSlug(requestedWebsiteSlug) : null;
  if (websiteSlug && !(await websiteSlugAvailable(websiteSlug, existing?.id))) throw new Error(WEBSITE_SLUG_TAKEN);

  const data = {
    websiteEnabled,
    websiteSlug,
    websiteTheme: ["blue", "green", "purple", "orange"].includes(input.websiteTheme || "")
      ? input.websiteTheme!
      : existing?.websiteTheme || "blue",
    websiteHeroTitle: input.websiteHeroTitle === undefined ? existing?.websiteHeroTitle || "" : input.websiteHeroTitle.trim().slice(0, 120),
    websiteHeroSubtitle: input.websiteHeroSubtitle === undefined ? existing?.websiteHeroSubtitle || "" : input.websiteHeroSubtitle.trim().slice(0, 260),
    websiteAbout: input.websiteAbout === undefined ? existing?.websiteAbout || "" : input.websiteAbout.trim().slice(0, 1200),
    websiteHighlights: cleanStringList(input.websiteHighlights, existing?.websiteHighlights, ["CBSE aligned learning", "Safe campus", "Smart parent updates", "Admissions open"]),
    websiteFacilities: cleanStringList(input.websiteFacilities, existing?.websiteFacilities, ["Digital classrooms", "Library", "Computer lab", "Sports", "Transport"]),
    websiteGallery: cleanStringList(input.websiteGallery, existing?.websiteGallery, []),
    websiteAdmissionOpen: input.websiteAdmissionOpen ?? existing?.websiteAdmissionOpen ?? true,
    websiteAdmissionNote: input.websiteAdmissionNote === undefined ? existing?.websiteAdmissionNote || "" : input.websiteAdmissionNote.trim().slice(0, 300),
  };

  try {
    if (existing) {
      await prisma.schoolConfig.update({ where: { id: existing.id }, data });
    } else {
      await prisma.schoolConfig.create({ data: { id: "school", name: schoolName, weekdays: "[1,2,3,4,5,6]", ...data } });
    }
  } catch (error) {
    rethrowWebsiteSlugConflict(error);
  }
  if (data.websiteSlug) await ensureVercelSchoolWebsiteDomain(data.websiteSlug, { enabled: data.websiteEnabled, logger: console });
  return { website: { enabled: data.websiteEnabled, slug: data.websiteSlug || "" } };
}

export async function saveAdmissionFormCore(user: AccessUser, input: { fields?: unknown }) {
  needSchoolScope(user, "admissions.manage");
  const fields = admissionFormJson(input.fields);
  await prisma.schoolConfig.upsert({
    where: { id: "school" },
    update: { admissionFormJson: fields },
    create: { id: "school", admissionFormJson: fields },
  });
}

export async function saveStaffOnboardingFormCore(user: AccessUser, input: { fields?: unknown }) {
  needSchoolScope(user, "school.edit");
  const fields = staffOnboardingFormJson(input.fields);
  await prisma.schoolConfig.upsert({
    where: { id: "school" },
    update: { staffOnboardingFormJson: fields },
    create: { id: "school", staffOnboardingFormJson: fields },
  });
}

export async function saveWebsiteFormCore(user: AccessUser, input: { fields?: unknown }) {
  needSchoolScope(user, "admissions.manage");
  const fields = websiteFormJson(applySchoolClassOptions(websiteFormFields(input.fields), await liveSchoolClassLabels(user.orgId)));
  await prisma.schoolConfig.upsert({
    where: { id: "school" },
    update: { websiteFormJson: fields },
    create: { id: "school", websiteFormJson: fields },
  });
}

/** Walk-in enquiries are leads, so they use the website enquiry form. */
export async function createAdmissionLeadCore(user: AccessUser, input: Record<string, unknown>) {
  needSchoolScope(user, "admissions.manage");
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const values = admissionLeadInput(await configuredFormJson("website", config?.websiteFormJson), input, await liveSchoolClassLabels(user.orgId));
  const actorName = user.name || "School office";
  const customSummary = values.fields
    .filter((field) => !field.builtin && values.customValues[field.id])
    .map((field) => `${field.label}: ${values.customValues[field.id]}`)
    .join("\n");
  const lead = await prisma.admissionLead.create({
    data: {
      studentName: values.studentName,
      guardianName: values.guardianName,
      phone: values.phone,
      email: values.email,
      classWanted: values.classWanted,
      billingStartPeriod: values.billingStartPeriod,
      message: values.message,
      customFieldsJson: JSON.stringify(values.customValues),
      source: "walk_in",
      ...(/^\d{4}-\d{2}-\d{2}$/.test(String(input.followUpAt || "")) ? { followUpAt: String(input.followUpAt), status: "FOLLOW_UP" } : {}),
      events: {
        create: {
          kind: "NEW",
          title: "Walk-in lead added",
          body: [values.classWanted ? `Class interested: ${values.classWanted}` : "", customSummary].filter(Boolean).join("\n"),
          actorName,
        },
      },
    },
  });
  return { leadId: lead.id };
}

export async function updateAdmissionLeadCore(
  user: AccessUser,
  input: {
    id?: string;
    studentName?: string;
    guardianName?: string;
    phone?: string;
    email?: string;
    classWanted?: string;
    message?: string;
    status?: string;
    followUpAt?: string;
    notes?: string;
    eventKind?: string;
    eventTitle?: string;
    eventBody?: string;
    remark?: string;
    disposition?: string;
  }
) {
  need(user, "admissions.manage");
  const id = String(input.id || "");
  if (!id) throw new Error("Lead missing.");
  const existing = await prisma.admissionLead.findUnique({ where: { id } });
  if (!existing) throw new Error("Lead not found.");
  const allowed = new Set(["NEW", "CONTACTED", "FOLLOW_UP", "TEST", "SELECTED", "ADMITTED", "REJECTED", "DISPOSED"]);
  const data: {
    studentName?: string;
    guardianName?: string;
    phone?: string;
    email?: string;
    classWanted?: string;
    message?: string;
    status?: string;
    followUpAt?: string;
    notes?: string;
  } = {};
  if (input.status !== undefined) {
    const status = String(input.status || "NEW").toUpperCase();
    if (!allowed.has(status)) throw new Error("Invalid lead status.");
    if (status === "ADMITTED" && existing.status !== "ADMITTED") {
      throw new Error("Complete the admission details and payment before admitting this lead.");
    }
    data.status = status;
  }
  if (input.studentName !== undefined) data.studentName = String(input.studentName || "").trim().slice(0, 120);
  if (input.guardianName !== undefined) data.guardianName = String(input.guardianName || "").trim().slice(0, 120);
  if (input.phone !== undefined) data.phone = String(input.phone || "").trim().slice(0, 30);
  if (input.email !== undefined) data.email = String(input.email || "").trim().slice(0, 160);
  if (input.classWanted !== undefined) data.classWanted = String(input.classWanted || "").trim().slice(0, 80);
  if (input.message !== undefined) data.message = String(input.message || "").trim().slice(0, 800);
  if (input.followUpAt !== undefined) data.followUpAt = String(input.followUpAt || "").trim().slice(0, 20);
  if (input.notes !== undefined) data.notes = String(input.notes || "").trim().slice(0, 2000);
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { websiteFormJson: true } });
  const requiredBuiltin = websiteFormFields(await configuredFormJson("website", config?.websiteFormJson)).filter((field) => field.builtin && field.visible && field.required && field.id !== "billingStartPeriod");
  for (const field of requiredBuiltin) {
    const value = String((data as Record<string, unknown>)[field.id] ?? (existing as unknown as Record<string, unknown>)[field.id] ?? "").trim();
    if (!value) throw new Error(`${field.label} is required.`);
  }

  const events: { kind: string; title: string; body?: string; actorName: string }[] = [];
  const actorName = user.name || "School office";
  const changes = Object.entries(data).filter(([key, value]) => value !== (existing as Record<string, unknown>)[key]);
  const fieldLabels: Record<string, string> = {
    studentName: "Student name",
    guardianName: "Guardian name",
    phone: "Phone number",
    email: "Email",
    classWanted: "Class interested",
    message: "Enquiry message",
    notes: "Office notes",
    status: "Lead stage",
    followUpAt: "Follow-up",
  };
  const fieldOrder = ["studentName", "guardianName", "phone", "email", "classWanted", "message", "status", "followUpAt", "notes"];
  const formatValue = (value: unknown) => String(value ?? "").trim() || "-";
  const statusName = (value: string) => value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
  const orderedChanges = changes
    .filter(([key]) => fieldLabels[key])
    .sort(([left], [right]) => fieldOrder.indexOf(left) - fieldOrder.indexOf(right));
  const changeLines = orderedChanges
    .map(([key, value]) => {
      const before = key === "status" ? statusName(existing.status) : formatValue((existing as Record<string, unknown>)[key]);
      const after = key === "status" ? statusName(String(value)) : formatValue(value);
      return `${fieldLabels[key]}\n${before} -> ${after}`;
    });
  const eventTitle = String(input.eventTitle || "").trim().slice(0, 160);
  if (eventTitle) {
    events.push({
      kind: String(input.eventKind || "ACTION").trim().toUpperCase().slice(0, 40),
      title: eventTitle,
      body: String(input.eventBody || "").trim().slice(0, 1000),
      actorName,
    });
  }
  const remark = String(input.remark || "").trim().slice(0, 1000);
  if (remark) {
    changeLines.push(`Remark\n${remark}`);
  }
  if (changeLines.length && !eventTitle) {
    const changedLabels = orderedChanges.map(([key]) => fieldLabels[key]);
    events.push({
      kind: String(input.eventKind || "UPDATE").trim().toUpperCase().slice(0, 40),
      title: changedLabels.length ? `Updated ${changedLabels.join(", ")}` : "Remark added",
      body: changeLines.join("\n\n"),
      actorName,
    });
  } else if (remark) {
    const kind = String(input.eventKind || "NOTE").trim().toUpperCase().slice(0, 40);
    const disposition = String(input.disposition || "").trim().slice(0, 120);
    events.push({
      kind,
      title: disposition || (kind === "CALL" ? "Call remark added" : kind === "WHATSAPP" ? "WhatsApp remark added" : "Remark added"),
      body: remark,
      actorName,
    });
  }

  await prisma.$transaction([
    prisma.admissionLead.update({ where: { id }, data }),
    ...events.map((event) => prisma.admissionLeadEvent.create({ data: { leadId: id, ...event } })),
  ]);
}

export async function saveTimetableSlotCore(
  user: AccessUser,
  input: {
    classId: string;
    periodId: string;
    weekday: number;
    teacherId?: string | null;
    subjectId?: string | null;
    subjectName?: string;
    /** Non-exam period (Games, Library…) instead of a subject. */
    activity?: string;
    clear?: boolean;
    /** The teacher is already in another class then: teach both together as one combined lesson. */
    combine?: boolean;
  }
) {
  const { classId, periodId } = input;
  const weekday = Number(input.weekday);
  need(user, "timetable.edit");
  if (scopeFor(user, "timetable.edit") === "REPORTS") {
    const team = await teamClassIds(user.id);
    if (!team.includes(classId)) throw new Error("No access.");
  }
  let subjectId = input.subjectId || null;
  const teacherId = input.teacherId || null;
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const days = parseWeekdays(config?.weekdays);
  if (!days.includes(weekday)) throw new Error("School is closed that day");
  const period = await prisma.period.findUnique({ where: { id: periodId } });
  if (!period) throw new Error("Period missing");
  const activity = cleanActivity(input.activity);
  if (input.clear || (!subjectId && !input.subjectName && !teacherId && !activity)) {
    const gone = await prisma.timetableSlot.findFirst({ where: { classId, periodId, weekday }, select: { combinedId: true } });
    await prisma.timetableSlot.deleteMany({ where: { classId, periodId, weekday } });
    await tidyCombined(gone?.combinedId);
    return { ok: true as const };
  }
  if (period.isBreak) throw new Error("A break cannot take a lesson.");
  if (activity) return saveActivitySlot({ classId, periodId, weekday, teacherId, activity, periodName: period.name, combine: input.combine });
  if (!teacherId) throw new Error("Pick a teacher assigned to this subject.");
  const klass = await prisma.class.findUnique({ where: { id: classId } });
  if (!klass) throw new Error("Class required");
  const classLabel = `${klass.name}-${klass.section}`;
  const catalog = parseSubjectCatalog(config?.subjectCatalog);
  const classSubjects = await prisma.subject.findMany({ where: { classId } });
  const planned = matchClassSubject(classSubjects, {
    subjectId,
    code: input.subjectName,
    subjectName: input.subjectName,
  });
  if (!planned) {
    const wanted = String(input.subjectName || "").trim();
    const fromCatalog = matchCatalogEntry(catalog, { code: wanted, name: wanted });
    const code = fromCatalog?.code || (validateSubjectCode(wanted).ok ? validateSubjectCode(wanted).code : wanted || "That subject");
    throw new Error(
      `${code} is not configured for this class. Add ${code} to the class curriculum first.`
    );
  }
  if (!catalogHasSubject(catalog, { code: planned.code, name: planned.name })) {
    throw new Error(
      `${formatSubjectLabel(planned.code, planned.name)} is not in the school subject catalog.`
    );
  }
  subjectId = planned.id;
  const teacher = await prisma.teacher.findUnique({
    where: { id: teacherId },
    include: { user: { select: { name: true } } },
  });
  if (!teacher) throw new Error("Teacher required");
  const skills = await prisma.teacherSkill.findMany({
    where: { teacherId, classId },
    select: { subjectName: true },
  });
  const skill = skills.find((row) => skillMatchesSubject(row.subjectName, planned));
  if (!skill) {
    throw new Error(`${teacher.user.name} is not assigned ${planned.code} for class ${classLabel}.`);
  }
  const already = await prisma.timetableSlot.count({
    where: {
      classId,
      subjectId: planned.id,
      weekday: { in: days }, // ignore periods left on closed days (not shown in the grid)
      NOT: { periodId, weekday },
    },
  });
  if (planned.weightage > 0 && already >= planned.weightage) {
    throw new Error(
      `${formatSubjectLabel(planned.code, planned.name)} is already ${planned.weightage}/${planned.weightage} for ${classLabel}.`
    );
  }
  // Check the clash before touching anything, and say exactly where the teacher already is.
  const busySlots = await prisma.timetableSlot.findMany({
    where: { teacherId, periodId, weekday, NOT: { classId } },
    include: { class: { select: { name: true, section: true } }, subject: { select: { code: true, name: true } } },
  });
  const { combinedId, previous } = await lessonGroupFor({
    classId,
    periodId,
    weekday,
    busy: busySlots,
    combine: input.combine,
    clash: () => {
      const busy = busySlots[0];
      const days = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
      const where = `${busy.class.name}-${busy.class.section}`;
      const what = busy.subject ? `${busy.subject.name} ` : "";
      const when = `${days[weekday] || "that day"}, ${period.name}${period.startsAt && period.endsAt ? ` (${period.startsAt}–${period.endsAt})` : ""}`;
      throw new Error(
        `${teacher.user.name} is already teaching ${what}in ${where} on ${when}. Pick another teacher, combine the classes, or free ${where}'s ${period.name} first.`
      );
    },
  });
  await prisma.subject.update({ where: { id: planned.id }, data: { teacherId } });
  const existing = await prisma.timetableSlot.findFirst({
    where: { classId, periodId, weekday },
  });
  if (existing) {
    await prisma.timetableSlot.update({
      where: { id: existing.id },
      data: { subjectId, teacherId, activity: "", combinedId },
    });
  } else {
    await prisma.timetableSlot.create({
      data: { classId, periodId, weekday, subjectId, teacherId, combinedId },
    });
  }
  if (previous && previous !== combinedId) await tidyCombined(previous);
  return { ok: true as const };
}

/** A period with an activity (no subject, never in exams). The teacher is optional, e.g. Assembly. */
async function saveActivitySlot(input: { classId: string; periodId: string; weekday: number; teacherId: string | null; activity: string; periodName: string; combine?: boolean }) {
  const { classId, periodId, weekday, teacherId } = input;
  const klass = await prisma.class.findUnique({ where: { id: classId }, select: { id: true, name: true, section: true, activityPlan: true } });
  if (!klass) throw new Error("Class required");
  const classLabel = `${klass.name}-${klass.section}`;
  const { planActivity } = await import("./school-activities");
  const planned = planActivity(klass.activityPlan, input.activity);
  if (!planned) throw new Error(`${input.activity} is not set for ${classLabel}. Add it under Settings → Subjects → Activities first.`);
  const activity = planned.name;
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { weekdays: true } });
  const already = await prisma.timetableSlot.count({
    where: { classId, activity, weekday: { in: parseWeekdays(config?.weekdays) }, NOT: { periodId, weekday } },
  });
  if (planned.perWeek > 0 && already >= planned.perWeek) {
    throw new Error(`${activity} is already ${planned.perWeek}/${planned.perWeek} a week for ${classLabel}.`);
  }
  let group: { combinedId: string | null; previous: string | null } = { combinedId: null, previous: null };
  if (teacherId) {
    const teacher = await prisma.teacher.findUnique({ where: { id: teacherId }, include: { user: { select: { name: true } } } });
    if (!teacher) throw new Error("Teacher required");
    const busySlots = await prisma.timetableSlot.findMany({
      where: { teacherId, periodId, weekday, NOT: { classId } },
      include: { class: { select: { name: true, section: true } } },
    });
    group = await lessonGroupFor({
      classId,
      periodId,
      weekday,
      busy: busySlots,
      combine: input.combine,
      clash: () => {
        const busy = busySlots[0];
        throw new Error(`${teacher.user.name} is already in ${busy.class.name}-${busy.class.section} in ${input.periodName}. Pick another teacher or combine the classes.`);
      },
    });
  } else {
    const before = await prisma.timetableSlot.findFirst({ where: { classId, periodId, weekday }, select: { combinedId: true } });
    group.previous = before?.combinedId || null;
  }
  const data = { subjectId: null, teacherId, activity, combinedId: group.combinedId };
  await prisma.timetableSlot.upsert({
    where: { classId_periodId_weekday: { classId, periodId, weekday } },
    update: data,
    create: { classId, periodId, weekday, ...data },
  });
  if (group.previous && group.previous !== group.combinedId) await tidyCombined(group.previous);
  return { ok: true as const };
}

/**
 * Timetable → Copy day: copy one day's periods of a class to other days (same period positions).
 * mode "empty": only fill empty periods. mode "replace": the target day becomes the same as the source
 * (periods empty on the source are cleared). Never double-books a teacher and never goes over a subject's
 * weekly target; such periods are skipped and reported. dryRun: only report what would happen.
 */
export async function copyTimetableDayCore(
  user: AccessUser,
  input: { classId?: string; fromWeekday?: number; toWeekdays?: number[]; mode?: string; dryRun?: boolean }
) {
  need(user, "timetable.edit");
  const classId = String(input.classId || "");
  if (scopeFor(user, "timetable.edit") === "REPORTS") {
    const team = await teamClassIds(user.id);
    if (!team.includes(classId)) throw new Error("No access.");
  }
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const open = parseWeekdays(config?.weekdays);
  const from = Number(input.fromWeekday);
  const targets = [...new Set((input.toWeekdays || []).map(Number))].filter((d) => d !== from && open.includes(d)).sort((a, b) => a - b);
  if (!open.includes(from)) throw new Error("Pick a school day to copy from.");
  if (!targets.length) throw new Error("Pick at least one day to copy to.");
  const replace = input.mode === "replace";
  const klass = await prisma.class.findUnique({ where: { id: classId }, select: { id: true, activityPlan: true } });
  if (!klass) throw new Error("Class required");
  const { parseActivityPlan } = await import("./school-activities");
  const activityTarget = new Map(parseActivityPlan(klass.activityPlan).map((row) => [row.name, row.perWeek]));

  const [periods, mine, subjects] = await Promise.all([
    prisma.period.findMany({ select: { id: true, name: true, isBreak: true, sortOrder: true }, orderBy: { sortOrder: "asc" } }),
    prisma.timetableSlot.findMany({ where: { classId, weekday: { in: open } } }),
    prisma.subject.findMany({ where: { classId }, select: { id: true, name: true, weightage: true } }),
  ]);
  const periodById = new Map(periods.map((p) => [p.id, p]));
  const subjectById = new Map(subjects.map((x) => [x.id, x]));
  const source = mine
    .filter((x) => x.weekday === from && ((x.subjectId && x.teacherId) || x.activity) && !periodById.get(x.periodId)?.isBreak)
    .sort((a, b) => (periodById.get(a.periodId)?.sortOrder ?? 0) - (periodById.get(b.periodId)?.sortOrder ?? 0));
  if (!source.length) throw new Error("That day has nothing to copy yet.");
  const teacherIds = [...new Set(source.map((x) => x.teacherId).filter((id): id is string => Boolean(id)))];
  const elsewhere = await prisma.timetableSlot.findMany({
    where: { teacherId: { in: teacherIds }, weekday: { in: targets }, NOT: { classId } },
    select: { teacherId: true, weekday: true, periodId: true, class: { select: { name: true, section: true } } },
  });
  const busyAt = new Map(elsewhere.map((x) => [`${x.teacherId}:${x.weekday}:${x.periodId}`, `${x.class.name}-${x.class.section}`]));
  const teacherNames = new Map(
    (await prisma.teacher.findMany({ where: { id: { in: teacherIds } }, select: { id: true, user: { select: { name: true } } } })).map((t) => [t.id, t.user.name])
  );

  // Periods per subject this week, updated as the plan is made.
  const count = new Map<string, number>();
  for (const x of mine) if (x.subjectId) count.set(x.subjectId, (count.get(x.subjectId) ?? 0) + 1);
  // Same for activities, keyed by name.
  const activityCount = new Map<string, number>();
  for (const x of mine) if (x.activity) activityCount.set(x.activity, (activityCount.get(x.activity) ?? 0) + 1);

  type Skip = { period: string; subject: string; reason: string };
  const days: { weekday: number; copy: typeof source; clear: string[]; skipped: Skip[]; kept: number }[] = [];
  for (const d of targets) {
    const existing = mine.filter((x) => x.weekday === d);
    const at = new Map(existing.map((x) => [x.periodId, x]));
    const plan = { weekday: d, copy: [] as typeof source, clear: [] as string[], skipped: [] as Skip[], kept: 0 };
    if (replace) {
      // The whole day is rebuilt: what is there now stops counting.
      for (const x of existing) if (x.subjectId) count.set(x.subjectId, (count.get(x.subjectId) ?? 1) - 1);
      for (const x of existing) if (x.activity) activityCount.set(x.activity, (activityCount.get(x.activity) ?? 1) - 1);
      const sourcePeriods = new Set(source.map((x) => x.periodId));
      plan.clear = existing.filter((x) => !sourcePeriods.has(x.periodId)).map((x) => x.periodId);
    }
    for (const slot of source) {
      const here = at.get(slot.periodId);
      const subj = subjectById.get(slot.subjectId!);
      const periodName = periodById.get(slot.periodId)?.name || "Period";
      if (!replace && here && (here.subjectId || here.teacherId || here.activity)) {
        plan.kept += 1;
        continue;
      }
      if (replace && here && here.subjectId === slot.subjectId && here.teacherId === slot.teacherId && here.activity === slot.activity) {
        if (slot.subjectId) count.set(slot.subjectId, (count.get(slot.subjectId) ?? 0) + 1);
        if (slot.activity) activityCount.set(slot.activity, (activityCount.get(slot.activity) ?? 0) + 1);
        plan.kept += 1;
        continue;
      }
      const clash = slot.teacherId ? busyAt.get(`${slot.teacherId}:${d}:${slot.periodId}`) : undefined;
      if (clash) {
        plan.skipped.push({ period: periodName, subject: subj?.name || slot.activity, reason: `${teacherNames.get(slot.teacherId!) || "Teacher"} is in ${clash} then` });
        if (replace && here) plan.clear.push(slot.periodId);
        continue;
      }
      const n = slot.subjectId ? count.get(slot.subjectId) ?? 0 : 0;
      if (subj && subj.weightage > 0 && n >= subj.weightage) {
        plan.skipped.push({ period: periodName, subject: subj.name, reason: `${subj.name} is already ${subj.weightage}/${subj.weightage} a week` });
        if (replace && here) plan.clear.push(slot.periodId);
        continue;
      }
      if (slot.activity) {
        const target = activityTarget.get(slot.activity) ?? 0;
        const done = activityCount.get(slot.activity) ?? 0;
        if (target > 0 && done >= target) {
          plan.skipped.push({ period: periodName, subject: slot.activity, reason: `${slot.activity} is already ${target}/${target} a week` });
          if (replace && here) plan.clear.push(slot.periodId);
          continue;
        }
        activityCount.set(slot.activity, done + 1);
      }
      if (slot.subjectId) count.set(slot.subjectId, n + 1);
      plan.copy.push(slot);
    }
    days.push(plan);
  }

  if (!input.dryRun) {
    for (const plan of days) {
      if (plan.clear.length) {
        await prisma.timetableSlot.deleteMany({ where: { classId, weekday: plan.weekday, periodId: { in: plan.clear } } });
      }
      for (const slot of plan.copy) {
        await prisma.timetableSlot.upsert({
          where: { classId_periodId_weekday: { classId, periodId: slot.periodId, weekday: plan.weekday } },
          update: { subjectId: slot.subjectId, teacherId: slot.teacherId, roomId: slot.roomId, activity: slot.activity },
          create: { classId, periodId: slot.periodId, weekday: plan.weekday, subjectId: slot.subjectId, teacherId: slot.teacherId, roomId: slot.roomId, activity: slot.activity },
        });
      }
    }
  }

  const over = subjects
    .filter((x) => x.weightage > 0 && (count.get(x.id) ?? 0) > x.weightage)
    .map((x) => ({ subject: x.name, count: count.get(x.id) ?? 0, target: x.weightage }));
  return {
    days: days.map((p) => ({ weekday: p.weekday, copied: p.copy.length, cleared: p.clear.length, kept: p.kept, skipped: p.skipped })),
    copied: days.reduce((n, p) => n + p.copy.length, 0),
    skipped: days.reduce((n, p) => n + p.skipped.length, 0),
    over,
    applied: !input.dryRun,
  };
}

function parsePayMethod(raw?: string) {
  return (
    ["CASH", "UPI", "RAZORPAY", "BANK", "CHEQUE"].includes(raw || "") ? raw : "CASH"
  ) as PaymentMethod;
}

function assertPayRefs(method: PaymentMethod, reference: string | null) {
  if ((method === "UPI" || method === "BANK") && !reference) {
    throw new Error("Enter the UTR / reference number");
  }
  if (method === "CHEQUE" && !reference) {
    throw new Error("Enter the cheque number");
  }
}

function paymentAuditNote(user: AccessUser, input: { collectedBy?: string; notes?: string }) {
  const receivedBy = String(input.collectedBy || user.name || user.email || "School office").trim();
  const note = String(input.notes || "").trim();
  return note ? `Collected by: ${receivedBy}; Note: ${note}` : `Collected by: ${receivedBy}`;
}

export async function collectFeeCore(
  user: AccessUser,
  input: { invoiceId: string; amount?: number; method?: string; reference?: string; notes?: string; proofPath?: string; collectedBy?: string }
) {
  need(user, "fees.collect");
  const method = parsePayMethod(input.method);
  if (method === "RAZORPAY") throw new Error("Use the pay link so the parent can pay themselves");
  const reference = String(input.reference || "").trim() || null;
  assertPayRefs(method, reference);
  const omitted = input.amount == null || String(input.amount).trim() === "";
  const invoice = await prisma.feeInvoice.findUnique({ where: { id: input.invoiceId }, include: { payments: true } });
  if (!invoice) throw new Error("Invoice missing");
  const due = invoiceBalance(invoice).dueNow;
  if (due <= 0) throw new Error("This invoice is already paid");
  const { receipt, duplicate } = await recordReceipt({
    invoiceIds: [input.invoiceId],
    amount: omitted ? null : Math.min(due, Math.round(Number(input.amount))),
    method,
    reference,
    proofPath: String(input.proofPath || "").trim() || null,
    notes: paymentAuditNote(user, input),
  });
  if (duplicate) throw new Error(`This UTR / reference is already on receipt ${receipt.receiptNo}`);
  void notifyReceiptOnWhatsApp(receipt.id);
  return { receiptNo: receipt.receiptNo, receiptId: receipt.id, receiptToken: receipt.shareToken };
}

function feeProofPath(value: unknown) {
  const path = String(value || "").replace(/^\/+/, "").trim();
  if (!path) return null;
  if (!path.startsWith("private/") || !path.includes("/fees/")) throw new Error("Upload the payment screenshot again.");
  return path.slice(0, 300);
}

export async function collectPartialFeesCore(
  user: AccessUser,
  input: {
    studentId: string;
    invoiceIds?: string[];
    /** Amount received. Omitted: the selected months in full. Less: oldest months first, the last part paid. */
    amount?: number | string | null;
    method?: string;
    reference?: string;
    notes?: string;
    proofPath?: string;
    collectedBy?: string;
    /** Siblings paid together: their parent. One receipt for all the children's months. */
    parentId?: string;
  }
) {
  need(user, "fees.collect");
  const studentId = String(input.studentId || "");
  const invoiceIds = [...new Set((input.invoiceIds || []).map(String).filter(Boolean))];
  if (!studentId) throw new Error("Student required");
  if (!invoiceIds.length) throw new Error("Pick the months to collect");
  const method = parsePayMethod(input.method);
  if (method === "RAZORPAY") {
    throw new Error("Use the pay link so the parent can pay themselves");
  }
  const reference = String(input.reference || "").trim() || null;
  assertPayRefs(method, reference);
  const omitted = input.amount == null || String(input.amount).trim() === "";
  const amount = omitted ? null : Math.round(Number(input.amount));
  if (amount != null && (!Number.isFinite(amount) || amount <= 0)) throw new Error("Enter the amount received");
  const { receipt, duplicate } = await recordReceipt({
    studentId,
    invoiceIds,
    amount,
    method,
    reference,
    proofPath: feeProofPath(input.proofPath),
    notes: paymentAuditNote(user, input),
    parentId: String(input.parentId || "") || null,
  });
  if (duplicate) throw new Error(`This UTR / reference is already on receipt ${receipt.receiptNo}`);
  void notifyReceiptOnWhatsApp(receipt.id);
  return {
    receiptNo: receipt.receiptNo,
    receiptId: receipt.id,
    receiptToken: receipt.shareToken,
    amount: receipt.amount,
    invoiceIds: receipt.allocations.map((row) => row.invoiceId),
  };
}

export async function cancelFeeReceiptCore(user: AccessUser, input: { receiptId: string; reason?: string }) {
  need(user, "fees.collect");
  const receiptId = String(input.receiptId || "");
  if (!receiptId) throw new Error("Receipt required");
  const reason = `${String(input.reason || "").trim()}${String(input.reason || "").trim() ? ` (by ${user.name || user.email || "office"})` : ""}`;
  return cancelReceipt(receiptId, reason);
}

export async function issueDueFeesCoreApi(user: AccessUser, input: { classId?: string }) {
  need(user, "fees.collect");
  const { current } = await ensureSchoolSessions();
  if (input.classId) {
    const period = feePeriod(new Date().getFullYear(), new Date().getMonth());
    const template = await prisma.feeTemplate.findFirst({
      where: {
        classId: input.classId,
        sessionId: current.id,
        startsPeriod: { lte: period },
        endsPeriod: { gte: period },
      },
      include: { lines: true },
    });
    if (!template?.lines.length) throw new Error(`Please create a fee template for ${period} before creating fees.`);
  }
  return issueDueFeesCore(new Date(), input.classId || undefined, current.id);
}

export async function enterMarksCore(
  user: AccessUser,
  input: { examId: string; studentId: string; marks: number; remarks?: string }
) {
  need(user, "marks.enter", "exams.edit");
  if (!input.examId || !input.studentId || Number.isNaN(input.marks)) throw new Error("Invalid marks");
  const exam = await prisma.exam.findUnique({ where: { id: input.examId }, include: { evaluators: true } });
  if (!exam) throw new Error("Exam not found");
  if (user.portal === "TEACHER") {
    const teacher = await prisma.teacher.findUnique({ where: { userId: user.id } });
    const blocked = teacherMarksBlock(exam, teacher?.id);
    if (blocked) throw new Error(blocked);
    if (!teacherCanEditMarks(exam.workflowStatus)) {
      throw new Error("Marks are locked. Wait for admin to send this paper back if a correction is needed.");
    }
  }
  if (exam.workflowStatus === "PUBLISHED") throw new Error("Published results cannot be edited.");
  const student = await prisma.student.findUnique({ where: { id: input.studentId }, select: { classId: true, name: true } });
  if (!student || student.classId !== exam.classId) throw new Error("That student is not in this class.");
  validateExamMark(Number(input.marks), exam.maxMarks, student.name);
  await prisma.examResult.upsert({
    where: { examId_studentId: { examId: input.examId, studentId: input.studentId } },
    update: { marks: input.marks, remarks: input.remarks || null },
    create: { examId: input.examId, studentId: input.studentId, marks: input.marks, remarks: input.remarks || null },
  });
}

export async function hostExamCore(
  user: AccessUser,
  input: { title: string; subjectId: string; classId: string; date: string; maxMarks?: number; teacherId?: string; setterId?: string }
) {
  need(user, "exams.edit", "exams.teach");
  const classId = String(input.classId || "");
  const subjectId = String(input.subjectId || "");
  const title = String(input.title || "").trim();
  const day = String(input.date || "").slice(0, 10);
  const maxMarks = Math.round(Number(input.maxMarks ?? 40));
  if (!title || !classId || !subjectId || !day) throw new Error("Title, subject, class and date are required");
  if (!Number.isFinite(maxMarks) || maxMarks <= 0) throw new Error("Maximum marks must be more than zero");
  const teacher =
    user.portal === "TEACHER" ? await prisma.teacher.findUnique({ where: { userId: user.id } }) : null;
  const [klass, subject] = await Promise.all([
    prisma.class.findUnique({ where: { id: classId }, select: { name: true, section: true } }),
    prisma.subject.findUnique({ where: { id: subjectId }, select: { name: true, classId: true } }),
  ]);
  if (!klass || !subject || subject.classId !== classId) throw new Error("Class or subject missing");
  if (user.portal === "TEACHER") {
    if (!teacher?.id || !(await teacherMayHostClassTest(teacher.id, classId, subjectId))) {
      throw new Error("Not your class or subject");
    }
  }
  await prisma.exam.create({
    data: {
      title,
      subjectId,
      classId,
      date: new Date(day),
      maxMarks,
      teacherId: teacher?.id || null,
      setterId: teacher?.id || null,
      workflowStatus: "SCHEDULED",
    },
  });
  const label = `${klass.name}-${klass.section}`;
  const pretty = new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
  const body = `${user.name} added ${title} · ${subject.name} for ${label} on ${pretty}.`;
  const portals = ["PARENT", "STUDENT", "TEACHER"] as const;
  const notice = await prisma.notice.create({
    data: {
      title: `${title} · ${label}`,
      body,
      kind: "EXAM",
      priority: "HIGH",
      authorId: user.id,
      audiences: { create: portals.map((portal) => ({ portal })) },
      classes: { create: [{ classId }] },
    },
  });
  void notifyNoticePublished({
    noticeId: notice.id,
    title: notice.title,
    body,
    portals: [...portals],
    classIds: [classId],
    authorId: user.id,
  }).catch(() => undefined);
}

export async function ensureInvoiceShareTokenCore(user: AccessUser, invoiceId: string) {
  need(user, "fees.collect", "fees.pay");
  const existing = await prisma.feeInvoice.findUnique({
    where: { id: invoiceId },
    select: {
      shareToken: true,
      student: { select: { userId: true, parent: { select: { userId: true } } } },
    },
  });
  if (!existing) throw new Error("Invoice missing");
  if (user.portal === "PARENT" && existing.student.parent?.userId !== user.id) throw new Error("Invoice missing");
  if (user.portal === "STUDENT" && existing.student.userId !== user.id) throw new Error("Invoice missing");
  if (existing.shareToken) return existing.shareToken;
  const shareToken = randomUUID();
  await prisma.feeInvoice.update({ where: { id: invoiceId }, data: { shareToken } });
  return shareToken;
}

export async function ensurePayerPayLinkCore(
  user: AccessUser,
  input: { studentId: string; invoiceIds: string[]; combineFamily?: boolean }
) {
  need(user, "fees.pay", "fees.collect");
  const student = await prisma.student.findUnique({
    where: { id: input.studentId },
    select: { id: true, userId: true, parent: { select: { userId: true } } },
  });
  if (!student) throw new Error("Student missing");
  if (user.portal === "PARENT" && student.parent?.userId !== user.id) throw new Error("Student missing");
  if (user.portal === "STUDENT" && student.userId !== user.id) throw new Error("Student missing");
  if (user.portal === "TEACHER") throw new Error("No access.");
  if (user.portal === "PARENT" && input.combineFamily) {
    const { buildParentMonthPayPath } = await import("./pay");
    return buildParentMonthPayPath(user.id, student.id, input.invoiceIds);
  }
  return buildStudentMonthPayPath(student.id, input.invoiceIds, {
    forceOlderPrefix: user.portal === "PARENT" || user.portal === "STUDENT",
  });
}

export async function sendStudentPayLinkCore(
  user: AccessUser,
  input: { studentId: string; invoiceIds: string[]; channel: PayShareChannelId }
) {
  need(user, "fees.collect");
  const invoiceIds = [...new Set((input.invoiceIds || []).map(String).filter(Boolean))];
  const { path } = await buildStudentMonthPayPath(input.studentId, invoiceIds);
  const payUrl = `${publicOrigin()}${path}`;
  const student = await prisma.student.findUnique({
    where: { id: input.studentId },
    include: {
      class: true,
      parent: { include: { user: true } },
      feeInvoices: { include: { payments: true } },
    },
  });
  if (!student) throw new Error("Student missing");
  const parent = student.parent;
  if (!parent) throw new Error("Add a parent to this student before sending a pay link.");
  const wanted = new Set(invoiceIds);
  const picked = student.feeInvoices
    .filter((inv) => wanted.has(inv.id))
    .sort((a, b) => +a.dueDate - +b.dueDate);
  if (!picked.length) throw new Error("Pick the months for this pay link");
  const range = payRangeLabel(picked.map((inv) => inv.title));
  const dueNow = picked.reduce((sum, inv) => sum + invoiceBalance(inv).dueNow, 0);
  const channels = await getPayShareChannels();

  if (input.channel === "whatsapp" && (await schoolWhatsApp())) {
    await sendSchoolFeeDue({
      phone: parent.phone,
      parentName: parent.user.name || "Parent",
      studentName: student.name,
      classLabel: waClassLabel(student.class),
      range,
      amount: dueNow,
      payUrl,
    });
  } else if (input.channel === "whatsapp") {
    if (!channels.whatsapp) {
      throw new Error("Connect the school's WhatsApp in Settings → WhatsApp");
    }
    await sendAisensyWhatsApp({
      phone: parent.phone,
      userName: parent.user.name || student.name,
      params: [student.name, range, String(dueNow), payUrl],
    });
  } else {
    if (!channels.email) {
      throw new Error("Configure platform email delivery in Anekio Admin → Email delivery.");
    }
    await sendResendEmail({
      to: parent.user.email,
      studentName: student.name,
      title: range,
      amount: String(dueNow),
      payUrl,
    });
  }

  const via = input.channel === "whatsapp" ? "WhatsApp" : "email";
  await prisma.feeReminder.createMany({
    data: picked.map((inv) => ({
      orgId: user.orgId ?? null,
      invoiceId: inv.id,
      message: `${student.name}: ${inv.title} pay link sent · ${via}`,
    })),
  });
}

/**
 * Sends one WhatsApp pay link per student (all their open invoices in one link)
 * through the school's AiSensy account. Used by "Remind" on the Fees page.
 */
export async function sendBulkPayLinksCore(
  user: AccessUser,
  input: { students?: { studentId?: string; invoiceIds?: string[] }[] }
) {
  need(user, "fees.collect");
  const rows = (Array.isArray(input.students) ? input.students : [])
    .map((row) => ({ studentId: String(row?.studentId || ""), invoiceIds: (Array.isArray(row?.invoiceIds) ? row.invoiceIds : []).map(String).filter(Boolean) }))
    .filter((row) => row.studentId && row.invoiceIds.length);
  if (!rows.length) throw new Error("No one to remind");
  if (rows.length > 200) throw new Error("At most 200 parents at a time");
  const channels = await getPayShareChannels();
  if (!channels.whatsapp) throw new Error("Connect the school's AiSensy key in Admin → School → Communication");
  let sent = 0;
  const failed: { studentId: string; error: string }[] = [];
  for (let i = 0; i < rows.length; i += 4) {
    const batch = rows.slice(i, i + 4);
    const results = await Promise.allSettled(batch.map((row) => sendStudentPayLinkCore(user, { ...row, channel: "whatsapp" })));
    results.forEach((result, n) => {
      if (result.status === "fulfilled") sent += 1;
      else failed.push({ studentId: batch[n].studentId, error: result.reason instanceof Error ? result.reason.message : "Failed" });
    });
  }
  return { sent, failed };
}

export async function setRolePermissionsCore(
  user: AccessUser,
  input: { roleId: string; changes: { permission: string; on: boolean; scope?: string }[] }
) {
  need(user, "roles.manage");
  if (!input.roleId || !input.changes.length) throw new Error("Nothing to change");
  const role = await prisma.role.findUnique({ where: { id: input.roleId } });
  if (!role) throw new Error("Role missing");
  const allowed = new Set<string>(permissionsForPortal(role.portal).map((p) => p.key));
  const existing = new Map(
    (await prisma.roleGrant.findMany({ where: { roleId: input.roleId } })).map((grant) => [grant.permission, grant])
  );
  const prepared: { permission: string; on: boolean; scope?: AccessScope }[] = [];
  for (const change of input.changes) {
    if (!allowed.has(change.permission) || !PERMISSION_KEYS.includes(change.permission as (typeof PERMISSION_KEYS)[number])) {
      throw new Error("Unknown permission");
    }
    if (!change.on && role.slug === "ADMIN" && LOCKED_KEYS.includes(change.permission as (typeof LOCKED_KEYS)[number])) {
      throw new Error("Admin must keep roles, or nobody can open this screen.");
    }
    if (change.on) {
      const current = existing.get(change.permission);
      const scope = String(
        change.scope ||
          current?.scope ||
          (role.slug === "ADMIN" && validScopeFor(change.permission, "SCHOOL", role.portal)
            ? "SCHOOL"
            : scopePolicyFor(change.permission, role.portal).defaultScope)
      );
      if (!validScopeFor(change.permission, scope, role.portal)) {
        throw new Error("That scope is not available for this permission.");
      }
      prepared.push({ permission: change.permission, on: true, scope });
    } else {
      prepared.push({ permission: change.permission, on: false });
    }
  }
  await prisma.$transaction(async (tx) => {
    for (const change of prepared) {
      if (change.on && change.scope) {
        await tx.roleGrant.upsert({
          where: { roleId_permission: { roleId: input.roleId, permission: change.permission } },
          update: { scope: change.scope },
          create: { roleId: input.roleId, permission: change.permission, scope: change.scope },
        });
      } else {
        await tx.roleGrant.deleteMany({ where: { roleId: input.roleId, permission: change.permission } });
      }
    }
  });
}

export async function createCustomRoleCore(user: AccessUser, input: { name: string; fromId?: string }) {
  need(user, "roles.manage");
  const name = input.name.trim();
  const fromId = (input.fromId || "").trim();
  if (!name) throw new Error("Give the role a name");
  let slug = slugFromName(name);
  const taken = await prisma.role.findUnique({ where: { slug } });
  if (taken) slug = `${slug}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const from = fromId
    ? await prisma.role.findUnique({ where: { id: fromId }, include: { grants: true } })
    : null;
  if (from && from.portal !== "OFFICE") throw new Error("Copy from an office role");
  const allowed = new Set<string>(permissionsForPortal("OFFICE").map((permission) => permission.key));
  const grants = from?.grants.length
    ? from.grants
        .filter((grant) => allowed.has(grant.permission))
        .map((grant) => ({
          permission: grant.permission,
          scope: validScopeFor(grant.permission, String(grant.scope || ""), "OFFICE")
            ? grant.scope!
            : scopePolicyFor(grant.permission, "OFFICE").defaultScope,
        }))
    : [{ permission: "desk.view", scope: scopePolicyFor("desk.view", "OFFICE").defaultScope }];
  await prisma.role.create({
    data: {
      name,
      slug,
      portal: "OFFICE",
      isSystem: false,
      description: from ? `Copied from ${from.name}` : "Custom office role",
      grants: { create: grants },
    },
  });
}

export async function deleteCustomRoleCore(user: AccessUser, input: { roleId: string }) {
  need(user, "roles.manage");
  const role = await prisma.role.findUnique({
    where: { id: input.roleId },
    include: { _count: { select: { users: true } } },
  });
  if (!role) throw new Error("Role missing");
  if (role.isSystem) throw new Error("System roles stay");
  if (role._count.users) throw new Error("Move people off this role first");
  await prisma.role.delete({ where: { id: input.roleId } });
}

export async function assignOfficeUserCore(user: AccessUser, input: { userId: string; roleId: string }) {
  need(user, "roles.manage");
  const person = await prisma.user.findUnique({ where: { id: input.userId }, include: { role: true } });
  const role = await prisma.role.findUnique({ where: { id: input.roleId } });
  if (!person || person.role.portal !== "OFFICE") throw new Error("Pick someone in the office");
  if (!role || role.portal !== "OFFICE") throw new Error("Pick an office role");
  if (person.role.slug === "ADMIN" && role.slug !== "ADMIN") {
    const admins = await prisma.user.count({ where: { role: { slug: "ADMIN" } } });
    if (admins <= 1) throw new Error("Keep at least one Admin");
  }
  await prisma.user.update({ where: { id: input.userId }, data: { roleId: input.roleId } });
}

export async function copyRoleAccessCore(user: AccessUser, input: { roleId: string; fromId: string }) {
  need(user, "roles.manage");
  if (!input.roleId || !input.fromId || input.roleId === input.fromId) {
    throw new Error("Pick a different role to copy from");
  }
  const [role, from] = await Promise.all([
    prisma.role.findUnique({ where: { id: input.roleId } }),
    prisma.role.findUnique({ where: { id: input.fromId }, include: { grants: true } }),
  ]);
  if (!role || !from) throw new Error("Role missing");
  if (role.portal !== from.portal) throw new Error("Copy from the same kind of login");
  const allowed = new Set<string>(permissionsForPortal(role.portal).map((p) => p.key));
  const keep: string[] = role.slug === "ADMIN" ? [...LOCKED_KEYS] : [];
  const next = from.grants.filter((g) => allowed.has(g.permission) && !keep.includes(g.permission));
  const prepared = next.map((grant) => ({
    roleId: input.roleId,
    permission: grant.permission,
    scope: validScopeFor(grant.permission, String(grant.scope || ""), role.portal)
      ? grant.scope!
      : scopePolicyFor(grant.permission, role.portal).defaultScope,
  }));
  await prisma.$transaction(async (tx) => {
    await tx.roleGrant.deleteMany({
      where: {
        roleId: input.roleId,
        ...(role.slug === "ADMIN" ? { permission: { notIn: [...LOCKED_KEYS] } } : {}),
      },
    });
    if (prepared.length) await tx.roleGrant.createMany({ data: prepared });
  });
}

export async function createOfficeUserCore(
  user: AccessUser,
  input: { name: string; phone?: string; email?: string; roleId: string; password?: string }
) {
  need(user, "roles.manage");
  const name = (input.name || "").trim();
  const email = (input.email || "").toLowerCase().trim();
  if (!name || !input.roleId) throw new Error("Name and role are required");
  const phone = requireMobile(input.phone || "", "this person");
  const role = await prisma.role.findUnique({ where: { id: input.roleId } });
  if (!role || role.portal !== "OFFICE") throw new Error("Pick an office role");
  await assertPhoneFree(phone);
  const exists = email ? await prisma.user.findFirst({ where: { email } }) : null;
  if (exists) throw new Error("That email is already in the school");
  await prisma.user.create({
    data: {
      name,
      email: email || null,
      phone,
      password: await bcrypt.hash(input.password || "office123", 10),
      roleId: input.roleId,
      managerId: await defaultManagerIdForRole(role.slug, role.portal),
    },
  });
}

type CurriculumWeight = {
  id?: string;
  previousCode: { ok: true; code: string } | { ok: false } | null;
  code: string;
  name: string;
  weightage: number;
};

function matchSectionSubject(
  current: { id: string; code: string; name: string }[],
  row: CurriculumWeight,
  useIds: boolean
) {
  if (useIds && row.id) {
    const byId = current.find((subject) => subject.id === row.id);
    if (byId) return byId;
  }
  const previousCode = row.previousCode && "ok" in row.previousCode && row.previousCode.ok ? row.previousCode.code : "";
  return (
    (previousCode && current.find((subject) => subject.code === previousCode)) ||
    current.find((subject) => subject.code === row.code) ||
    current.find((subject) => subject.name.trim().toLowerCase() === row.name.toLowerCase()) ||
    null
  );
}

async function unloadClassSubject(row: {
  id: string;
  code: string;
  name: string;
  classId: string;
  classLabel: string;
}) {
  const label = formatSubjectLabel(row.code, row.name);
  const examCount = await prisma.exam.count({ where: { subjectId: row.id } });
  if (examCount) {
    throw new Error(`${label} is used in ${row.classLabel} exams. Remove those papers first.`);
  }
  await prisma.timetableSlot.deleteMany({ where: { subjectId: row.id } });
  await prisma.teacherSkill.deleteMany({
    where: {
      classId: row.classId,
      OR: [{ subjectName: row.code }, { subjectName: row.name }],
    },
  });
  await prisma.subject.delete({ where: { id: row.id } });
}

export async function saveSchoolSubjectsCore(
  user: AccessUser,
  input: {
    names?: string[];
    entries?: { code?: string; name?: string; previousCode?: string; previousName?: string }[];
    applyToAllClasses?: boolean;
  }
) {
  need(user, "school.edit");
  const existingConfig = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const previous = parseSubjectCatalog(existingConfig?.subjectCatalog);
  const incoming = (input.entries || []).length
    ? (input.entries || []).map((row) => {
        const name = String(row.name || "").trim();
        const previousName = String(row.previousName || "").trim();
        const previousCode = row.previousCode || row.code ? validateSubjectCode(row.previousCode || row.code) : null;
        const prev =
          previous.find((entry) => previousName && entry.name.trim().toLowerCase() === previousName.toLowerCase()) ||
          previous.find((entry) => previousCode?.ok && entry.code === previousCode.code) ||
          previous.find((entry) => entry.name.trim().toLowerCase() === name.toLowerCase());
        return { ...catalogEntryFromName(name), previousName: prev?.name || previousName, previousCode: prev?.code || "" };
      })
    : (input.names || []).map((name) => ({
        ...catalogEntryFromName(String(name || "")),
        previousName: "",
        previousCode: "",
      }));
  const entries = incoming.map((row) => ({ code: row.code, name: row.name }));
  const subjectCatalog = serializeSubjectCatalog(entries);
  const catalog = parseSubjectCatalog(subjectCatalog);
  for (const row of incoming) {
    if (!row.previousName || row.previousName.toLowerCase() === row.name.toLowerCase()) continue;
    await prisma.subject.updateMany({
      where: {
        OR: [{ name: row.previousName }, ...(row.previousCode ? [{ code: row.previousCode }] : [])],
      },
      data: { name: row.name },
    });
  }
  await reconcileTeacherSkillNames(
    incoming.flatMap((row) =>
      [row.previousName, row.previousCode]
        .filter((from): from is string => Boolean(from) && from.toLowerCase() !== row.name.toLowerCase())
        .map((from) => ({ from, to: row.name }))
    )
  );
  const allowedNames = new Set(catalog.map((row) => row.name.trim().toLowerCase()));
  const stillUsed = await prisma.subject.findMany({ include: { class: true } });
  const blocked = new Map<string, string[]>();
  for (const row of stillUsed) {
    if (allowedNames.has(row.name.trim().toLowerCase())) continue;
    const labels = blocked.get(row.name) || [];
    labels.push(`${row.class.name}-${row.class.section}`);
    blocked.set(row.name, labels);
  }
  if (blocked.size) {
    const [name, labels] = [...blocked.entries()][0];
    throw new Error(
      `${name} is still used by ${formatClassList(labels)}. Remove it from those class curricula first.`
    );
  }
  await prisma.schoolConfig.upsert({
    where: { id: "school" },
    update: { subjectCatalog },
    create: { id: "school", subjectCatalog },
  });
  if (!input.applyToAllClasses) return;
  const classes = await prisma.class.findMany({
    where: { archivedAt: null },
    include: { subjects: true },
  });
  for (const klass of classes) {
    for (const entry of catalog) {
      const have = klass.subjects.find((s) => s.name.trim().toLowerCase() === entry.name.trim().toLowerCase());
      if (have) continue;
      const created = await prisma.subject.create({
        data: { classId: klass.id, code: entry.code, name: entry.name, weightage: 4 },
      });
      klass.subjects.push(created);
    }
  }
}

export async function saveClassCurriculumCore(
  user: AccessUser,
  input: {
    classId: string;
    subjects: { id?: string; code?: string; previousCode?: string; name: string; weightage: number }[];
  }
) {
  need(user, "people.edit");
  const classId = input.classId;
  if (!classId) throw new Error("Class required");
  const klass = await prisma.class.findUnique({ where: { id: classId } });
  if (!klass) throw new Error("Class required");
  const gradeName = gradeNameOf(klass.name);
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const catalog = parseSubjectCatalog(config?.subjectCatalog);
  const sections = await prisma.class.findMany({
    where: { name: klass.name, archivedAt: null },
    include: { subjects: true },
  });
  const source = sections.find((row) => row.id === classId);
  if (!source) throw new Error("Class required");
  const seenNames = new Set<string>();
  const weights: CurriculumWeight[] = (input.subjects || []).map((s) => {
    const name = s.name.trim();
    if (!name) throw new Error("Give every subject a name.");
    const previous = s.previousCode ? validateSubjectCode(s.previousCode) : null;
    const existing = matchSectionSubject(
      source.subjects,
      { id: s.id, previousCode: previous, code: String(s.code || ""), name, weightage: 0 },
      true
    );
    const matched = matchCatalogEntry(catalog, { code: s.code, name });
    if (!existing && !catalogHasSubject(catalog, { code: s.code || matched?.code, name: matched?.name || name })) {
      throw new Error(`${name} is not in the school subject catalog.`);
    }
    const displayName = name || matched?.name || existing?.name || "";
    if (seenNames.has(displayName.toLowerCase())) throw new Error(`${displayName} is already used in Class ${gradeName}.`);
    seenNames.add(displayName.toLowerCase());
    const code = String(existing?.code || matched?.code || s.code || catalogEntryFromName(displayName).code);
    return {
      id: s.id || existing?.id,
      previousCode: previous,
      code,
      name: displayName,
      weightage: Math.max(0, Number(s.weightage) || 0),
    };
  });
  if (weights.length) await assertWeightsFitWeek(weights);
  for (const section of sections) {
    const classLabel = `${section.name}-${section.section}`;
    const keepIds = new Set(
      weights
        .map((row) => matchSectionSubject(section.subjects, row, section.id === classId)?.id)
        .filter((id): id is string => Boolean(id))
    );
    for (const subject of section.subjects) {
      if (keepIds.has(subject.id)) continue;
      const examCount = await prisma.exam.count({ where: { subjectId: subject.id } });
      if (examCount) {
        throw new Error(
          `${subject.name} can't be removed from ${classLabel}: it has ${examCount} exam ${examCount === 1 ? "paper" : "papers"}. Delete ${examCount === 1 ? "that paper" : "those papers"} in Exams first, or keep ${subject.name}.`
        );
      }
    }
  }
  for (const section of sections) {
    const classLabel = `${section.name}-${section.section}`;
    const keepIds = new Set(
      weights
        .map((row) => matchSectionSubject(section.subjects, row, section.id === classId)?.id)
        .filter((id): id is string => Boolean(id))
    );
    for (const subject of section.subjects) {
      if (keepIds.has(subject.id)) continue;
      await unloadClassSubject({
        id: subject.id,
        code: subject.code,
        name: subject.name,
        classId: subject.classId,
        classLabel,
      });
    }
    const current = await prisma.subject.findMany({ where: { classId: section.id } });
    for (const row of weights) {
      const existing = matchSectionSubject(current, row, section.id === classId);
      if (existing) {
        const previousCode = existing.code;
        const previousName = existing.name;
        await prisma.subject.update({
          where: { id: existing.id },
          data: { code: row.code, name: row.name, weightage: row.weightage },
        });
        if (previousCode !== row.code || previousName !== row.name) {
          await prisma.teacherSkill.updateMany({
            where: { classId: section.id, subjectName: { in: [previousCode, previousName] } },
            data: { subjectName: row.name },
          });
        }
      } else {
        await prisma.subject.create({
          data: { classId: section.id, code: row.code, name: row.name, weightage: row.weightage },
        });
      }
    }
  }
  const nextCatalog = [...catalog];
  for (const row of weights) {
    const idx = nextCatalog.findIndex((entry) => entry.name.trim().toLowerCase() === row.name.trim().toLowerCase());
    if (idx >= 0) nextCatalog[idx] = { code: nextCatalog[idx].code, name: row.name };
  }
  if (JSON.stringify(nextCatalog) !== JSON.stringify(catalog)) {
    await prisma.schoolConfig.update({
      where: { id: "school" },
      data: { subjectCatalog: serializeSubjectCatalog(nextCatalog) },
    });
  }
}

export async function setTeacherResourcesCore(
  user: AccessUser,
  input: {
    teacherId: string;
    name?: string;
    qualification?: string[] | string;
    qualificationNotes?: string;
    offers?: { subjectName?: string; subjectCode?: string; classId: string }[];
    /** Activities they take, per class (Games in 1-A…), like subject offers. Left as they are when not sent. */
    activities?: { name: string; classId: string }[];
  }
) {
  need(user, "staff.edit");
  const teacherId = input.teacherId;
  if (!teacherId) throw new Error("Teacher required");
  const teacher = await prisma.teacher.findUnique({ where: { id: teacherId }, select: { userId: true } });
  if (!teacher) throw new Error("Teacher required");
  const name = (input.name || "").trim();
  if (name) await prisma.user.update({ where: { id: teacher.userId }, data: { name } });
  const tags = Array.isArray(input.qualification)
    ? input.qualification
    : input.qualification
      ? [input.qualification]
      : [];
  const qualification = formatQualification(tags, input.qualificationNotes || "");
  const { cleanTeacherActivities } = await import("./school-activities");
  const activities = await cleanTeacherActivities(input.activities);
  await prisma.teacher.update({ where: { id: teacherId }, data: { qualification, ...(activities != null ? { activities } : {}) } });
  const offers = await catalogTeacherOffers(input.offers);
  const classIds = [...new Set(offers.map((o) => o.classId))];
  await prisma.teacherSkill.deleteMany({ where: { teacherId } });
  await prisma.teacherClass.deleteMany({ where: { teacherId } });
  if (offers.length) {
    await prisma.teacherSkill.createMany({
      data: offers.map((o) => ({ teacherId, subjectName: o.subjectName, classId: o.classId })),
    });
  }
  if (classIds.length) {
    await prisma.teacherClass.createMany({
      data: classIds.map((classId) => ({ teacherId, classId })),
    });
  }
  await assignSubjectTeachers(teacherId, offers);
}

/**
 * Timetable → "Add teacher to 2-A": set which subjects one teacher takes in ONE class. Their other classes,
 * name and qualification stay as they are. A subject gets this teacher as its subject teacher only if it has none.
 */
export async function setTeacherClassSubjectsCore(
  user: AccessUser,
  input: { teacherId?: string; classId?: string; subjects?: string[] }
) {
  need(user, "staff.edit");
  const teacherId = String(input.teacherId || "");
  const classId = String(input.classId || "");
  const teacher = await prisma.teacher.findUnique({ where: { id: teacherId }, select: { id: true, user: { select: { name: true } } } });
  if (!teacher) throw new Error("Teacher not found.");
  const klass = await prisma.class.findFirst({ where: { id: classId, archivedAt: null }, select: { id: true, name: true, section: true } });
  if (!klass) throw new Error("Class not found.");
  const names = [...new Set((input.subjects || []).map((n) => String(n || "").trim()).filter(Boolean))];
  const offers = await catalogTeacherOffers(names.map((subjectName) => ({ subjectName, classId })));
  await prisma.teacherSkill.deleteMany({ where: { teacherId, classId } });
  if (offers.length) {
    await prisma.teacherSkill.createMany({ data: offers.map((o) => ({ teacherId, subjectName: o.subjectName, classId })) });
    const linked = await prisma.teacherClass.findFirst({ where: { teacherId, classId }, select: { teacherId: true } });
    if (!linked) await prisma.teacherClass.create({ data: { teacherId, classId } });
    for (const o of offers) {
      await prisma.subject.updateMany({ where: { id: o.subjectId, teacherId: null }, data: { teacherId } });
    }
  } else {
    await prisma.teacherClass.deleteMany({ where: { teacherId, classId } });
  }
  return { name: teacher.user.name, classLabel: `${klass.name}-${klass.section}`, subjects: offers.map((o) => o.subjectName) };
}

export async function saveSchoolClockCore(
  user: AccessUser,
  input: {
    weekdays: number[];
    periods: { id: string; name: string; startsAt: string; endsAt: string; isBreak?: boolean; sortOrder?: number }[];
  }
) {
  needSchoolScope(user, "timetable.edit");
  const days = [...new Set((input.weekdays || []).map(Number).filter((n) => n >= 1 && n <= 7))].sort((a, b) => a - b);
  await prisma.$transaction(async (tx) => {
    await tx.schoolConfig.upsert({
      where: { id: "school" },
      update: { weekdays: JSON.stringify(days.length ? days : [1, 2, 3, 4, 5, 6]) },
      create: { id: "school", weekdays: JSON.stringify(days.length ? days : [1, 2, 3, 4, 5, 6]) },
    });
    for (const p of input.periods || []) {
      await tx.period.update({
        where: { id: p.id },
        data: {
          name: p.name || "Period",
          startsAt: p.startsAt || "09:00",
          endsAt: p.endsAt || "09:40",
          isBreak: Boolean(p.isBreak),
          ...(p.sortOrder != null ? { sortOrder: p.sortOrder } : {}),
        },
      });
    }
  });
  await markOnboardingConfigured(user, "working_days");
}

export async function addPeriodCore(
  user: AccessUser,
  input: { name?: string; startsAt?: string; endsAt?: string; isBreak?: boolean }
) {
  needSchoolScope(user, "timetable.edit");
  const last = await prisma.period.aggregate({ _max: { sortOrder: true } });
  const period = await prisma.period.create({
    data: {
      name: input.name || "Period",
      startsAt: input.startsAt || "09:00",
      endsAt: input.endsAt || "09:40",
      isBreak: Boolean(input.isBreak),
      sortOrder: (last._max.sortOrder ?? 0) + 1,
    },
  });
  await markOnboardingConfigured(user, "working_days");
  return {
    period: {
      id: period.id,
      name: period.name,
      startsAt: period.startsAt,
      endsAt: period.endsAt,
      isBreak: period.isBreak,
      sortOrder: period.sortOrder,
    },
  };
}

/**
 * Bell times in one go (Quick setup, add-in-between, delete, Save): the list is the whole day in order.
 * Rows with an id are updated, rows without are created, periods left out are deleted. Deleting a period
 * that has lessons needs force (its lessons go with it); otherwise it stops with "LESSONS|…" for the app to confirm.
 */
export async function applySchoolClockCore(
  user: AccessUser,
  input: {
    weekdays?: number[];
    periods?: { id?: string; name?: string; startsAt?: string; endsAt?: string; isBreak?: boolean }[];
    force?: boolean;
  }
) {
  needSchoolScope(user, "timetable.edit");
  const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
  const rows = (input.periods || []).map((p, i) => ({
    id: p.id && !String(p.id).startsWith("new-") ? String(p.id) : "",
    name: String(p.name || "").trim() || (p.isBreak ? "Break" : `Period ${i + 1}`),
    startsAt: String(p.startsAt || ""),
    endsAt: String(p.endsAt || ""),
    isBreak: Boolean(p.isBreak),
  }));
  for (const r of rows) {
    if (!hm.test(r.startsAt) || !hm.test(r.endsAt)) throw new Error(`${r.name}: use times like 09:00.`);
    if (r.endsAt <= r.startsAt) throw new Error(`${r.name} must end after it starts.`);
  }
  const existing = await prisma.period.findMany({ select: { id: true, name: true } });
  const keep = new Set(rows.map((r) => r.id).filter(Boolean));
  const removing = existing.filter((p) => !keep.has(p.id));
  if (removing.length && !input.force) {
    const slots = await prisma.timetableSlot.findMany({
      where: { periodId: { in: removing.map((p) => p.id) } },
      select: { periodId: true, classId: true },
    });
    if (slots.length) {
      const names = removing.filter((p) => slots.some((x) => x.periodId === p.id)).map((p) => p.name);
      const classes = new Set(slots.map((x) => x.classId)).size;
      throw new Error(`LESSONS|${names.join(", ")}|${slots.length}|${classes}`);
    }
  }
  const days = input.weekdays
    ? [...new Set(input.weekdays.map(Number).filter((n) => n >= 1 && n <= 7))].sort((a, b) => a - b)
    : null;
  if (days) {
    await prisma.schoolConfig.upsert({
      where: { id: "school" },
      update: { weekdays: JSON.stringify(days.length ? days : [1, 2, 3, 4, 5, 6]) },
      create: { id: "school", weekdays: JSON.stringify(days.length ? days : [1, 2, 3, 4, 5, 6]) },
    });
  }
  if (removing.length) await prisma.period.deleteMany({ where: { id: { in: removing.map((p) => p.id) } } });
  let order = 1;
  for (const r of rows) {
    const data = { name: r.name, startsAt: r.startsAt, endsAt: r.endsAt, isBreak: r.isBreak, sortOrder: order++ };
    if (r.id && existing.some((p) => p.id === r.id)) await prisma.period.update({ where: { id: r.id }, data });
    else await prisma.period.create({ data });
  }
  await markOnboardingConfigured(user, "working_days");
  return { periods: rows.length, removed: removing.length };
}

export async function deletePeriodCore(user: AccessUser, input: { id: string }) {
  needSchoolScope(user, "timetable.edit");
  if (!input.id) throw new Error("Period required");
  await prisma.period.delete({ where: { id: input.id } });
}

export async function saveRoomsCore(
  user: AccessUser,
  input: { rooms: { id: string; name: string; kind?: string }[] }
) {
  needSchoolScope(user, "timetable.edit");
  await prisma.$transaction(async (tx) => {
    for (const r of input.rooms || []) {
      await tx.room.update({
        where: { id: r.id },
        data: {
          name: (r.name || "").trim(),
          kind: ((r.kind || "CLASSROOM") as RoomKind) || "CLASSROOM",
        },
      });
    }
  });
}

export async function addRoomCore(user: AccessUser, input: { name: string; kind?: string }) {
  needSchoolScope(user, "timetable.edit");
  const name = (input.name || "").trim();
  if (!name) throw new Error("Room name required");
  await prisma.room.create({
    data: {
      name,
      kind: ((input.kind || "CLASSROOM") as RoomKind) || "CLASSROOM",
    },
  });
}

export async function deleteRoomCore(user: AccessUser, input: { id: string }) {
  needSchoolScope(user, "timetable.edit");
  if (!input.id) throw new Error("Room required");
  await prisma.timetableSlot.updateMany({ where: { roomId: input.id }, data: { roomId: null } });
  await prisma.room.delete({ where: { id: input.id } });
}

export async function createSchoolSessionCore(
  user: AccessUser,
  input: { startsOn?: string; endsOn?: string; copyFromId?: string; makeCurrent?: boolean }
) {
  need(user, "school.edit");
  const session = await createSchoolSession({
    startsOn: input.startsOn || "",
    endsOn: input.endsOn || "",
    copyFromId: input.copyFromId || undefined,
    makeCurrent: Boolean(input.makeCurrent),
  });
  await markOnboardingConfigured(user, `sessions:${session.id}`);
  return session;
}

export async function setCurrentSchoolSessionCore(user: AccessUser, input: { sessionId?: string }) {
  need(user, "school.edit");
  const session = await setCurrentSchoolSession(String(input.sessionId || ""));
  await markOnboardingConfigured(user, `sessions:${session.id}`);
}

export async function deleteSchoolSessionCore(user: AccessUser, input: { sessionId?: string }) {
  need(user, "school.edit");
  await deleteSchoolSession(String(input.sessionId || ""));
}

/**
 * One holiday, or a range ("Chhath Puja", 2–9 Nov): one row per day, so exams and attendance skip each day.
 * Each day goes to the school year that holds its date — nobody has to pick the year.
 */
export async function addSchoolHolidayCore(user: AccessUser, input: { date?: string; toDate?: string; name?: string }) {
  need(user, "school.edit");
  const date = String(input.date || "").slice(0, 10);
  const toDate = String(input.toDate || "").slice(0, 10) || date;
  const name = String(input.name || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) throw new Error("Date and name are required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(toDate) || toDate < date) throw new Error("The end date must be on or after the start date.");
  const days: string[] = [];
  for (let d = new Date(`${date}T00:00:00Z`); d.toISOString().slice(0, 10) <= toDate; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
    if (days.length > 62) throw new Error("A holiday can be at most 62 days long.");
  }
  await ensureSchoolSessions();
  const years = await prisma.schoolSession.findMany({ select: { id: true, label: true, startsOn: true, endsOn: true } });
  const yearOf = (day: string) => years.find((y) => y.startsOn && y.endsOn && y.startsOn <= day && day <= y.endsOn);
  const missing = days.find((day) => !yearOf(day));
  if (missing) throw new Error(`No school year covers ${missing}. Add that year under Sessions first.`);
  for (const day of days) {
    const sessionId = yearOf(day)!.id;
    const existing = await prisma.schoolHoliday.findUnique({ where: { sessionId_date: { sessionId, date: day } } });
    const merged =
      existing && existing.name !== name && !existing.name.split(" · ").includes(name)
        ? `${existing.name} · ${name}`
        : name;
    await prisma.schoolHoliday.upsert({
      where: { sessionId_date: { sessionId, date: day } },
      update: { name: existing ? merged : name },
      create: { sessionId, date: day, name, source: "manual" },
    });
  }
  const first = yearOf(days[0])!;
  return { sessionId: first.id, label: first.label };
}

/** Removes one holiday day, or every day of a range (ids). */
export async function deleteSchoolHolidayCore(user: AccessUser, input: { id?: string; ids?: string[] }) {
  need(user, "school.edit");
  const ids = [...new Set([String(input.id || ""), ...(Array.isArray(input.ids) ? input.ids.map(String) : [])].filter(Boolean))];
  if (!ids.length) throw new Error("Holiday required");
  await prisma.schoolHoliday.deleteMany({ where: { id: { in: ids } } });
}

export async function importSchoolHolidaysCore(user: AccessUser, input: { pasted?: string }) {
  need(user, "school.edit");
  const text = String(input.pasted || "");
  const rows = parseHolidayText(text);
  if (!rows.length) throw new Error("No holidays found. Use a CSV (date, name) or an .ics calendar.");
  // Each date goes into the school year that holds it.
  await ensureSchoolSessions();
  const years = await prisma.schoolSession.findMany({ select: { id: true, startsOn: true, endsOn: true } });
  const yearOf = (day: string) => years.find((y) => y.startsOn && y.endsOn && y.startsOn <= day && day <= y.endsOn)?.id;
  const existing = await prisma.schoolHoliday.findMany({ where: { sessionId: { in: years.map((y) => y.id) } } });
  const byKey = new Map(existing.map((h) => [`${h.sessionId}:${h.date}`, h]));
  const source = /BEGIN:VEVENT/i.test(text) ? "ics" : "csv";
  let added = 0;
  const noYear: string[] = [];
  for (const row of rows) {
    const sessionId = yearOf(row.date);
    if (!sessionId) {
      noYear.push(row.date);
      continue;
    }
    const prev = byKey.get(`${sessionId}:${row.date}`);
    if (!prev) {
      await prisma.schoolHoliday.create({ data: { sessionId, date: row.date, name: row.name, source } });
      added += 1;
      continue;
    }
    if (prev.name === row.name || prev.name.split(" · ").includes(row.name)) continue;
    await prisma.schoolHoliday.update({ where: { id: prev.id }, data: { name: `${prev.name} · ${row.name}` } });
    added += 1;
  }
  if (!added && noYear.length) throw new Error(`No school year covers ${noYear[0]}. Add that year under Sessions first.`);
  if (!added) throw new Error("Those dates are already on the calendar.");
}

export async function saveGradePolicyCore(
  user: AccessUser,
  input: {
    passPercent?: number;
    showRank?: boolean;
    bands?: { min?: number; grade?: string }[];
    reportCardPaidMonths?: number;
    reportCardUnpaidMonths?: number;
    admitCardPendingMonths?: number;
  }
) {
  need(user, "exams.edit", "school.edit");
  const passPercent = Math.max(0, Math.min(100, Math.round(Number(input.passPercent || 33))));
  const showRank = Boolean(input.showRank);
  const reportCardPaidMonths = Math.max(0, Math.min(24, Math.floor(Number(input.reportCardPaidMonths) || 0)));
  const reportCardUnpaidMonths = Math.max(0, Math.min(24, Math.floor(Number(input.reportCardUnpaidMonths) || 0)));
  const admitCardPendingMonths = Math.max(0, Math.min(24, Math.floor(Number(input.admitCardPendingMonths) || 0)));
  const cleaned = (Array.isArray(input.bands) ? input.bands : [])
    .map((b) => ({
      min: Math.max(0, Math.min(100, Math.round(Number(b.min) || 0))),
      grade: String(b.grade || "").trim(),
    }))
    .filter((b) => b.grade)
    .sort((a, b) => b.min - a.min);
  const existing = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { feeCatalogJson: true } });
  const feeCatalogJson = serializeFeeCatalogState({
    ...parseFeeCatalogState(existing?.feeCatalogJson),
    resultsUnpaidMonths: reportCardUnpaidMonths,
  });
  await prisma.schoolConfig.upsert({
    where: { id: "school" },
    update: {
      passPercent,
      showRank,
      reportCardPaidMonths,
      admitCardPendingMonths,
      gradeBandsJson: JSON.stringify(cleaned),
      feeCatalogJson,
    },
    create: {
      id: "school",
      passPercent,
      showRank,
      reportCardPaidMonths,
      admitCardPendingMonths,
      gradeBandsJson: JSON.stringify(cleaned),
      feeCatalogJson,
    },
  });
}

export async function saveExamPlanCore(
  user: AccessUser,
  input: { sessionId?: string; plan?: unknown }
) {
  need(user, "exams.edit", "school.edit");
  const sessionId = String(input.sessionId || "");
  if (!sessionId) throw new Error("Session required");
  const raw = Array.isArray(input.plan) ? input.plan : [];
  if (!raw.length) throw new Error("Keep at least one sitting in the year plan");
  if (raw.length > 20) throw new Error("A year plan can have at most 20 sittings");
  if (raw.some((row) => !row || typeof row !== "object")) throw new Error("Each sitting must be a valid row");
  const drafts = raw as Record<string, unknown>[];
  if (drafts.some((row) => !String(row.name || "").trim())) throw new Error("Give every sitting a name");
  if (drafts.some((row) => String(row.name || "").trim().length > 80)) throw new Error("Sitting names must be 80 characters or less");
  if (drafts.some((row) => !Number.isInteger(Number(row.weight)) || Number(row.weight) < 1 || Number(row.weight) > 100)) {
    throw new Error("Each result weight must be a whole number from 1% to 100%");
  }
  if (drafts.some((row) => !Number.isInteger(Number(row.maxMarks)) || Number(row.maxMarks) < 1 || Number(row.maxMarks) > 1000)) {
    throw new Error("Maximum marks must be a whole number from 1 to 1,000");
  }
  if (drafts.some((row) => !String(row.expectedPeriod || "").trim())) throw new Error("Add an expected period for every sitting");
  if (drafts.some((row) => String(row.expectedPeriod || "").trim().length > 40)) throw new Error("Expected periods must be 40 characters or less");
  const items = parseExamPlan(JSON.stringify(input.plan || []), false);
  if (examPlanWeight(items) !== 100) throw new Error("Result weights must add up to exactly 100%");
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new Error("Each sitting must have a unique id");
  if (new Set(items.map((item) => item.name.toLowerCase())).size !== items.length) throw new Error("Sitting names must be unique");
  await prisma.schoolSession.update({
    where: { id: sessionId },
    data: { examPlanJson: JSON.stringify(items) },
  });
  await markOnboardingConfigured(user, `exam_plan:${sessionId}`);
}

/* ----------------------------------------------------------------------------------------------
 * Exams the school creates itself: any name, any classes, any number of times in a year.
 * "Counts in final result" is a % (0 = not counted, e.g. a class test).
 * -------------------------------------------------------------------------------------------- */

async function examYearPlan(sessionId: string) {
  const session = await prisma.schoolSession.findUnique({ where: { id: sessionId } });
  if (!session) throw new Error("Pick a year");
  const used = await prisma.examSeries.findMany({ where: { sessionId }, select: { planItemId: true } });
  return { session, plan: effectiveExamPlan(session.examPlanJson, used.map((row) => row.planItemId)) };
}

function cleanExamItem(input: { name?: string; maxMarks?: number | string; weight?: number | string; classIds?: unknown; expectedPeriod?: string }) {
  const name = String(input.name || "").replace(/\s+/g, " ").trim();
  if (!name) throw new Error("Give the exam a name");
  if (name.length > 80) throw new Error("Keep the exam name under 80 characters");
  const maxMarks = Math.round(Number(input.maxMarks));
  if (!Number.isFinite(maxMarks) || maxMarks < 1 || maxMarks > 1000) throw new Error("Max marks must be from 1 to 1,000");
  const weight = Math.round(Number(input.weight || 0));
  if (!Number.isFinite(weight) || weight < 0 || weight > 100) throw new Error("Final result share must be from 0% to 100%");
  const classIds = Array.isArray(input.classIds) ? [...new Set(input.classIds.map(String).filter(Boolean))] : [];
  const expectedPeriod = String(input.expectedPeriod || "").trim().slice(0, 40);
  return { name, maxMarks, weight, classIds, expectedPeriod };
}

export async function createExamCore(
  user: AccessUser,
  input: { sessionId?: string; name?: string; maxMarks?: number; weight?: number; classIds?: string[]; expectedPeriod?: string }
) {
  need(user, "exams.edit");
  const { session, plan } = await examYearPlan(String(input.sessionId || ""));
  const item = cleanExamItem(input);
  if (plan.length >= 60) throw new Error("A year can have up to 60 exams");
  const id = `exam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const next = [...plan, { id, kind: "custom", ...item }];
  await prisma.schoolSession.update({ where: { id: session.id }, data: { examPlanJson: JSON.stringify(next) } });
  return { id };
}

export async function updateExamItemCore(
  user: AccessUser,
  input: { sessionId?: string; id?: string; name?: string; maxMarks?: number; weight?: number; classIds?: string[]; expectedPeriod?: string }
) {
  need(user, "exams.edit");
  const { session, plan } = await examYearPlan(String(input.sessionId || ""));
  const id = String(input.id || "");
  const current = plan.find((row) => row.id === id);
  if (!current) throw new Error("Exam not found");
  const item = cleanExamItem({ expectedPeriod: current.expectedPeriod, ...input });
  const next = plan.map((row) => (row.id === id ? { ...row, ...item } : row));
  await prisma.schoolSession.update({ where: { id: session.id }, data: { examPlanJson: JSON.stringify(next) } });
  // Series carry the exam name for papers and report cards.
  if (item.name !== current.name) {
    await prisma.examSeries.updateMany({ where: { sessionId: session.id, planItemId: id }, data: { name: item.name } });
  }
}

export async function deleteExamItemCore(user: AccessUser, input: { sessionId?: string; id?: string }) {
  need(user, "exams.edit");
  const { session, plan } = await examYearPlan(String(input.sessionId || ""));
  const id = String(input.id || "");
  if (!plan.some((row) => row.id === id)) throw new Error("Exam not found");
  const series = await prisma.examSeries.findMany({ where: { sessionId: session.id, planItemId: id }, select: { id: true } });
  if (series.length) {
    const marks = await prisma.examResult.count({ where: { exam: { seriesId: { in: series.map((row) => row.id) } } } });
    if (marks) throw new Error("This exam already has marks, so it can't be deleted.");
    await prisma.examSeries.deleteMany({ where: { id: { in: series.map((row) => row.id) } } });
  }
  const next = plan.filter((row) => row.id !== id);
  await prisma.schoolSession.update({ where: { id: session.id }, data: { examPlanJson: JSON.stringify(next) } });
}

/** One tap: add the standard CBSE exams (skips any already in the year). */
export async function addCbseExamsCore(user: AccessUser, input: { sessionId?: string }) {
  need(user, "exams.edit");
  const { session, plan } = await examYearPlan(String(input.sessionId || ""));
  const have = new Set(plan.map((row) => row.name.toLowerCase()));
  const add = DEFAULT_EXAM_PLAN.filter((row) => !have.has(row.name.toLowerCase()) && !plan.some((p) => p.id === row.id)).map((row) => ({ ...row, classIds: [] as string[] }));
  if (!add.length) return { added: 0 };
  await prisma.schoolSession.update({ where: { id: session.id }, data: { examPlanJson: JSON.stringify([...plan, ...add]) } });
  return { added: add.length };
}

async function needExamClass(user: AccessUser, classId: string, mode: "mark" | "run" = "mark") {
  need(user, "exams.edit", "marks.enter", "exams.teach");
  if (user.portal === "OFFICE" && can(user, "exams.edit")) return;
  const teacher = await prisma.teacher.findUnique({
    where: { userId: user.id },
    include: { subjects: true, classes: true },
  });
  if (!teacher) throw new Error("Not your class");
  const linked =
    teacher.subjects.some((s) => s.classId === classId) ||
    teacher.classes.some((c) => c.classId === classId);
  const assigned = linked
    ? 1
    : await prisma.exam.count({
        where: {
          classId,
          OR: [
            { teacherId: teacher.id },
            { setterId: teacher.id },
            { evaluators: { some: { teacherId: teacher.id } } },
          ],
        },
      });
  if (!assigned) throw new Error("Not your class");
  if (mode === "run" && !teacher.classes.some((c) => c.classId === classId && c.classTeacher)) {
    throw new Error("Only the class teacher or admin can do that");
  }
}

type SeriesPaperInput = {
  subjectId?: string;
  teacherId?: string | null;
  setterId?: string | null;
  maxMarks?: number;
  date?: string;
  paperDueOn?: string;
  copiesDueOn?: string;
  resultOn?: string;
};

function examDateFields(paper: {
  date: string;
  paperDueOn?: string;
  copiesDueOn?: string;
  resultOn?: string;
  teacherId?: string | null;
  setterId?: string | null;
}) {
  // Order is fixed: question paper ready → exam day → copies checked.
  const examDay = String(paper.date || "").slice(0, 10);
  if (paper.paperDueOn && examDay && paper.paperDueOn.slice(0, 10) > examDay) {
    throw new Error("Paper ready date must be before the exam date.");
  }
  if (paper.copiesDueOn && examDay && paper.copiesDueOn.slice(0, 10) < examDay) {
    throw new Error("Checking due date must be after the exam date.");
  }
  const teacherId = paper.teacherId || null;
  return {
    date: new Date(paper.date),
    paperDueOn: paper.paperDueOn ? new Date(paper.paperDueOn) : null,
    copiesDueOn: paper.copiesDueOn ? new Date(paper.copiesDueOn) : null,
    resultOn: paper.resultOn ? new Date(paper.resultOn) : null,
    teacherId,
    setterId: paper.setterId || teacherId,
  };
}

function cadenceForKind(kind: string): PaperCadence {
  return kind === "unit" ? "same" : "school";
}

export async function createExamSeriesCore(
  user: AccessUser,
  input: {
    classId: string;
    sessionId: string;
    name?: string;
    planItemId?: string;
    papers?: SeriesPaperInput[];
    startsOn?: string;
    history?: boolean;
  }
) {
  const classId = String(input.classId || "");
  const sessionId = String(input.sessionId || "");
  if (!classId || !sessionId) throw new Error("Class and session required");
  await needExamClass(user, classId, "run");

  const session = await prisma.schoolSession.findUnique({ where: { id: sessionId } });
  if (!session) throw new Error("Session missing");
  const plan = parseExamPlan(session.examPlanJson);
  const planItemId = String(input.planItemId || "").trim();
  const item = planItemId ? plan.find((row) => row.id === planItemId) : undefined;
  const name = String(input.name || "").trim() || item?.name || "Term 1";

  const subjects = await prisma.subject.findMany({
    where: { classId },
    orderBy: { name: "asc" },
  });
  if (!subjects.length) throw new Error("Add subjects for this class first. Exam papers need a subject list.");

  let papers = (Array.isArray(input.papers) ? input.papers : [])
    .map((row) => {
      const teacherId = String(row.teacherId || "") || null;
      return {
        subjectId: String(row.subjectId || ""),
        teacherId,
        setterId: String(row.setterId || "") || teacherId,
        maxMarks: Math.max(1, Math.round(Number(row.maxMarks) || 0)),
        date: String(row.date || "").slice(0, 10),
        paperDueOn: String(row.paperDueOn || "").slice(0, 10),
        copiesDueOn: String(row.copiesDueOn || "").slice(0, 10),
        resultOn: String(row.resultOn || "").slice(0, 10),
      };
    })
    .filter((row) => row.subjectId && row.maxMarks && row.date);

  if (!papers.length) {
    const [config, holidays] = await Promise.all([
      prisma.schoolConfig.findUnique({ where: { id: "school" } }),
      prisma.schoolHoliday.findMany({ where: { sessionId }, orderBy: { date: "asc" } }),
    ]);
    const calendar = {
      weekdays: parseWeekdays(config?.weekdays),
      holidays: holidays.map((h) => ({ date: h.date, name: h.name })),
    };
    const rawStart = String(input.startsOn || "").slice(0, 10);
    const start = snapToSchoolDay(
      /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : addDays(ymd(new Date()), 14),
      calendar
    );
    const dates = paperDates(subjects.length, start, cadenceForKind(item?.kind || "term1"), calendar);
    const maxMarks = item?.maxMarks ?? 80;
    papers = subjects.map((subject, i) => {
      const examDate = dates[i] || start;
      return {
        subjectId: subject.id,
        teacherId: subject.teacherId,
        setterId: subject.teacherId,
        maxMarks,
        date: examDate,
        paperDueOn: addDays(examDate, -7),
        copiesDueOn: addDays(examDate, 7),
        resultOn: addDays(examDate, 14),
      };
    });
  }

  if (!papers.length) throw new Error("Pick at least one subject");
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const skillTeachers = await teacherIdsBySubjectName(classId, subjects.map((subject) => subject.name));
  const today = ymd(new Date());
  const history = Boolean(input.history) || papers.every((paper) => paper.date && paper.date < today);
  function resolvedTeacher(subjectId: string, requested?: string | null) {
    const subject = byId.get(subjectId);
    return requested || (subject ? skillTeachers.get(subject.name) : undefined) || (history ? null : subject?.teacherId) || null;
  }
  papers = papers.map((p) => {
    const teacherId = resolvedTeacher(p.subjectId, p.teacherId);
    return { ...p, teacherId, setterId: p.setterId || teacherId };
  });
  const covered = new Set(papers.map((p) => p.subjectId));
  const lastDate = papers.map((p) => p.date).filter(Boolean).sort().at(-1) || today;
  let extra = 1;
  for (const subject of subjects) {
    if (covered.has(subject.id)) continue;
    const examDate = addDays(lastDate, extra);
    extra += 1;
    const teacherId = resolvedTeacher(subject.id, null);
    papers.push({
      subjectId: subject.id,
      teacherId,
      setterId: teacherId,
      maxMarks: item?.maxMarks ?? papers[0]?.maxMarks ?? 80,
      date: examDate,
      paperDueOn: addDays(examDate, -7),
      copiesDueOn: addDays(examDate, 7),
      resultOn: addDays(examDate, 14),
    });
  }
  if (!history) {
    const missing = [...new Set(papers.filter((p) => !p.teacherId).map((p) => byId.get(p.subjectId)?.name).filter(Boolean))];
    if (missing.length) {
      throw new Error(`Schedule not saved. Assign teachers to ${missing.join(", ")} on Staff first (class and subject).`);
    }
  }
  const clash = await prisma.examSeries.findFirst({ where: { classId, sessionId, name } });
  if (clash) throw new Error(`${name} already exists for this class and session.`);
  if (planItemId) {
    const taken = await prisma.examSeries.findFirst({ where: { classId, sessionId, planItemId } });
    if (taken) throw new Error(`${taken.name} is already scheduled for this class.`);
  }

  await prisma.examSeries.create({
    data: {
      classId,
      sessionId,
      planItemId,
      name,
      exams: {
        create: papers.flatMap((p) => {
          const subject = byId.get(p.subjectId);
          if (!subject) return [];
          return [
            {
              orgId: user.orgId ?? null,
              title: `${name} · ${subject.name}`,
              subjectId: subject.id,
              classId,
              maxMarks: p.maxMarks,
              ...examDateFields({
                ...p,
                teacherId: p.teacherId,
                setterId: p.setterId || p.teacherId,
              }),
            },
          ];
        }),
      },
    },
  });
  const created = await prisma.examSeries.findFirst({
    where: { classId, sessionId, name },
    select: { id: true },
  });
  if (created) {
    await notifySeriesAssigned(created.id, user.id);
  }
}

export async function publishExamSeriesCore(
  user: AccessUser,
  input: { seriesId: string; publish?: boolean | string | number }
) {
  const seriesId = String(input.seriesId || "");
  if (!seriesId) throw new Error("Series required");
  const series = await prisma.examSeries.findUnique({ where: { id: seriesId } });
  if (!series) throw new Error("Series not found");
  await needExamClass(user, series.classId, "run");
  const on = input.publish !== false && input.publish !== "0" && input.publish !== 0;
  await prisma.examSeries.update({
    where: { id: seriesId },
    data: { publishedAt: on ? new Date() : null },
  });
  if (on) await notifySchedulePublished(seriesId, user.id);
}

export async function deleteExamSeriesCore(user: AccessUser, input: { seriesId: string }) {
  const seriesId = String(input.seriesId || "");
  if (!seriesId) throw new Error("Series required");
  const series = await prisma.examSeries.findUnique({ where: { id: seriesId } });
  if (!series) throw new Error("Series not found");
  await needExamClass(user, series.classId, "run");
  await prisma.examSeries.delete({ where: { id: seriesId } });
}

export async function saveSchoolPayrollRulesCore(
  user: AccessUser,
  input: {
    startTime?: string;
    endTime?: string;
    graceMinutes?: number;
    freeLateCount?: number;
    lateDeductionMode?: string;
    lateDeductionAmount?: number;
    lateDayFraction?: number;
    latesPerLeaveDay?: number;
    latePenaltyDays?: number;
    salaryBasis?: string;
    fixedMonthDays?: number;
    paidWeeklyOffs?: boolean;
    paidHolidays?: boolean;
    sandwichRule?: boolean;
    unmarkedAs?: string;
    halfDayCredit?: number;
  }
) {
  need(user, "school.edit", "staff.edit");
  const existing = await prisma.schoolConfig.findUnique({ where: { id: "school" } });
  const next = parsePayrollRules(
    JSON.stringify({
      ...parsePayrollRules(existing?.payrollJson),
      startTime: input.startTime,
      endTime: input.endTime,
      graceMinutes: input.graceMinutes,
      freeLateCount: input.freeLateCount,
      lateDeductionMode: "NONE",
      lateDeductionAmount: 0,
      lateDayFraction: 0,
      latesPerLeaveDay: input.latesPerLeaveDay,
      latePenaltyDays: input.latePenaltyDays,
      salaryBasis: input.salaryBasis,
      fixedMonthDays: input.fixedMonthDays,
      paidWeeklyOffs: input.paidWeeklyOffs,
      paidHolidays: input.paidHolidays,
      sandwichRule: input.sandwichRule,
      unmarkedAs: input.unmarkedAs,
      halfDayCredit: input.halfDayCredit === 0 || input.halfDayCredit === 0.5 || input.halfDayCredit === 1 ? input.halfDayCredit : undefined,
    })
  );
  await prisma.schoolConfig.upsert({
    where: { id: "school" },
    update: { payrollJson: JSON.stringify(next) },
    create: { id: "school", payrollJson: JSON.stringify(next) },
  });
  let updated = 0;
  try {
    const days = await prisma.staffDay.findMany({ where: { inAt: { not: "" } } });
    const spans = await loadShiftSpans();
    for (const row of days) {
      if (row.status === AttendanceStatus.LEAVE) continue;
      // Days worked in a shift follow the shift's time, not the school's.
      const key = row.teacherId ? personKey("teacher", row.teacherId) : personKey("staff", row.staffId || "");
      if (shiftOn(spans.get(key), staffDayYmd(row.date))) continue;
      const hit = classifyFromIn(row.inAt, next.startTime, next.graceMinutes);
      if (!hit) continue;
      await prisma.staffDay.update({
        where: { id: row.id },
        data: {
          status: hit.status as AttendanceStatus,
          startTimeUsed: hit.startTimeUsed,
          computedStatus: hit.status as AttendanceStatus,
        },
      });
      updated += 1;
    }
  } catch (error) {
    console.error("late timing saved; in-time recheck skipped", error);
  }
  return { rules: next, reclassified: updated };
}

export async function saveLeavePolicyCore(
  user: AccessUser,
  input: {
    types?: {
      id?: string;
      name?: string;
      forTeacher?: boolean;
      forStaff?: boolean;
      forStudent?: boolean;
      eligibilityGender?: string;
      noticeDays?: number;
      yearlyCap?: number;
      creditMode?: string;
      creditAmount?: number;
      carryForward?: string;
      carryForwardCap?: number;
      prorateJoiners?: boolean;
      advanceDays?: number;
      noteRequired?: boolean;
    }[];
    leaveYearStartMonth?: number;
  }
) {
  need(user, "school.edit");
  const creditModes = new Set(["YEARLY", "MONTHLY", "QUARTERLY", "HALF_YEARLY"]);
  const carryModes = new Set(["NONE", "CAPPED", "ALL"]);
  const genderOptions = new Set(["ANY", "FEMALE", "MALE"]);
  const rows = (input.types || []).map((row, i) => ({
    id: String(row.id || "").trim(),
    name: String(row.name || "").trim() || "Leave",
    forTeacher: Boolean(row.forTeacher),
    forStaff: Boolean(row.forStaff),
    forStudent: Boolean(row.forStudent),
    eligibilityGender: genderOptions.has(String(row.eligibilityGender || "").toUpperCase())
      ? String(row.eligibilityGender).toUpperCase()
      : "ANY",
    noticeDays: Math.max(0, Math.min(30, Math.round(Number(row.noticeDays) || 0))),
    yearlyCap: Math.max(0, Math.min(365, Math.round(Number(row.yearlyCap) || 0))),
    sortOrder: i,
    creditMode: creditModes.has(String(row.creditMode || "").toUpperCase()) ? String(row.creditMode).toUpperCase() : "YEARLY",
    creditAmount: Math.max(0, Math.min(31, Math.round((Number(row.creditAmount) || 0) * 2) / 2)),
    carryForward: carryModes.has(String(row.carryForward || "").toUpperCase()) ? String(row.carryForward).toUpperCase() : "NONE",
    carryForwardCap: Math.max(0, Math.min(365, Math.round(Number(row.carryForwardCap) || 0))),
    prorateJoiners: row.prorateJoiners !== false,
    advanceDays: Math.max(0, Math.min(30, Math.round(Number(row.advanceDays) || 0))),
    noteRequired: row.noteRequired !== false,
  }));
  const before = new Map((await prisma.leaveType.findMany()).map((t) => [t.id, t]));
  if (!rows.length) throw new Error("Add at least one leave type");
  if (rows.some((r) => !r.forTeacher && !r.forStaff && !r.forStudent)) {
    throw new Error("Each type must apply to someone");
  }
  const keep = rows.filter((r) => r.id).map((r) => r.id);
  await prisma.$transaction(async (tx) => {
    // The built-in Unpaid leave type (paid: false) is managed by its own switch, never by this list.
    if (keep.length) {
      await tx.leaveType.deleteMany({ where: { id: { notIn: keep }, paid: true } });
    } else {
      await tx.leaveType.deleteMany({ where: { paid: true } });
    }
    for (const row of rows) {
      const data = {
        name: row.name,
        forTeacher: row.forTeacher,
        forStaff: row.forStaff,
        forStudent: row.forStudent,
        eligibilityGender: row.eligibilityGender,
        noticeDays: row.noticeDays,
        yearlyCap: row.yearlyCap,
        sortOrder: row.sortOrder,
        creditMode: row.creditMode,
        creditAmount: row.creditAmount,
        carryForward: row.carryForward,
        carryForwardCap: row.carryForwardCap,
        prorateJoiners: row.prorateJoiners,
        advanceDays: row.advanceDays,
        noteRequired: row.noteRequired,
      } as Record<string, unknown>;
      const prev = row.id ? before.get(row.id) : undefined;
      // A changed credit rule applies from the next credit; what was already credited stays.
      if (prev && (prev.creditMode !== row.creditMode || prev.creditAmount !== row.creditAmount || prev.yearlyCap !== row.yearlyCap || prev.prorateJoiners !== row.prorateJoiners)) {
        data.creditRuleSince = new Date();
      }
      if (row.id) {
        await tx.leaveType.upsert({ where: { id: row.id }, update: data as never, create: { id: row.id, ...data } as never });
      } else {
        await tx.leaveType.create({ data: data as never });
      }
    }
  });
  const startMonth = Math.round(Number(input.leaveYearStartMonth));
  if (startMonth >= 1 && startMonth <= 12) {
    await prisma.schoolConfig.update({ where: { id: "school" }, data: { leaveYearStartMonth: startMonth } }).catch(() => undefined);
  }
}

/**
 * Leave settings → "Unpaid leave" switch. On: teachers and staff can take any number of unpaid days
 * (no balance, salary is cut by payroll for those days). Off: hidden from applying; past requests stay.
 */
export async function setUnpaidLeaveCore(user: AccessUser, input: { on?: boolean }) {
  need(user, "school.edit");
  const on = Boolean(input.on);
  const existing = await prisma.leaveType.findFirst({ where: { paid: false }, orderBy: { sortOrder: "asc" } });
  if (existing) {
    await prisma.leaveType.update({
      where: { id: existing.id },
      data: { forTeacher: on, forStaff: on, forStudent: false, yearlyCap: 0, creditMode: "YEARLY", creditAmount: 0, noticeDays: 0 },
    });
  } else if (on) {
    await prisma.leaveType.create({
      data: {
        name: "Unpaid leave",
        paid: false,
        forTeacher: true,
        forStaff: true,
        forStudent: false,
        yearlyCap: 0,
        creditMode: "YEARLY",
        creditAmount: 0,
        noticeDays: 0,
        sortOrder: 999,
      },
    });
  }
  return { on };
}

export async function setLeaveBalancesCore(
  user: AccessUser,
  input: { rows?: { teacherId?: string; staffId?: string; typeId: string; available: number }[]; note?: string }
) {
  need(user, "staff.edit");
  const { setLeaveBalances } = await import("./leave-balance");
  return setLeaveBalances({ rows: input.rows || [], note: input.note, byUserId: user.id });
}

export async function adjustLeaveBalanceCore(
  user: AccessUser,
  input: { typeId?: string; teacherId?: string; staffId?: string; days?: number; note?: string; opening?: boolean }
) {
  need(user, "staff.edit");
  const { adjustLeaveBalance } = await import("./leave-balance");
  await adjustLeaveBalance({
    typeId: String(input.typeId || ""),
    teacherId: input.teacherId || null,
    staffId: input.staffId || null,
    days: Number(input.days),
    note: String(input.note || ""),
    opening: Boolean(input.opening),
    byUserId: user.id,
  });
}

export async function applyLeaveCore(
  user: AccessUser,
  input: { typeId?: string; from?: string; to?: string; reason?: string; studentId?: string }
) {
  const { applyLeave } = await import("./leave-actions");
  await applyLeave(user, input);
}

export async function decideLeaveCore(
  user: AccessUser,
  input: { requestId?: string; yes?: boolean }
) {
  const { decideLeave } = await import("./leave-actions");
  await decideLeave(user, input);
}

export async function assignSubstituteCore(
  user: AccessUser,
  input: { requestId?: string; slotId?: string; date?: string; substituteId?: string }
) {
  const { assignSubstitute } = await import("./leave-actions");
  await assignSubstitute(user, input);
}

export async function sendClassNoteCore(
  user: AccessUser,
  input: { studentId?: string; title?: string; body?: string }
) {
  need(user, "class.view");
  const classIds = await ownClassIdsFor(user);
  if (!classIds.length) throw new Error("When you are class teacher, notes go from here.");
  const studentId = String(input.studentId || "").trim();
  if (!studentId) throw new Error("Pick a child");
  const student = await prisma.student.findUnique({ where: { id: studentId } });
  if (!student || !classIds.includes(student.classId || "")) throw new Error("That child is not in your section");
  const title = String(input.title || "").trim() || `Note · ${student.name}`;
  const body = String(input.body || "").trim();
  if (!body) throw new Error("Write a short note");
  const portals = ["PARENT", "STUDENT"] as const;
  const notice = await prisma.notice.create({
    data: {
      title,
      body,
      kind: "FEEDBACK",
      priority: "INFO",
      authorId: user.id,
      studentId: student.id,
      audiences: { create: portals.map((portal) => ({ portal })) },
      classes: { create: [{ classId: student.classId }] },
    },
  });
  void notifyNoticePublished({
    noticeId: notice.id,
    title,
    body,
    portals: [...portals],
    classIds: [student.classId],
    studentId: student.id,
    authorId: user.id,
  }).catch(() => undefined);
}

/** Attaches a file uploaded for one of the school's custom admission-form file fields. */
export async function setStudentAdmissionFileCore(user: AccessUser, input: { studentId?: string; fieldId?: string; path?: string }) {
  need(user, "people.edit", CLASS_STUDENTS_ADD, CLASS_STUDENTS_EDIT);
  const studentId = String(input.studentId || "").trim();
  await assertStudentAccess(user, studentId, [CLASS_STUDENTS_ADD, CLASS_STUDENTS_EDIT]);
  const fieldId = String(input.fieldId || "").trim();
  const path = String(input.path || "").replace(/^\/+/, "");
  const student = await prisma.student.findFirst({ where: { id: studentId }, select: { id: true, orgId: true } });
  if (!student) throw new Error("Student not found.");
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { admissionFormJson: true } });
  const field = admissionFormFields(await configuredAdmissionFormJson(config?.admissionFormJson)).find((row) => row.id === fieldId && row.type === "file" && !row.builtin);
  if (!field) throw new Error("That admission form field does not take a file.");
  if (!path.startsWith("private/") || !path.includes(`/students/${studentId}/documents/`)) throw new Error("Upload the file for this student first.");
  await saveStudentAnswers(prisma, student.id, { orgId: student.orgId ?? null, actorId: user.id, answers: { [fieldId]: path } });
}

/** Renumber this year's rolls in one class. Office: any class. Class teacher: own class, with "Set roll numbers". */
export async function setClassRollNumbersCore(
  user: AccessUser,
  input: { classId?: string; rolls?: { studentId?: string; rollNumber?: number | string }[] }
) {
  need(user, "people.edit", CLASS_ROLLS_EDIT);
  let classId = String(input.classId || "").trim();
  if (!can(user, "people.edit")) {
    const own = await ownClassIdsFor(user);
    if (!own.length) throw new Error("Only a class teacher can set roll numbers.");
    if (classId && !own.includes(classId)) throw new Error("You can set roll numbers for your own class only.");
    if (!classId && own.length > 1) throw new Error("Pick which of your classes to renumber.");
    classId = classId || own[0];
  }
  if (!classId) throw new Error("Pick a class.");
  const rolls = (Array.isArray(input.rolls) ? input.rolls : []).map((row) => ({
    studentId: String(row?.studentId || ""),
    rollNumber: Number(row?.rollNumber),
  }));
  if (!rolls.length) throw new Error("Nothing to save.");
  return setClassRollNumbers({ classId, rolls });
}

/* ------------------------------------------------------------------ */
/* Admission numbers: preview, settings, admin correction              */
/* ------------------------------------------------------------------ */

/** What the next new student will get, plus the school's numbering settings. */
export async function admissionNumberInfoCore(user: AccessUser) {
  need(user, "people.edit", CLASS_STUDENTS_ADD, "school.edit", "admissions.manage");
  const ctx = await admissionNumberContext(prisma, user.orgId ?? null);
  const plan = planNextAdmissionNo(ctx.existing, ctx.settings, ctx.sessionYear);
  return {
    next: plan.admissionNo,
    lastNo: plan.lastNo,
    highestSerial: plan.highestSerial,
    studentCount: ctx.existing.length,
    settings: ctx.settings,
    canEdit: can(user, "school.edit"),
  };
}

/** School admin: set how new admission numbers look. Counting stays automatic (highest + 1). */
export async function saveAdmissionNumberSettingsCore(user: AccessUser, input: { format?: string; digits?: number | string; floor?: number | string }) {
  need(user, "school.edit");
  const rawFormat = String(input.format ?? "").trim();
  if (/[{}]/.test(rawFormat.replace(/\{(N|YYYY|YY)\}/g, ""))) throw new Error("Use only {N}, {YYYY} or {YY} inside braces.");
  const format = cleanAdmissionFormat(rawFormat);
  const digits = Math.floor(Number(input.digits) || 0);
  if (digits < 0 || digits > 8) throw new Error("Digits must be between 0 and 8.");
  const floor = Math.floor(Number(input.floor) || 0);
  if (floor < 0 || floor > 99999999) throw new Error("Enter a valid next number.");
  const config = await prisma.schoolConfig.findUnique({ where: { id: "school" }, select: { id: true } });
  if (!config) throw new Error("Finish school setup first.");
  await prisma.schoolConfig.update({ where: { id: "school" }, data: { admissionNoFormat: format, admissionNoDigits: digits, admissionNoFloor: floor } });
  return admissionNumberInfoCore(user);
}

/** School admin: is this admission number free? Used while typing a correction. */
export async function checkAdmissionNumberCore(user: AccessUser, input: { studentId?: string; admissionNo?: string }) {
  need(user, "school.edit");
  const studentId = String(input.studentId || "");
  const no = String(input.admissionNo || "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!no) return { admissionNo: no, available: false, holder: null };
  const holder = await prisma.student.findFirst({
    where: { admissionNo: no, NOT: { id: studentId } },
    select: { id: true, name: true, class: { select: { name: true, section: true } } },
  });
  return {
    admissionNo: no,
    available: !holder,
    holder: holder ? { id: holder.id, name: holder.name, classLabel: `${holder.class.name}-${holder.class.section}` } : null,
  };
}

/** School admin only: correct one student's admission number. Logged with who, from, to and why. */
export async function changeAdmissionNumberCore(user: AccessUser, input: { studentId?: string; admissionNo?: string; reason?: string }) {
  need(user, "school.edit");
  const studentId = String(input.studentId || "");
  const toNo = String(input.admissionNo || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const reason = String(input.reason || "").trim().slice(0, 300);
  if (!toNo) throw new Error("Enter the new admission number.");
  const student = await prisma.student.findUnique({ where: { id: studentId }, select: { id: true, admissionNo: true, orgId: true } });
  if (!student) throw new Error("Student missing");
  if (student.admissionNo === toNo) return { admissionNo: toNo };
  const holder = await prisma.student.findFirst({
    where: { admissionNo: toNo, NOT: { id: studentId } },
    select: { name: true, class: { select: { name: true, section: true } } },
  });
  if (holder) throw new Error(`Admission no. ${toNo} already exists: ${holder.name} (${holder.class.name}-${holder.class.section}).`);
  await prisma.$transaction(async (tx) => {
    await tx.student.update({ where: { id: studentId }, data: { admissionNo: toNo } });
    await tx.admissionNumberChange.create({
      data: {
        orgId: student.orgId ?? user.orgId ?? null,
        studentId,
        fromNo: student.admissionNo,
        toNo,
        reason: reason || "Corrected from Edit student",
        changedById: user.id,
        changedByName: user.name || "",
      },
    });
  });
  return { admissionNo: toNo };
}
