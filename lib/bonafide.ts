import { prisma } from "./prisma";
import { ensureSchoolSessions } from "./school-session";

/** Why the family needs the certificate. The key is stored; the phrase completes "for the purpose of …". */
export const BONAFIDE_PURPOSES = [
  { key: "BANK", label: "Bank account", phrase: "opening a bank account" },
  { key: "SCHOLARSHIP", label: "Scholarship", phrase: "applying for a scholarship" },
  { key: "PASSPORT", label: "Passport", phrase: "a passport application" },
  { key: "AADHAAR", label: "Aadhaar", phrase: "Aadhaar enrolment or update" },
  { key: "TRAVEL", label: "Travel concession", phrase: "a railway / bus travel concession" },
  { key: "SPORTS", label: "Sports / competition", phrase: "taking part in sports and competitions" },
  { key: "OTHER", label: "Other", phrase: "" },
] as const;

export const BONAFIDE_REPEAT_DAYS = 30;

export type BonafideInput = { purpose?: string; purposeText?: string; conduct?: string; addressedTo?: string };

type Pronouns = { child: string; subject: string; possessive: string };

function pronouns(gender: string): Pronouns {
  if (/^(boy|male|m)$/i.test(gender.trim())) return { child: "son", subject: "He", possessive: "His" };
  if (/^(girl|female|f)$/i.test(gender.trim())) return { child: "daughter", subject: "She", possessive: "Her" };
  return { child: "ward", subject: "The student", possessive: "The student's" };
}

export function bonafidePurposePhrase(input: BonafideInput) {
  const preset = BONAFIDE_PURPOSES.find((row) => row.key === input.purpose);
  if (preset && preset.key !== "OTHER") return preset.phrase;
  return String(input.purposeText || "").trim().replace(/\.+$/, "").slice(0, 120);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const ORDINAL_ONES = ["", "First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh", "Twelfth", "Thirteenth", "Fourteenth", "Fifteenth", "Sixteenth", "Seventeenth", "Eighteenth", "Nineteenth"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function under100(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function yearWords(year: number) {
  const thousands = Math.floor(year / 1000);
  const hundreds = Math.floor((year % 1000) / 100);
  const rest = year % 100;
  return [thousands ? `${ONES[thousands]} Thousand` : "", hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? under100(rest) : ""].filter(Boolean).join(" ");
}

function dayWords(day: number) {
  if (day < 20) return ORDINAL_ONES[day];
  if (day % 10 === 0) return `${TENS[day / 10].slice(0, -1)}ieth`;
  return `${TENS[Math.floor(day / 10)]} ${ORDINAL_ONES[day % 10]}`;
}

/** "12-03-2016 (Twelfth March Two Thousand Sixteen)": schools write the date of birth in figures and words. */
export function dateOfBirthLine(date: Date | null | undefined) {
  if (!date) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "numeric", year: "numeric", timeZone: "Asia/Kolkata" }).formatToParts(date).map((p) => [p.type, Number(p.value)])
  ) as { day: number; month: number; year: number };
  const figures = `${String(parts.day).padStart(2, "0")}-${String(parts.month).padStart(2, "0")}-${parts.year}`;
  return `${figures} (${dayWords(parts.day)} ${MONTHS[parts.month - 1]} ${yearWords(parts.year)})`;
}

/** "2026-27" for the current school session. */
export async function bonafideSessionLabel() {
  const { current } = await ensureSchoolSessions();
  const start = Number(String(current.startsOn).slice(0, 4));
  const end = Number(String(current.endsOn).slice(0, 4));
  return `${start}-${String(end === start ? start + 1 : end).slice(2)}`;
}

/**
 * The certificate wording, from the student's record. Pure so it can be tested.
 * statement: the opening paragraph (key facts in **bold**); the details box follows it on the page.
 * closing: conduct and purpose, after the details box.
 */
