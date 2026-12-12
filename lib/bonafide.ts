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

function prettyDate(date: Date | null | undefined) {
  if (!date) return "";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
}

/** "2026-27" for the current school session. */
export async function bonafideSessionLabel() {
  const { current } = await ensureSchoolSessions();
  const start = Number(String(current.startsOn).slice(0, 4));
  const end = Number(String(current.endsOn).slice(0, 4));
  return `${start}-${String(end === start ? start + 1 : end).slice(2)}`;
}

/** The certificate wording, from the student's record. Pure so it can be tested. */
export function bonafideStatement(row: {
  name: string;
  gender: string;
  parent: string;
  schoolName: string;
  classLabel: string;
  session: string;
  admissionNo: string;
  born: string;
  conduct: string;
  purpose: string;
}) {
  const p = pronouns(row.gender);
  const parent = row.parent ? `, ${p.child} of ${row.parent},` : "";
  const school = row.schoolName ? row.schoolName : "this school";
  const facts = [`admission number ${row.admissionNo}`, row.born ? `date of birth ${row.born} as per school records` : ""].filter(Boolean).join(", and ");
  const lines = [
    `This is to certify that ${row.name}${parent} is a bonafide student of ${school}. ${p.subject} is studying in Class ${row.classLabel} in the academic session ${row.session}, with ${facts}.`,
  ];
  if (row.conduct) lines.push(`${p.possessive} conduct and character are ${row.conduct.toLowerCase()}.`);
  if (row.purpose) lines.push(`This certificate is issued on request for the purpose of ${row.purpose}.`);
  return lines.join("\n\n");
}

/** Server-side bonafide data for one current student. Throws for students who have left or not joined yet. */
export async function bonafideData(studentId: string, input: BonafideInput, schoolName: string) {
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
  const born = prettyDate(student.dateOfBirth);
  const parent = student.parent?.user.name || "";
  return {
    studentPatch: { name: student.name, gender: student.gender, admissionNo: student.admissionNo, classLabel, parent, born },
    bonafide: {
      purposeKey: purpose ? (BONAFIDE_PURPOSES.some((row) => row.key === input.purpose) ? input.purpose : "OTHER") : "",
      purpose,
      conduct,
      addressedTo,
      session,
      salutation: addressedTo ? `To,\n${addressedTo}` : "TO WHOM IT MAY CONCERN",
      statement: bonafideStatement({ name: student.name, gender: student.gender, parent, schoolName, classLabel, session, admissionNo: student.admissionNo, born, conduct, purpose }),
    },
  };
}

/** Sample data for the template designer preview. */
export function sampleBonafide(schoolName = "") {
  const sample = { name: "Aarav Kumar", gender: "Boy", parent: "Rajesh Kumar", classLabel: "4-A", session: "2026-27", admissionNo: "1023", born: "12 March 2016", conduct: "Good", purpose: "opening a bank account" };
  return {
    bonafide: {
      purposeKey: "BANK",
      purpose: sample.purpose,
      conduct: sample.conduct,
      addressedTo: "",
      session: sample.session,
      salutation: "TO WHOM IT MAY CONCERN",
      statement: bonafideStatement({ ...sample, schoolName }),
    },
  };
}
