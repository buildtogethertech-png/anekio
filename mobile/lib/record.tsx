import type { ShiftMark, ShiftPart, ShiftSpan } from "./payroll";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { StaffAttendanceSetup } from "./attendance-geo";
import { api } from "./api";
import { useSession } from "./session";
import { getChildId, setChildId as persistChildId } from "./storage";

export type DocumentElementType = "TEXT" | "FIELD" | "IMAGE" | "PHOTO" | "TABLE" | "SIGNATURE" | "STAMP" | "VERIFY_QR" | "CUSTOM_QR" | "BARCODE" | "SHAPE" | "LINE" | "PAGE_NUMBER";
export type DocumentElement = {
  id: string;
  type: DocumentElementType;
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
  value?: string;
  field?: string;
  fontSize?: number;
  fontWeight?: "normal" | "bold";
  align?: "left" | "center" | "right";
  color?: string;
  background?: string;
  borderColor?: string;
  locked?: boolean;
};
export type DocumentLayout = { elements: DocumentElement[] };

export type RosterStudent = {
  id: string;
  name: string;
  admissionNo?: string;
  rollNumber?: number | null;
  today: string;
  dateOfBirth?: string;
  parentName?: string;
  phone?: string;
  days?: { date: string; status: string }[];
};

/** Teacher: one class they are class teacher of, with its attendance register. */
export type Homeroom = {
  classId: string;
  classLabel: string;
  studentCount: number;
  markedToday: boolean;
  outToday: string[];
  roster: RosterStudent[];
};

/** Office: one class teacher of a class on the dashboard (a class can have more than one). */
export type ClassTeacherContact = {
  id: string;
  name: string;
  phone: string;
  /** Today's staff attendance mark ("" = not marked). */
  status: string;
  managerName: string;
  managerPhone: string;
};

export type DayGap = {
  teacherId: string;
  teacherName: string;
  why: string;
  periods: number;
  openPeriods: number;
  classId: string;
  classLabel: string;
  attendanceBy: { id: string; name: string } | null;
  coClassTeacher?: string;
  attendanceDone: boolean;
  candidates: { id: string; name: string; hint: string }[];
};

/** A class's attendance handed to another teacher for the day. */
export type DayHandover = { classId: string; classLabel: string; teacherName: string };
export type DayGaps = { date: string; closed: string; gaps: DayGap[]; handovers?: DayHandover[] };

/** Teachers' phones during the school day (Settings → HR & Payroll → Teacher phones). */
export type SchoolDaySettings = {
  enabled: boolean;
  breakDuringClass: "never" | "with_reason";
  /** "last_period" or a fixed "HH:MM". */
  endsAt: string;
  breakReasons: string[];
  /** Seconds an app opened from Anekio stays free before the guard (default 30). */
  openAppSeconds?: number;
};

export type FeeRow = {
  id: string;
  title: string;
  due: string;
  amount: string;
  paid: string;
  remaining: string;
  dueNow: number;
  period: string;
  dueAt: string;
  display: string;
  lateLabel: string;
  lines: string[];
  token: string;
  invoiceUrl?: string;
  receiptUrl?: string;
  payUrl?: string;
};
export type DocumentTemplateSummary = {
  id: string;
  builtIn: boolean;
  type: string;
  category: string;
  name: string;
  description: string;
  pageSize: string;
  orientation: string;
  status: string;
  activeVersion: number | null;
  hasDraft?: boolean;
  updatedAt: string | null;
  layout: DocumentLayout;
};

export type AdmissionFormField = {
  id: string;
  label: string;
  type: "text" | "email" | "phone" | "number" | "date" | "month" | "textarea" | "select" | "radio" | "multi" | "checkbox" | "file" | "role" | "manager";
  required: boolean;
  visible: boolean;
  options: string[];
  builtin: boolean;
  helpText?: string;
  fileType?: "image" | "pdf" | "image_pdf";
  maxFileSizeMb?: number;
};

