/**
 * Local test data for the SaaS admin Health page: three demo schools with three weeks of activity.
 *
 *   npx tsx scripts/seed-health-demo.ts          create (or recreate) the demo schools
 *   npx tsx scripts/seed-health-demo.ts --clean  remove them
 *
 * Local SQLite only: it refuses to run against Postgres or in production.
 * Demo schools are found by name (DEMO_SCHOOLS below); re-running replaces them.
 */
import { prisma } from "../lib/prisma";
import { runWithoutTenant } from "../lib/tenant-context";
import { istDay } from "../lib/usage";

if (process.env.NODE_ENV === "production" || !String(process.env.DATABASE_URL || "").startsWith("file:")) {
  console.error("Refusing to run: this script only writes to the local SQLite dev database (DATABASE_URL=file:...).");
  process.exit(1);
}

type Profile = {
  name: string;
  /** Health page stage and how many days ago the team set it. */
  stage: "LIVE" | "ONBOARDING";
  stageDaysAgo: number;
  status: { lifecycle: string; subscriptionStatus: string; pipelineStage: string };
  liveDaysAgo: number; // first school day the teachers started using Anekio
  classes: number;
  studentsPerClass: number;
  teachers: number;
  supportStaff: number;
  /** Chance a class gets attendance on a school day: [last week, the week before, older]. */
  attendance: [number, number, number];
  /** Chance a staff member's attendance is recorded on a school day. */
  staffAttendance: number;
  /** Chance of at least one fee payment entry on a school day. */
  feeDay: number;
  /** Teachers (by index) who stopped doing anything in the last N school days. */
  idleTeachers: { index: number; days: number }[];
  /** Teacher (by index) who never opens the app; the office marks the class. */
  officeMarksFor?: number;
  officeAreas: string[]; // ops the working admin does on most days
  setup: { feePlans: number; feeStudents: number; timetable: number; staffMethod: boolean; holidays: number; upi: boolean; badPhone: boolean };
};

const DEMO_SCHOOLS: Profile[] = [
  {
    name: "Demo Sunrise Public School",
    stage: "LIVE",
    stageDaysAgo: 30,
    status: { lifecycle: "CUSTOMER", subscriptionStatus: "ACTIVE", pipelineStage: "WON" },
    liveDaysAgo: 30,
    classes: 6,
    studentsPerClass: 15,
    teachers: 6,
    supportStaff: 2,
    attendance: [0.99, 1, 1],
    staffAttendance: 0.97,
    feeDay: 0.85,
    idleTeachers: [],
    officeMarksFor: 5,
    officeAreas: ["collectPartialFees", "issueFeeReceipt", "markStaffAttendance", "saveExpense", "publishNotice"],
    setup: { feePlans: 1, feeStudents: 1, timetable: 1, staffMethod: true, holidays: 6, upi: true, badPhone: false },
  },
  {
    name: "Demo Green Valley School",
    stage: "LIVE",
    stageDaysAgo: 25,
    status: { lifecycle: "TRIAL", subscriptionStatus: "TRIAL", pipelineStage: "QUALIFIED" },
    liveDaysAgo: 25,
    classes: 5,
    studentsPerClass: 12,
    teachers: 5,
    supportStaff: 1,
    attendance: [0.62, 0.7, 0.8],
    staffAttendance: 0.45,
    feeDay: 0.25,
    idleTeachers: [{ index: 3, days: 4 }],
    officeAreas: ["updateStudent"],
    setup: { feePlans: 0.6, feeStudents: 0.7, timetable: 0.4, staffMethod: true, holidays: 2, upi: false, badPhone: true },
  },
  {
    name: "Demo Hill Top School",
    stage: "LIVE",
    stageDaysAgo: 28,
    status: { lifecycle: "TRIAL", subscriptionStatus: "TRIAL", pipelineStage: "QUALIFIED" },
    liveDaysAgo: 28,
    classes: 4,
    studentsPerClass: 10,
    teachers: 4,
    supportStaff: 0,
    attendance: [0.3, 0.75, 0.9],
    staffAttendance: 0,
    feeDay: 0,
    idleTeachers: [{ index: 1, days: 6 }, { index: 2, days: 5 }],
    officeAreas: ["updateStudent"],
    setup: { feePlans: 0.25, feeStudents: 0.2, timetable: 0, staffMethod: false, holidays: 0, upi: false, badPhone: false },
  },
  {
    name: "Demo New Joining School",
    stage: "ONBOARDING",
    stageDaysAgo: 8,
    status: { lifecycle: "TRIAL", subscriptionStatus: "TRIAL", pipelineStage: "WON" },
    liveDaysAgo: 4,
    classes: 5,
    studentsPerClass: 12,
    teachers: 5,
    supportStaff: 1,
    attendance: [0.75, 0.75, 0.75],
    staffAttendance: 0.5,
    feeDay: 0.35,
    idleTeachers: [],
    officeAreas: ["createStudent", "collectFee"],
    setup: { feePlans: 1, feeStudents: 0.5, timetable: 0, staffMethod: true, holidays: 4, upi: false, badPhone: true },
  },
  {
    name: "Demo Lotus Academy",
    stage: "ONBOARDING",
    stageDaysAgo: 20,
    status: { lifecycle: "TRIAL", subscriptionStatus: "TRIAL", pipelineStage: "WON" },
    liveDaysAgo: 0,
    classes: 3,
    studentsPerClass: 8,
    teachers: 3,
    supportStaff: 0,
    attendance: [0, 0, 0],
    staffAttendance: 0,
    feeDay: 0,
    idleTeachers: [],
    officeAreas: [],
    setup: { feePlans: 0, feeStudents: 0, timetable: 0, staffMethod: false, holidays: 0, upi: false, badPhone: false },
  },
];