export function bonafideWording(row: { name: string; gender: string; parent: string; schoolName: string; classLabel: string; session: string; conduct: string; purpose: string }) {
  const p = pronouns(row.gender);
  const parent = row.parent ? `, ${p.child} of **${row.parent}**,` : "";
  const school = row.schoolName ? `**${row.schoolName}**` : "this school";
  const statement = `This is to certify that **${row.name}**${parent} is a bonafide student of ${school}, studying in **Class ${row.classLabel}** during the academic session **${row.session}**. ${p.possessive} particulars as per the school admission register are given below.`;
  const closing = [
    row.conduct ? `${p.possessive} conduct and character are ${row.conduct.toLowerCase()}.` : "",
    row.purpose ? `This certificate is issued on request for the purpose of ${row.purpose}.` : "",
  ].filter(Boolean).join("\n\n");
  return { statement, closing };
}

/** Server-side bonafide data for one current student. Throws for students who have left or not joined yet. */
export async function bonafideData(studentId: string, input: BonafideInput, school: { name: string; city: string; signatory: string }) {
  const student = await prisma.student.findFirst({
    where: { id: studentId },
    select: {
      name: true,
      gender: true,
      admissionNo: true,
      dateOfBirth: true,
      leftOn: true,
      joinsSessionId: true,
      class: { select: { name: true, section: true } },
      parent: { select: { user: { select: { name: true } } } },
    },
  });
  if (!student) throw new Error("Student not found.");
  if (student.leftOn) throw new Error(`${student.name} has left the school. Issue a transfer certificate instead.`);
  if (student.joinsSessionId) throw new Error(`${student.name} joins next year. A bonafide can be issued once the new session starts.`);
  // The Bonafide screen always sends a purpose; a bonafide issued from the general Documents list may not.
  const purpose = bonafidePurposePhrase(input);
  const conduct = String(input.conduct ?? "Good").trim().slice(0, 40);
  const addressedTo = String(input.addressedTo || "").trim().slice(0, 200);
  const session = await bonafideSessionLabel();
  const classLabel = student.class.section ? `${student.class.name}-${student.class.section}` : student.class.name;
  const dob = dateOfBirthLine(student.dateOfBirth);
  const parent = student.parent?.user.name || "";
  const wording = bonafideWording({ name: student.name, gender: student.gender, parent, schoolName: school.name, classLabel, session, conduct, purpose });
  return {
    studentPatch: { name: student.name, gender: student.gender, admissionNo: student.admissionNo, classLabel, parent },
    bonafide: {
      purposeKey: purpose ? (BONAFIDE_PURPOSES.some((row) => row.key === input.purpose) ? input.purpose : "OTHER") : "",
      purpose,
      conduct,
      addressedTo,
      session,
      salutation: addressedTo ? `To,\n${addressedTo}` : "TO WHOM IT MAY CONCERN",
      dob,
      place: school.city,
      // "Principal" is the default signatory, not a name: print the name line only when the school set one.
      principalName: /^principal$/i.test(school.signatory.trim()) ? "" : school.signatory.trim(),
      ...wording,
    },
  };
}

/** Sample data for the template designer preview. */
export function sampleBonafide(school: { name: string; city: string; signatory: string }) {
  const sample = { name: "Aarav Kumar", gender: "Boy", parent: "Rajesh Kumar", classLabel: "4-A", session: "2026-27", conduct: "Good", purpose: "opening a bank account" };
  return {
    student: { name: sample.name, parent: sample.parent, classLabel: sample.classLabel, admissionNo: "1023" },
    bonafide: {
      purposeKey: "BANK",
      purpose: sample.purpose,
      conduct: sample.conduct,
      addressedTo: "",
      session: sample.session,
      salutation: "TO WHOM IT MAY CONCERN",
      dob: dateOfBirthLine(new Date("2016-03-12T06:00:00Z")),
      place: school.city,
      principalName: /^principal$/i.test(school.signatory.trim()) ? "" : school.signatory.trim(),
      ...bonafideWording({ ...sample, schoolName: school.name }),
    },
  };
}