export type RecordPayload = {
  kind: "PARENT" | "STUDENT" | "TEACHER" | "OFFICE";
  onboarding?: {
    modules: string[];
    progress: { completed: number; total: number; percent: number };
    counts: { classes: number; students: number; teachers: number; openingBalances: number; feeTemplates: number };
    steps: {
      key: string;
      area: "school" | "teaching" | "exams" | "money";
      number: number;
      title: string;
      body: string;
      target: { href: string; label: string };
      dataComplete: boolean;
      manualComplete: boolean;
      manualAllowed?: boolean;
      missingReason: string;
      status: "complete" | "ready" | "blocked" | "optional";
    }[];
    templates: {
      kind: "students" | "teachers" | "class_teachers" | "attendance" | "staff_attendance" | "exam_marks" | "opening_balances";
      title: string;
      fileName: string;
      columns?: string;
      disabled: boolean;
      prerequisite: string;
    }[];
    imports: {
      id: string;
      kind: string;
      fileName: string;
      status: string;
      created: number;
      updated: number;
      createdAt: string;
      appliedAt: string;
      errors: string[];
    }[];
    googleSheets: {
      id: string;
      kind: string;
      name: string;
      webViewLink: string;
      createdAt: string;
      reviewedAt: string;
      importId: string;
    }[];
  } | null;
  subscriptionLock?: {
    locked: true;
    orgId: string;
    schoolName: string;
    status: string;
    free?: boolean;
    reason?: "ENDED" | "STOPPED";
    renewalOn: string;
    renewUrl: string;
    amount: number;
    months?: number;
    seats?: number;
    rateMonthly?: number;
    supportPhone?: string;
    canRenew?: boolean;
  };
  subscription?: {
    orgId: string;
    schoolName: string;
    plan: string;
    status: string;
    paymentStatus: string;
    state: "FREE" | "ACTIVE" | "EXPIRED";
    free: boolean;
    subscriptionStart: string;
    renewalOn: string;
    daysLeft: number | null;
    graceDaysLeft?: number | null;
    /** Students on the roll vs seats paid for (slabs of 50). paid 0 = no limit. */
    seats?: { active: number; paid: number; needed: number; limited: boolean; full: boolean; trial: boolean };
    upgradeUrl?: string;
    renewUrl: string;
    amount: number;
    months?: number;
    invoices: {
      id: string;
      number: string;
      description: string;
      status: string;
      issueDate: string;
      dueDate: string;
      total: number;
      paid: number;
      balance: number;
      notes: string;
      printUrl: string;
    }[];
  } | null;
  children?: {
    id: string;
    name: string;
    classLabel: string;
    rollNumber?: number | null;
    admissionNo?: string;
    born?: string;
    email?: string;
    interests?: string[];
    fees?: FeeRow[];
  }[];
  parent?: {
    name: string;
    email: string;
    phone: string;
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    place?: string;
  } | null;
  child?: {
    id: string;
    name: string;
    classLabel: string;
    rollNumber?: number | null;
    admissionNo: string;
    born?: string;
    email?: string;
    parentName?: string;
    parentPhone?: string;
    parentEmail?: string;
    interests: string[];
    attendance: { id: string; date: string; rawDate?: string; status: string }[];
    subjects: {
      name: string;
      pct: number;
      n: number;
      hint: string;
      teacher?: string;
      week?: { day: string; period: string; start: string; end: string }[];
      nextTest?: { title: string; date: string } | null;
    }[];
    tests: { id: string; examId?: string; seriesId?: string; seriesName?: string; title: string; subject: string; date?: string; marks: number; max: number; pct: number; remarks: string; absent?: boolean }[];
    papers: {
      id: string;
      examId?: string;
      seriesId?: string;
      title: string;
      type: string;
      subject: string;
      notes: string;
      teacher: string;
      date: string;
      fileName: string;
      fileUrl?: string;
    }[];
    path: {
      id: string;
      title: string;
      type: string;
      level: string;
      description: string;
      rank: number | null;
      result: string;
      score: number | null;
    }[];
    letter: { lines: string[]; paths: string[] };
    fees: FeeRow[];
  } | null;
  upcoming?: { id: string; title: string; subject: string; date: string; time?: string; resultDate?: string; teacher: string; seriesId?: string; seriesName?: string }[];
  examTimetable?: { id: string; title: string; subject: string; date: string; time?: string; resultDate?: string; teacher: string; seriesId?: string; seriesName?: string }[];
  examSessions?: {
    id: string;
    name: string;
    sessionLabel: string;
    status: "published" | "upcoming" | "held" | "unpublished";
    examLabel: string;
    examDate: string;
    resultDate: string;
  }[];
  notices?: { id: string; title: string; body: string; createdAt: string; author: string }[];
  reports?: {
    seriesId: string;
    seriesName: string;
    sessionLabel: string;
    classLabel: string;
    school: {
      name?: string;
      address?: string;
      city?: string;
      state?: string;
      pincode?: string;
      phone?: string;
      email?: string;
      affiliation?: string;
      logoPath?: string;
      signPath?: string;
      stampPath?: string;
      signatory?: string;
      invoiceStyle?: string;
    };
    exams: { id: string; title: string; maxMarks: number; date: string; subject: { id?: string; name: string; code?: string; label?: string } }[];
    marks: { examId: string; studentId: string; marks: number; absent?: boolean; remarks?: string | null }[];
    classmates: { id: string; name: string }[];
    policy: { bands: { min: number; grade: string }[]; passPercent: number; showRank: boolean; reportCardPaidMonths?: number; reportCardUnpaidMonths?: number; admitCardPendingMonths?: number };
  }[];
  reportCardHold?: {
    requiredMonths: number;
    paidMonths: number;
    unpaidMonths?: number;
    unpaidThreshold?: number;
    reason?: "paid" | "unpaid";
  } | null;
  timetable?: {
    weekdays: { n: number; label: string }[];
    periods: { id: string; name: string; start: string; end: string; isBreak?: boolean; sortOrder?: number }[];
    rooms?: { id: string; name: string; kind: string }[];
    teachers?: {
      id: string;
      name: string;
      qualification?: string;
      idle?: boolean;
      team?: boolean;
      skills: { subjectName: string; classId: string }[];
      /** Activities they take, per class (Games in 1-A…). */
      activities?: { name: string; classId: string }[];
    }[];
    weekCapacity?: number;
    slots?: {
      weekday: number;
      periodId?: string;
      period: string;
      subject: string;
      teacher: string;
      room: string;
      classLabel: string;
    }[];
    classes?: {
      id?: string;
      label: string;
      name?: string;
      section?: string;
      subjects?: { id: string; code?: string; name: string; weightage?: number; label?: string }[];
      /** Non-exam periods and how many a week (Games 2, Library 1…). */
      activities?: { name: string; perWeek: number }[];
      slots: {
        id?: string;
        weekday: number;
        periodId?: string;
        period: string;
        subjectId?: string;
        subject: string;
        teacherId?: string;
        teacher: string;
        room: string;
        /** True when the period holds an activity (subject is then the activity name). */
        activity?: boolean;
        covers?: { date: string; status?: string; substituteId: string; substitute: string; absentTeacher: string }[];
      }[];
    }[];
  } | null;
  /** Teacher: true when they are class teacher of at least one class. */
  classTeacher?: boolean;
  /** Teacher: every class they are class teacher of, in class order. */
  homerooms?: Homeroom[];
  /** Teacher: class teacher may add / edit students in own classes (Roles → Teacher). */
  classStudents?: { canAdd: boolean; canEdit: boolean; canRolls?: boolean; admissionForm: AdmissionFormField[] };
  /** Teacher: next 7 days of one-day timetable changes (periods I cover / periods taken from me). */
  dayChanges?: {
    date: string;
    period: string;
    startsAt: string;
    classLabel: string;
    subject: string;
    kind: "COVER" | "AWAY";
    other: string;
    status: string;
  }[];
  todos?: {
    id: string;
    title: string;
    hint: string;
    href?: string;
    examId?: string;
    kind?: "paper" | "copies" | "marks" | "take";
    dueOn?: string;
    urgency?: "overdue" | "soon" | "";
  }[];
  doneWork?: {
    id: string;
    examId: string;
    kind: "paper" | "take" | "marks";
    title: string;
    hint: string;
    doneAt: string;
    examDate?: string;
  }[];
  markSheets?: {
    examId: string;
    title: string;
    subject: string;
    maxMarks: number;
    classLabel: string;
    date?: string;
    startTime?: string;
    endTime?: string;
    seriesName?: string;
    workflowStatus?: string;
    correctionNote?: string;
    entered?: number;
    canEnterMarks?: boolean;
    paperDueOn?: string;
    copiesDueOn?: string;
    paperDone?: boolean;
    paperWaiting?: boolean;
    paperHandedAt?: string;
    paperHandNote?: string;
    paperReturnNote?: string;
    paperFileName?: string;
    paperFilePath?: string;
    isSetter?: boolean;
    isChecker?: boolean;
    students: { id: string; name: string; admissionNo: string; rollNumber?: number | null; marks: number | null; absent: boolean; correctionNote?: string; correctionRequested?: boolean }[];
  }[];
  callHome?: { id: string; name: string; classLabel: string; days: number; parentName: string; phone: string; wa: string }[];
  weekPapers?: { id: string; title: string; subject: string; date: string; classLabel: string }[];
  needsAttention?: string[];
  breakout?: number;
  subjects?: { id: string; name: string }[];
  /** Teacher: classes handed to me for today's attendance (their class teacher is out). */
  attendanceCovers?: {
    date: string;
    classId: string;
    classLabel: string;
    forTeacher: string;
    markedToday: boolean;
    roster: RosterStudent[];
  }[];
  /** Teacher: the school's phone rules for the school day. */
  schoolDay?: SchoolDaySettings;
  /** Office: teachers out today and what still needs doing (periods to cover, class attendance). */
  dayGaps?: DayGaps | null;
  exams?: { id: string; title: string; hint?: string; label?: string; students?: number; examId?: string; kind?: string }[];
  desk?: {
    label?: string;
    emptyPeriods: number;
    subjectLoadPending?: number;
    idleStaff: number;
    teacherAbsent?: number;
    unmarked?: number;
    overdueCount?: number;
    dueNow?: string;
    pendingBills?: number;
    openBills?: number;
    school: string;
    holes?: { classId: string; classLabel: string; count: number }[];
    subjectShortfalls?: { classId: string; classLabel: string; count: number }[];
    /** Classes with students but no class fee for this month or next (no bills would be made). */
    feeGaps?: { classId: string; classLabel: string; students: number; period: string; periodLabel: string }[];
    idleNow?: { id: string; name: string; employeeId: string }[];
    didNotCome?: { id: string; label: string }[];
    todayAmount?: string;
    weekAmount?: string;
    series?: { label: string; amount: number; isToday: boolean }[];
    classAttendance?: {
      classId: string;
      label: string;
      total: number;
      present: number;
      absent: number;
      unmarked: number;
      percent: number;
      classTeachers: ClassTeacherContact[];
      /** Today's attendance handed to another teacher (class teacher out). */
      coverTeacherId?: string;
      coverName?: string;
      coverPhone?: string;
    }[];
  };
  classes?: {
    id: string;
    label: string;
    name?: string;
    section?: string;
    students?: number;
    subjects?: { id: string; name: string; code?: string; label?: string; teacherId?: string }[];
    /** Rolls held this session, including students who left (the server refuses these). */
    takenRolls?: number[];
  }[];
  feeTemplates?: {
    id: string;
    classId: string;
    sessionId: string;
    name: string;
    startsPeriod?: string;
    endsPeriod?: string;
    dueDay: number;
    lateKind: string;
    lateGraceDays: number;
    lateAmount: number;
    lateIntervalCount?: number;
    lateIntervalUnit?: string;
    lines: { label: string; kind: string; amount: number; scope?: string }[];
  }[];
  feeCatalog?: {
    items: { id: string; kind: "OTHER"; label: string; amount: number; active: boolean }[];
    late: { enabled: boolean; amount: number; graceDays: number; rule?: string; intervalCount?: number };
    dueDay?: number;
  };
  admissionFeeLines?: { id: string; classId: string; label: string; amount: number; sortOrder: number }[];
  people?: {
    id: string;
    name: string;
    classId?: string;
    classLabel: string;
    rollNumber?: number | null;
    parent: string;
    parentPhone?: string;
    admissionNo: string;
    path?: string[];
    feeLabel?: string;
    feeTone?: string;
    billed?: string;
    paid?: string;
    dueNow?: string;
    parentId?: string;
    parentEmail?: string;
    parentAddress?: string;
    parentStreet?: string;
    parentCity?: string;
    parentState?: string;
    parentPincode?: string;
    admissionData?: Record<string, string>;
    gender?: string;
    bloodGroup?: string;
    category?: string;
    born?: string;
    dateOfBirth?: string;
    dueAmount?: number;
    overdueCount?: number;
    feeAddOns?: {
      id: string;
      label: string;
      kind: string;
      amount: number;
      cadence: string;
      startsPeriod: string;
      endsPeriod: string;
      active?: boolean;
    }[];
    attendance?: { status: string }[];
    invoiceIds?: string[];
    invoices?: {
      id: string;
      title: string;
      period?: string;
      due: string;
      amount: string;
      paid: string;
      remaining: string;
      dueNow?: number;
      late?: number;
      lateLabel?: string;
      status: string;
      /** "ADHOC" for one-off invoices raised from the student's Fees tab. */
      kind?: string;
      note?: string;
      attachments?: { path: string; name: string }[];
      canCancel?: boolean;
      lines?: { label: string; amount: number }[];
      /** ISO due date; receipts pay the oldest first. */
      dueAt?: string;
      invoiceUrl?: string;
      receiptUrl?: string;
      receiptNumber?: string;
      payments?: {
        amount: string;
        method: string;
        reference: string;
        notes: string;
        /** Payment screenshot / slip uploaded while collecting; empty when none. */
        proofPath?: string;
        paidAt: string;
        /** This invoice's share of the receipt, in rupees. */
        amountValue?: number;
        /** Empty on payments recorded before receipts existed. */
        receiptId?: string;
        receiptNo?: string;
        /** Whole receipt amount (it can cover other invoices too). */
        receiptTotal?: number;
        receiptUrl?: string;
      }[];
    }[];
  }[];
  /** Students who passed out or left school (newest first). classLabel = their last class and year. */
  pastPeople?: (NonNullable<RecordPayload["people"]>[number] & { leftOn: string; leftReason: string; former: true })[];
  /** Admitted for next year; classLabel = "1-A · from 2027-28". */
  joiningPeople?: (NonNullable<RecordPayload["people"]>[number] & { joinsSessionId: string })[];
  peopleTeachers?: {
    id: string;
    userId?: string;
    name: string;
    email: string;
    phone?: string;
    employeeId: string;
    role: string;
    qualification?: string;
    /** Classes they are class teacher of. */
    classIds?: string[];
    classLabels?: string[];
    managerId?: string;
    managerName?: string;
  }[];
  peopleParents?: {
    id: string;
    name: string;
    email: string;
    phone: string;
    children: { id: string; name: string; classId?: string; classLabel: string; rollNumber?: number | null; admissionNo?: string }[] | string;
    address?: string;
    street?: string;
    city?: string;
    state?: string;
    pincode?: string;
    childCount?: number;
  }[];
  staff?: {
    id: string;
    userId?: string;
    kind?: "teacher" | "staff";
    /** Office employee marked "Also a teacher". */
    teaches?: boolean;
    /** Office employee who also teaches: the classes they are class teacher of. */
    teachClassIds?: string[];
    name: string;
    email?: string;
    employeeId?: string;
    roleId?: string;
    role: string;
    phone: string;
    qualification?: string;
    /** Teachers: classes they are class teacher of. */
    classIds?: string[];
    classLabels?: string[];
    address?: string;
    city?: string;
    state?: string;
    pincode?: string;
    joinedOn?: string;
    today?: string;
    days?: {
      date: string;
      status: string;
      remark?: string;
      inAt?: string;
      outAt?: string;
      startTimeUsed?: string;
      computedStatus?: string;
      inVia?: string;
      outVia?: string;
      outLog?: { at: string; via: string }[];
      /** Two-shift days: how each shift went. */
      shiftMarks?: ShiftMark[];
      /** GPS accuracy (m) of a check in / out by location; worse than ±50 m means a rough reading. */
      inAcc?: number | null;
      outAcc?: number | null;
    }[];
    leaveDays?: { date: string; reason: string; paid: boolean; typeName: string }[];
    /** Shifts they have been in, oldest first (empty = school time). */
    shifts?: ShiftSpan[];
    salary?: number;
    /** Every salary they have had, oldest first (only for people who can see salaries). */
    salaryHistory?: { amount: number; effectiveFrom: string; reason: string; at: string }[];
    department?: string;
    managerId?: string;
    managerName?: string;
    /** Answers to the school's staff onboarding form; file fields hold the stored path. */
    onboardingValues?: Record<string, string>;
  }[];
  /** Office user who also teaches: today's teaching at a glance. */
  myTeaching?: { periodsToday: number; marksToEnter: number; papersToSet: number } | null;
  staffAttendanceSelf?: {
    kind: "teacher" | "staff";
    id: string;
    name: string;
    employeeId: string;
    /** outLog: every out of the day, oldest first (outAt is the last). */
    today?: { date: string; marked: boolean; status?: string; inAt?: string; outAt?: string; outLog?: { at: string; via: string }[]; shiftMarks?: ShiftMark[] };
    /** How the school takes staff attendance (QR, location). */
    attendanceSetup?: StaffAttendanceSetup;
    /** Their shift today, or null on school time. */
    shift?: ShiftPart | null;
  } | null;
  /** Settings → Staff shifts. */
  staffShifts?: { id: string; name: string; startTime: string; endTime: string; graceMinutes: number }[];
  /** Settings → Staff attendance. */
  staffAttendanceSetup?: StaffAttendanceSetup;
  payrollRules?: {
    presentCredit: number;
    absentCredit: number;
    paidLeaveCredit: number;
    unpaidLeaveCredit: number;
    halfDayCredit: number;
    lateCredit: number;
    startTime: string;
    endTime: string;
    graceMinutes: number;
    freeLateCount: number;
    lateDeductionMode: string;
    lateDeductionAmount: number;
    lateDayFraction: number;
    latesPerLeaveDay: number;
    latePenaltyDays?: number;
    salaryBasis?: string;
    fixedMonthDays?: number;
    paidWeeklyOffs?: boolean;
    paidHolidays?: boolean;
    sandwichRule?: boolean;
    unmarkedAs?: string;
  };
  staffSalaryPayments?: {
    id: string;
    personKey: string;
    month: string;
    amount: number;
    paidOn: string;
    mode: string;
    reference: string;
    note: string;
    voided: boolean;
    voidReason: string;
    proofPath?: string;
  }[];
  staffPayroll?: {
    personKey: string;
    month: string;
    status: string;
    salary: number;
    workingDays: number;
    payableDays: number;
    attendanceAdj: number;
    otherAdj: number;
    finalAmount: number;
  }[];
  staffAudits?: {
    personKey: string;
    date: string;
    fromStatus: string;
    toStatus: string;
    reason: string;
    at: string;
  }[];
  managers?: { id: string; name: string; role: string; slug?: string; portal?: string }[];
  teamWeek?: boolean;
  team?: {
    emptyPeriods: number;
    idleNow: { id: string; name: string; employeeId: string; team?: boolean }[];
    holes: { classId: string; classLabel: string; count: number }[];
    people: { userId: string; name: string; role: string; teacherId: string }[];
  };
  staffRoles?: { id: string; name: string; portal: string; slug?: string; isSystem?: boolean }[];
  school?: {
    name: string;
    phone: string;
    email: string;
    address: string;
    city?: string;
    state?: string;
    pincode?: string;
    affiliation?: string;
    gstin?: string;
    pan?: string;
    upiId?: string;
    bankName?: string;
    bankAccountName?: string;
    bankAccountNumber?: string;
    bankIfsc?: string;
    signatory?: string;
    invoiceStyle?: string;
    logoPath?: string;
    signPath?: string;
    stampPath?: string;
    sessionStart?: string;
    sessionEnd?: string;
    sessionId?: string;
    sessionLabel?: string;
    admissionCharge?: number;
    admissionForm?: AdmissionFormField[];
    websiteForm?: AdmissionFormField[];
    staffOnboardingForm?: AdmissionFormField[];
    platformForms?: { admission: AdmissionFormField[]; website: AdmissionFormField[]; staff: AdmissionFormField[] };
    whatsappCommunityUrl?: string;
    website?: {
      enabled: boolean;
      slug: string;
      domain: string;
      theme: string;
      heroTitle: string;
      heroSubtitle: string;
      about: string;
      highlights: string[];
      facilities: string[];
      gallery: string[];
      admissionOpen: boolean;
      admissionNote: string;
    };
    admissionLeads?: {
      id: string;
      studentName: string;
      guardianName: string;
      phone: string;
      email: string;
      classWanted: string;
      billingStartPeriod?: string;
      message: string;
      customFields: Record<string, string>;
      source: string;
      status: string;
      followUpAt: string;
      notes: string;
      createdAt: string;
      updatedAt: string;
      events?: {
        id: string;
        kind: string;
        title: string;
        body: string;
        actorName: string;
        createdAt: string;
      }[];
    }[];
    subjectCatalog?: { code: string; name: string }[];
    /** School's activity list (Games, Library…): never part of exams. */
    activityCatalog?: string[];
    schoolDay?: SchoolDaySettings;
    sessions?: { id: string; label: string; startsOn: string; endsOn: string; current: boolean }[];
    holidays?: { id: string; sessionId?: string; date: string; name: string }[];
    policy?: { bands: { min: number; grade: string }[]; passPercent: number; showRank: boolean; reportCardPaidMonths?: number; reportCardUnpaidMonths?: number; admitCardPendingMonths?: number };
    plan?: { id: string; name: string; kind: string; weight: number; maxMarks: number; expectedPeriod?: string }[];
    /** Anekio Admin switched on WhatsApp from the school's own number (Beta). */
    whatsappBeta?: boolean;
    documentsReady?: {
      feeInvoice: boolean;
      paymentReceipt: boolean;
    };
    pay?: {
      gateway: string;
      testMode: boolean;
      razorpayKeyId: string;
      razorpaySecretSet: boolean;
      razorpayWebhookSet: boolean;
      cashfreeAppId: string;
      cashfreeSecretSet: boolean;
      billdeskMerchantId: string;
      billdeskClientId: string;
      billdeskSecretSet: boolean;
      aisensyKeySet: boolean;
      aisensyCampaign: string;
      resendKeySet: boolean;
      resendFromEmail: string;
    };
  };
  fees?: {
    id: string;
    title: string;
    student?: string;
    studentId?: string;
    classId?: string;
    classLabel?: string;
    amount: string;
    paid: string;
    remaining?: number;
    status: string;
  }[];
  examPack?: {
    school: {
      name?: string;
      address?: string;
      city?: string;
      state?: string;
      pincode?: string;
      phone?: string;
      email?: string;
      affiliation?: string;
      logoPath?: string;
      signPath?: string;
      stampPath?: string;
      signatory?: string;
      invoiceStyle?: string;
    };
    policy: { bands: { min: number; grade: string }[]; passPercent: number; showRank: boolean; reportCardPaidMonths?: number; reportCardUnpaidMonths?: number; admitCardPendingMonths?: number };
    planBySession: Record<string, { id: string; name: string; kind: string; weight: number; maxMarks: number; expectedPeriod?: string }[]>;
    series: {
      id: string;
      classId: string;
      sessionId: string;
      sessionLabel: string;
      sessionCurrent: boolean;
      planItemId: string;
      name: string;
      published: boolean;
      exams: {
        id: string;
        title: string;
        maxMarks: number;
        date: string;
        paperDueOn?: string | null;
        copiesDueOn?: string | null;
        resultOn?: string | null;
        teacherId?: string | null;
        teacherName?: string;
        setterId?: string | null;
        setterName?: string;
        evaluators?: { id: string; name: string }[];
        eligibleTeacherIds?: string[];
        subject: { id: string; name: string; code?: string; label?: string };
        workflowStatus?: string;
        correctionNote?: string;
        entered?: number;
        paperAt?: string | null;
        startTime?: string;
        endTime?: string;
        paperHandedAt?: string | null;
        paperHandNote?: string;
        paperReturnNote?: string;
        paperFilePath?: string;
        marksGrantedAt?: string | null;
        conductedAt?: string | null;
        paperFileName?: string | null;
        resultsPublishedAt?: string | null;
      }[];
      marks: { examId: string; studentId: string; marks: number; absent?: boolean; remarks?: string | null; version?: number; correctionNote?: string; correctionRequested?: boolean }[];
    }[];
  };
  examList?: { id: string; title: string; classId?: string; label?: string }[];
  examStudents?: { id: string; name: string; admissionNo?: string; rollNumber?: number | null; classId: string }[];
  documentStudio?: {
    categories: { id: string; label: string; hint: string }[];
    types: { id: string; label: string; category: string; hint: string; priority?: boolean }[];
    fields: { group: string; id: string; label: string; media?: boolean }[];
    defaults: DocumentTemplateSummary[];
    templates: DocumentTemplateSummary[];
    verifyQrPreviewSrc?: string;
    issued: {
      id: string;
      documentNumber: string;
      type: string;
      subjectType: string;
      subjectId: string;
      subjectLabel: string;
      status: string;
      issuedAt: string;
      batchId?: string | null;
      verifyUrl: string;
      documentUrl: string;
      templateName: string;
      version: number;
      uploadLabel?: string;
      uploadSourceType?: string;
    }[];
  } | null;
  examPapers?: { id: string; name: string; code?: string; label?: string; classId: string }[];
  roles?: {
    id: string;
    name: string;
    slug?: string;
    portal: "OFFICE" | "TEACHER" | "PARENT" | "STUDENT";
    description?: string;
    isSystem?: boolean;
    users: number;
    grants?: string[];
    grantScopes?: Record<string, "SELF" | "ASSIGNED" | "REPORTS" | "SCHOOL">;
  }[];
  officeUsers?: { id: string; name: string; email: string; roleId: string; managerId?: string; managerName?: string }[];
  permissionCatalog?: {
    key: string;
    group: string;
    label: string;
    hint?: string;
    see?: boolean;
    portals: string[];
    scopes: ("SELF" | "ASSIGNED" | "REPORTS" | "SCHOOL")[];
    defaultScope: "SELF" | "ASSIGNED" | "REPORTS" | "SCHOOL";
    scopePolicies?: Partial<
      Record<
        "OFFICE" | "TEACHER" | "PARENT" | "STUDENT",
        {
          scopes: ("SELF" | "ASSIGNED" | "REPORTS" | "SCHOOL")[];
          defaultScope: "SELF" | "ASSIGNED" | "REPORTS" | "SCHOOL";
        }
      >
    >;
  }[];
  teachers?: { id: string; name: string }[];
  leaveTypes?: {
    id: string;
    name: string;
    forTeacher: boolean;
    forStaff: boolean;
    forStudent: boolean;
    eligibilityGender: string;
    noticeDays: number;
    yearlyCap: number;
    sortOrder: number;
    creditMode?: string;
    creditAmount?: number;
    carryForward?: string;
    carryForwardCap?: number;
    prorateJoiners?: boolean;
    advanceDays?: number;
    /** false = the built-in Unpaid leave type (Leave settings switch). */
    paid?: boolean;
    /** false = applying does not need a note to the approver. */
    noteRequired?: boolean;
  }[];
  leaveBalances?: {
    typeId: string;
    typeName: string;
    limited: boolean;
    mode: string;
    leaveYear: string;
    earned: number;
    used: number;
    pending: number;
    available: number;
    advanceDays: number;
    nextCreditOn: string;
    nextCreditDays: number;
  }[];
  leaveYearStartMonth?: number;
  myLeave?: LeaveRow[];
  pendingLeave?: LeaveRow[];
  upcomingLeave?: UpcomingTeacherLeaveRow[];
  calendar?: { weekdays: number[]; holidays: { date: string; name: string }[] };
};