const FIRST = ["Aarti", "Rohit", "Sunita", "Manoj", "Pooja", "Rakesh", "Neha", "Vikas", "Kavita", "Sanjay", "Anita", "Deepak", "Ritu", "Amit", "Priya", "Suresh"];
const LAST = ["Sharma", "Verma", "Yadav", "Singh", "Kumari", "Gupta", "Mishra", "Prasad", "Das", "Jha"];

// Small seeded random so every run gives the same picture.
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const personName = () => `${pick(FIRST)} ${pick(LAST)}`;

function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const localMidnight = (day: string) => new Date(`${day}T00:00:00`);
const isSunday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() === 0;

async function removeDemo(orgIds: string[]) {
  if (!orgIds.length) return;
  const where = { orgId: { in: orgIds } };
  await prisma.attendance.deleteMany({ where });
  await prisma.payment.deleteMany({ where });
  await prisma.feeInvoice.deleteMany({ where });
  await prisma.feeTemplate.deleteMany({ where });
  await prisma.timetableSlot.deleteMany({ where });
  await prisma.period.deleteMany({ where });
  await prisma.staffDay.deleteMany({ where });
  await prisma.teacherClass.deleteMany({ where });
  await prisma.student.deleteMany({ where });
  await prisma.teacher.deleteMany({ where });
  await prisma.staffMember.deleteMany({ where });
  await prisma.class.deleteMany({ where });
  await prisma.usageDaily.deleteMany({ where });
  await prisma.schoolHoliday.deleteMany({ where });
  await prisma.schoolSession.deleteMany({ where });
  await prisma.schoolConfig.deleteMany({ where });
  await prisma.user.deleteMany({ where });
  await prisma.saasAuditEvent.deleteMany({ where });
  await prisma.saasOnboardingTask.deleteMany({ where });
  await prisma.saasOrg.deleteMany({ where: { id: { in: orgIds } } });
}