export type LeaveRow = {
  id: string;
  typeId: string;
  typeName: string;
  from: string;
  to: string;
  reason: string;
  status: "ACTIVE" | "WAITING" | "REJECTED";
  who: "teacher" | "staff" | "student";
  subjectId: string;
  subjectName: string;
  classLabel: string;
  waitingOn: "guardian" | "teacher" | "";
  autoApproved?: boolean;
  decidedBy?: string;
  approverName?: string;
  /** "FIRST" / "SECOND" half of a single day; "" = full day(s). */
  halfDay?: "FIRST" | "SECOND" | "";
  days: number;
};

export type UpcomingTeacherLeaveRow = {
  requestId: string;
  teacherId: string;
  teacherName: string;
  typeName: string;
  from: string;
  to: string;
  reason: string;
  covered: number;
  total: number;
  slots: {
    slotId: string;
    date: string;
    period: string;
    startsAt: string;
    endsAt: string;
    classLabel: string;
    subject: string;
    room: string;
    substituteId: string;
    substituteName: string;
    candidates: { id: string; name: string; match: boolean; tier?: 1 | 2 | 3; reason?: string; ownSubject?: string; coverCount?: number }[];
  }[];
};

type Ctx = {
  data: RecordPayload | null;
  error: string;
  refreshing: boolean;
  childId?: string;
  setChildId: (id: string) => void;
  /** Pull-to-refresh style: shows the refresh spinner while loading. */
  reload: () => Promise<void>;
  /** Refresh after the user's own action (save, edit): always loads, without the spinner. */
  reloadSilently: () => Promise<void>;
  /**
   * Timers and window focus only: skipped when the data loaded less than BACKGROUND_REFRESH_MS ago, and
   * callers that fire together share one request. Never use it after a save — use reloadSilently.
   */
  reloadInBackground: () => Promise<void>;
};