async function createSchool(p: Profile, roles: Record<string, string>, today: string) {
  const slug = p.name.split(" ")[1].toLowerCase();
  const org = await prisma.saasOrg.create({
    data: { schoolName: p.name, ownerName: "Demo Owner", ownerEmail: `owner@${slug}.demo`, ownerPhone: "9000000000", city: "Patna", ...p.status, customerSince: new Date() },
  });
  const orgId = org.id;
  let phone = 9100000000 + Math.floor(rand() * 800000) * 10;
  const nextPhone = () => String((phone += 7));

  await prisma.schoolConfig.create({
    data: {
      id: `school:${orgId}`,
      orgId,
      name: p.name,
      weekdays: "[1,2,3,4,5,6]",
      upiId: p.setup.upi ? `${slug}@okaxis` : "",
      staffAttendanceJson: p.setup.staffMethod ? JSON.stringify({ location: true, lat: 25.6, lng: 85.1, radiusM: 150 }) : "",
    },
  });
  const session = await prisma.schoolSession.create({ data: { orgId, label: "2026-27", startsOn: "2026-04-01", endsOn: "2027-03-31", current: true } });
  const holidayDates = ["2026-08-15", "2026-10-02", "2026-10-20", "2026-11-08", "2026-12-25", "2027-01-26"].slice(0, p.setup.holidays);
  for (const date of holidayDates) await prisma.schoolHoliday.create({ data: { orgId, sessionId: session.id, date, name: "Holiday", source: "demo" } });

  // Office: the working admin, and a second admin who never logs in (the score must ignore them).
  const admin = await prisma.user.create({ data: { orgId, email: `admin@${slug}.demo`, password: "!demo", name: personName(), phone: nextPhone(), roleId: roles.ADMIN } });
  await prisma.user.create({ data: { orgId, email: `admin2@${slug}.demo`, password: "!demo", name: personName(), phone: nextPhone(), roleId: roles.ADMIN } });

  const classNames = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5"].slice(0, p.classes);
  const classes = [];
  for (const name of classNames) classes.push(await prisma.class.create({ data: { orgId, name, section: "A" } }));

  const teachers = [];
  for (let i = 0; i < p.teachers; i += 1) {
    const badPhone = p.setup.badPhone && i === p.teachers - 1;
    const user = await prisma.user.create({
      data: { orgId, email: `teacher${i + 1}@${slug}.demo`, password: "!demo", name: personName(), phone: badPhone ? "6000000001" : nextPhone(), roleId: roles.TEACHER },
    });
    const teacher = await prisma.teacher.create({ data: { orgId, userId: user.id, employeeId: `T${String(i + 1).padStart(3, "0")}` } });
    if (classes[i]) await prisma.teacherClass.create({ data: { orgId, teacherId: teacher.id, classId: classes[i].id, classTeacher: true } });
    teachers.push({ ...teacher, user });
  }
  const staff = [];
  for (let i = 0; i < p.supportStaff; i += 1) {
    staff.push(await prisma.staffMember.create({ data: { orgId, name: personName(), title: i ? "Peon" : "Accountant", employeeId: `S${String(i + 1).padStart(3, "0")}`, phone: nextPhone() } }));
  }

  const students: { id: string; classId: string }[] = [];
  let adm = 1;
  for (const c of classes) {
    for (let i = 0; i < p.studentsPerClass; i += 1) {
      students.push(await prisma.student.create({ data: { orgId, classId: c.id, admissionNo: `${slug.toUpperCase()}-${adm++}`, name: personName() }, select: { id: true, classId: true } }));
    }
  }

  // Setup: fee plans, fee invoices, timetable.
  for (const c of classes.slice(0, Math.round(classes.length * p.setup.feePlans))) await prisma.feeTemplate.create({ data: { orgId, classId: c.id, sessionId: session.id, name: "Monthly fee" } });
  const invoiced = students.slice(0, Math.round(students.length * p.setup.feeStudents));
  const invoices = [];
  for (const s of invoiced) {
    invoices.push(await prisma.feeInvoice.create({ data: { orgId, studentId: s.id, classId: s.classId, period: "2026-11", title: "November fee", amount: 800, dueDate: new Date("2026-11-10T00:00:00Z") } }));
  }
  const period = await prisma.period.create({ data: { orgId, name: "Period 1", startsAt: "09:00", endsAt: "09:40", sortOrder: 1 } });
  for (const c of classes.slice(0, Math.round(classes.length * p.setup.timetable))) {
    for (const weekday of [1, 2, 3, 4, 5, 6]) await prisma.timetableSlot.create({ data: { orgId, classId: c.id, periodId: period.id, weekday } });
  }

  // Activity: every school day from go-live until yesterday (today is left for live testing).
  const days: string[] = [];
  for (let i = p.liveDaysAgo; i >= 1; i -= 1) {
    const d = addDays(today, -i);
    if (!isSunday(d) && !holidayDates.includes(d)) days.push(d);
  }
  const usage = new Map<string, { day: string; userId: string; role: string; ops: Record<string, number> }>();
  const use = (day: string, userId: string, role: string, op: string, n = 1) => {
    const key = `${day}|${userId}`;
    const row = usage.get(key) || { day, userId, role, ops: { "GET /api/v1/record": 4 } };
    row.ops[op] = (row.ops[op] || 0) + n;
    usage.set(key, row);
  };
  const ageOf = (day: string) => days.length - 1 - days.indexOf(day); // 0 = yesterday
  for (const day of days) {
    const age = ageOf(day);
    const chance = age < 6 ? p.attendance[0] : age < 12 ? p.attendance[1] : p.attendance[2];
    for (const [ci, c] of classes.entries()) {
      const t = teachers[ci];
      const idle = t && p.idleTeachers.find((x) => x.index === ci && age < x.days);
      if (idle || rand() > chance) continue;
      const byOffice = p.officeMarksFor === ci || !t;
      const markerId = byOffice ? admin.id : t.userId;
      for (const s of students.filter((x) => x.classId === c.id)) {
        await prisma.attendance.create({ data: { orgId, studentId: s.id, date: localMidnight(day), status: rand() < 0.9 ? "PRESENT" : "ABSENT", markedById: markerId } });
      }
      use(day, markerId, byOffice ? "ADMIN" : "TEACHER", "markAttendance");
    }
    for (const [ti, t] of teachers.entries()) {
      const idle = p.idleTeachers.find((x) => x.index === ti && age < x.days);
      if (idle || p.officeMarksFor === ti || rand() > p.staffAttendance) continue;
      await prisma.staffDay.create({ data: { orgId, teacherId: t.id, date: localMidnight(day), status: "PRESENT", inAt: "08:5" + Math.floor(rand() * 9), inVia: "location", markedById: t.userId } });
      use(day, t.userId, "TEACHER", "markStaffAttendanceHere");
    }
    for (const s of staff) {
      if (rand() > p.staffAttendance) continue;
      await prisma.staffDay.create({ data: { orgId, staffId: s.id, date: localMidnight(day), status: "PRESENT", inAt: "09:00", markedById: admin.id } });
      use(day, admin.id, "ADMIN", "markStaffAttendance");
    }
    if (invoices.length && rand() < p.feeDay) {
      const n = 1 + Math.floor(rand() * 3);
      for (let k = 0; k < n; k += 1) {
        const inv = pick(invoices);
        await prisma.payment.create({ data: { orgId, invoiceId: inv.id, amount: 400, method: rand() < 0.5 ? "CASH" : "UPI", paidAt: new Date(`${day}T10:${10 + k}:00+05:30`) } });
      }
      use(day, admin.id, "ADMIN", "collectPartialFees", n);
    }
    for (const op of p.officeAreas) if (rand() < 0.6) use(day, admin.id, "ADMIN", op);
  }
  for (const row of usage.values()) {
    await prisma.usageDaily.create({ data: { day: row.day, orgId, userId: row.userId, role: row.role, platform: "android", requests: 20 + Math.floor(rand() * 60), opsJson: JSON.stringify(row.ops) } });
  }
  const stageAt = new Date(`${addDays(today, -p.stageDaysAgo)}T10:00:00+05:30`);
  await prisma.saasAuditEvent.create({ data: { orgId, actorEmail: "demo@anekio.local", action: "HEALTH_STAGE", entityType: "ORGANISATION", entityId: orgId, detail: p.stage, createdAt: stageAt } });
  await prisma.saasOrg.update({ where: { id: orgId }, data: { onboardingStatus: p.stage === "LIVE" ? "COMPLETE" : "IN_PROGRESS", customerSince: stageAt } });
  return { orgId, classes: classes.length, students: students.length, teachers: teachers.length, staff: staff.length, days: days.length };
}

runWithoutTenant(async () => {
  const existing = await prisma.saasOrg.findMany({ where: { schoolName: { in: DEMO_SCHOOLS.map((s) => s.name) } }, select: { id: true } });
  await removeDemo(existing.map((o) => o.id));
  if (process.argv.includes("--clean")) {
    console.log(`Removed ${existing.length} demo school(s).`);
    return;
  }
  const roleRows = await prisma.role.findMany({ where: { slug: { in: ["ADMIN", "TEACHER"] } }, select: { id: true, slug: true } });
  const roles = Object.fromEntries(roleRows.map((r) => [r.slug, r.id]));
  if (!roles.ADMIN || !roles.TEACHER) throw new Error("ADMIN / TEACHER roles missing: run npm run db:seed once first.");
  const today = istDay();
  for (const p of DEMO_SCHOOLS) {
    const r = await createSchool(p, roles, today);
    console.log(`[${p.stage}] ${p.name}: ${r.classes} classes, ${r.students} students, ${r.teachers} teachers, ${r.staff} staff, ${r.days} school days of activity`);
  }
  console.log("Open http://localhost:4000/anekio-admin?view=health");
})
  .catch((e) => {
    console.error("ERR", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