export const BACKGROUND_REFRESH_MS = 30_000;

const RecordContext = createContext<Ctx | null>(null);

export function RecordProvider({ children }: { children: ReactNode }) {
  const { token } = useSession();
  const [data, setData] = useState<RecordPayload | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [childId, setChildId] = useState<string | undefined>();
  const [childReady, setChildReady] = useState(false);
  const lastLoadedAt = useRef(0);
  const backgroundLoad = useRef<Promise<void> | null>(null);

  useEffect(() => {
    getChildId()
      .then((id) => {
        if (id) setChildId(id);
      })
      .finally(() => setChildReady(true));
  }, []);

  const reload = useCallback(async () => {
    if (!token) return;
    const q = childId ? `?childId=${encodeURIComponent(childId)}` : "";
    const next = await api<RecordPayload>(`/record${q}`, token);
    lastLoadedAt.current = Date.now();
    setData(next);
  }, [token, childId]);

  useEffect(() => {
    if (!childReady || !token) return;
    setError("");
    reload().catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [reload, childReady, token]);

  const onSetChild = useCallback(async (id: string) => {
    setChildId(id);
    await persistChildId(id);
  }, []);

  // Stable functions: a new `reload` on every render made effects that depend on it (e.g. the
  // staff attendance QR auto-refresh) run again after each load — an endless refresh loop.
  const reloadWithSpinner = useCallback(async () => {
    setRefreshing(true);
    try {
      await reload();
      setError("");
    } finally {
      setRefreshing(false);
    }
  }, [reload]);

  const reloadSilently = useCallback(async () => {
    try {
      await reload();
      setError("");
    } catch {
      /* keep the data on screen; the next refresh tries again */
    }
  }, [reload]);

  const reloadInBackground = useCallback(async () => {
    if (backgroundLoad.current) return backgroundLoad.current;
    if (Date.now() - lastLoadedAt.current < BACKGROUND_REFRESH_MS) return;
    backgroundLoad.current = reloadSilently().finally(() => {
      backgroundLoad.current = null;
    });
    return backgroundLoad.current;
  }, [reloadSilently]);

  const value = useMemo<Ctx>(
    () => ({ data, error, refreshing, childId, setChildId: onSetChild, reload: reloadWithSpinner, reloadSilently, reloadInBackground }),
    [data, error, refreshing, childId, onSetChild, reloadWithSpinner, reloadSilently, reloadInBackground]
  );

  return (
    <RecordContext.Provider value={value}>
      {children}
    </RecordContext.Provider>
  );
}

/** Like useRecord, but returns null outside the app's RecordProvider (e.g. a form used on its own). */
export function useOptionalRecord() {
  return useContext(RecordContext);
}

export function useRecord() {
  const ctx = useContext(RecordContext);
  if (!ctx) throw new Error("useRecord");
  return ctx;
}
