import { describe, expect, it } from "vitest";
import {
  LIBRARY_DOCUMENT_TYPE_IDS,
  defaultLayout,
  isFeeDocumentType,
  attachesOnSaveDocumentType,
  libraryBuiltInTemplates,
  libraryDocumentCategories,
  libraryDocumentTypes,
  pickAttachedReportCardType,
  attachedZoneForDocumentType,
  documentModuleOwner,
  examReleaseUsesTemplate,
  admitCardData,
} from "../../lib/document-studio";

describe("document studio library", () => {
  it("exposes exactly the eleven office templates in the requested order", () => {
    expect([...LIBRARY_DOCUMENT_TYPE_IDS]).toEqual([
      "STUDENT_ID",
      "EMPLOYEE_ID",
      "ADMIT_CARD",
      "FEE_INVOICE",
      "PAYMENT_RECEIPT",
      "REPORT_CARD",
      "ADMISSION_CONFIRMATION",
      "EXAM_DATE_SHEET",
      "CONSOLIDATED_REPORT",
      "TRANSFER_CERTIFICATE",
      "BONAFIDE",
      "SALARY_SLIP",
    ]);
    expect(libraryDocumentTypes().map((row) => row.id)).toEqual([...LIBRARY_DOCUMENT_TYPE_IDS]);
    expect(libraryBuiltInTemplates().map((row) => row.type)).toEqual([...LIBRARY_DOCUMENT_TYPE_IDS]);
    expect(libraryDocumentCategories().map((row) => row.id)).toEqual(["STUDENT", "ACADEMIC", "FEES", "EMPLOYEE"]);
  });

  it("keeps ID cards as landscape CR80 with a large verification QR", () => {
    for (const type of ["STUDENT_ID", "EMPLOYEE_ID"] as const) {
      const row = libraryBuiltInTemplates().find((item) => item.type === type);
      expect(row?.pageSize).toBe("CR80");
      expect(row?.orientation).toBe("LANDSCAPE");
      const qr = defaultLayout(type).elements.find((item) => item.type === "VERIFY_QR");
      expect(qr?.width).toBeGreaterThanOrEqual(16);
      expect(defaultLayout(type).elements.some((item) => item.type === "BARCODE")).toBe(true);
      expect(defaultLayout(type).elements.some((item) => item.type === "PHOTO")).toBe(true);
      const name = defaultLayout(type).elements.find((item) => item.field === (type === "STUDENT_ID" ? "student.name" : "employee.name"));
      expect(name?.fontSize).toBeGreaterThanOrEqual(16);
    }
  });

  it("gives A4 templates readable titles and a verification QR", () => {
    for (const type of LIBRARY_DOCUMENT_TYPE_IDS.filter((id) => id !== "STUDENT_ID" && id !== "EMPLOYEE_ID" && id !== "ADMIT_CARD")) {
      const layout = defaultLayout(type);
      expect(layout.elements.some((item) => item.type === "VERIFY_QR")).toBe(true);
      const title = layout.elements.find((item) => item.id === "title");
      expect(title?.fontSize || 0).toBeGreaterThanOrEqual(14);
    }
  });

  it("keeps the exam result to marks and grades", () => {
    const layout = defaultLayout("REPORT_CARD");
    const fields = layout.elements.map((item) => item.field).filter(Boolean);
    expect(fields).toEqual(expect.arrayContaining([
      "school.name",
      "exam.name",
      "exam.session",
      "student.name",
      "student.classLabel",
      "student.rollNo",
      "results.marks",
      "results.score",
      "results.percentage",
      "results.overallGrade",
      "results.outcome",
      "results.teacherRemark",
      "results.gradeScale",
    ]));
    for (const field of ["results.activities", "results.attendanceBar", "results.workingDays", "results.promotionStatus"]) {
      expect(fields).not.toContain(field);
    }
    expect(layout.elements.find((item) => item.field === "results.marks")?.value).toBe("bars");
    expect(layout.elements.find((item) => item.field === "student.name")?.fontSize).toBeGreaterThanOrEqual(16);
  });

  it("keeps every report-card field and a display-size title on the consolidated report", () => {
    const layout = defaultLayout("CONSOLIDATED_REPORT");
    const fields = layout.elements.map((item) => item.field).filter(Boolean);
    expect(fields).toEqual(expect.arrayContaining([
      "school.name",
      "school.address",
      "school.contact",
      "school.academicYear",
      "school.sessionTitle",
      "document.number",
      "student.name",
      "student.admissionNo",
      "student.className",
      "student.sectionName",
      "student.rollNo",
      "student.born",
      "student.id",
      "results.marks",
      "results.totalMarks",
      "results.marksObtained",
      "results.percentage",
      "results.overallGrade",
      "results.attendancePercentage",
      "results.classRank",
      "results.workingDays",
      "results.daysPresent",
      "results.daysAbsent",
      "results.attendanceBar",
      "results.activities",
      "results.teacherRemark",
      "results.promotionStatus",
      "results.nextClass",
      "staff.classTeacherName",
      "staff.principalName",
      "school.website",
    ]));
    expect(layout.elements.find((item) => item.id === "title")?.fontSize).toBeGreaterThanOrEqual(16);
    expect(layout.elements.find((item) => item.field === "student.name")?.fontSize).toBeGreaterThanOrEqual(16);
  });

  it("makes fee invoice and payment receipt show billing and payment details", () => {
    const invoice = defaultLayout("FEE_INVOICE").elements.map((item) => item.field).filter(Boolean);
    expect(invoice).toEqual(expect.arrayContaining([
      "student.name",
      "student.classLabel",
      "student.admissionNo",
      "student.parent",
      "student.parentPhone",
      "document.issueDate",
      "document.dueDate",
      "fees.term",
      "fees.status",
      "fees.lines",
      "fees.amount",
      "fees.paid",
      "fees.due",
      "fees.upiId",
      "fees.bankName",
      "fees.account",
    ]));
    const receipt = defaultLayout("PAYMENT_RECEIPT").elements.map((item) => item.field).filter(Boolean);
    expect(receipt).toEqual(expect.arrayContaining([
      "fees.method",
      "fees.reference",
      "fees.receivedBy",
      "fees.receivedAt",
      "fees.receivedNote",
      "fees.paid",
      "fees.lines",
    ]));
    expect(defaultLayout("FEE_INVOICE").elements.find((item) => item.id === "title")?.fontSize).toBeGreaterThanOrEqual(16);
    expect(defaultLayout("PAYMENT_RECEIPT").elements.find((item) => item.field === "fees.method")).toBeTruthy();
  });

  it("prints the student admit card on A5 as a compact hall ticket", () => {
    const row = libraryBuiltInTemplates().find((item) => item.type === "ADMIT_CARD");
    expect(row?.pageSize).toBe("A5");
    expect(row?.orientation).toBe("LANDSCAPE");
    const layout = defaultLayout("ADMIT_CARD");
    expect(layout.elements.length).toBeLessThan(32);
    const fields = layout.elements.map((item) => item.field).filter(Boolean);
    expect(fields).toEqual(expect.arrayContaining([
      "school.name",
      "exam.name",
      "student.name",
      "student.classLabel",
      "student.rollNo",
      "student.admissionNo",
      "student.born",
      "exam.schedule",
      "document.number",
    ]));
    expect(layout.elements.some((item) => item.type === "PHOTO")).toBe(true);
    expect(layout.elements.some((item) => item.type === "VERIFY_QR")).toBe(true);
    expect(layout.elements.find((item) => item.id === "title")?.fontSize).toBeGreaterThanOrEqual(14);
  });

  it("prints admit card exam dates with the session year, never 2001", () => {
    const rows = (schedule: Record<string, string>[]) =>
      ((admitCardData({ school: { sessionStart: "2026-04-01", sessionEnd: "2027-03-31" }, exam: { schedule } }).exam as { schedule: { Date: string }[] }).schedule).map((row) => row.Date);
    expect(rows([{ subject: "English", date: "2026-12-08" }])).toEqual(["Tue, 08 Dec 2026"]);
    expect(rows([{ subject: "English", date: "8 Dec" }, { subject: "Hindi", date: "12 Feb" }])).toEqual(["Tue, 08 Dec 2026", "Fri, 12 Feb 2027"]);
    expect(rows([{ Subject: "English", Date: "11 Sep 2026" }])).toEqual(["Fri, 11 Sep 2026"]);
  });

  it("keeps navy fills on the consolidated report so print matches the screen design", () => {
    const layout = defaultLayout("CONSOLIDATED_REPORT");
    expect(layout.elements.find((item) => item.id === "header-a")?.background).toBe("#1B365D");
    expect(layout.elements.find((item) => item.id === "title-bg")?.background).toBe("#1B365D");
    expect(layout.elements.find((item) => item.id === "acad-head")?.background).toBe("#1B365D");
    expect(layout.elements.find((item) => item.id === "sum-grade")?.background).toBe("#1B365D");
  });

  it("attaches each published library template to its live zone", () => {
    expect(attachedZoneForDocumentType("FEE_INVOICE")).toBe("Fees invoices and parent pay links");
    expect(attachedZoneForDocumentType("PAYMENT_RECEIPT")).toBe("Fees payment receipts");
    expect(attachedZoneForDocumentType("STUDENT_ID")).toBe("People · student ID cards");
    expect(attachedZoneForDocumentType("SALARY_SLIP")).toBe("Staff payroll salary slips");
    expect(attachedZoneForDocumentType("ADMIT_CARD")).toBe("Exams · admit cards");
    expect(attachedZoneForDocumentType("REPORT_CARD")).toBe("Examination downloads and Exams");
    expect(isFeeDocumentType("FEE_INVOICE")).toBe(true);
    expect(isFeeDocumentType("PAYMENT_RECEIPT")).toBe(true);
    expect(isFeeDocumentType("STUDENT_ID")).toBe(false);
    expect(attachesOnSaveDocumentType("ADMIT_CARD")).toBe(true);
    expect(attachesOnSaveDocumentType("REPORT_CARD")).toBe(true);
    expect(attachesOnSaveDocumentType("STUDENT_ID")).toBe(false);
    expect(documentModuleOwner("FEE_INVOICE")).toBe("fees");
    expect(documentModuleOwner("ADMIT_CARD")).toBe("exams");
    expect(documentModuleOwner("REPORT_CARD")).toBe("exams");
    expect(examReleaseUsesTemplate("ADMIT_CARD")).toBe(true);
    expect(examReleaseUsesTemplate("FEE_INVOICE")).toBe(false);
  });

  it("attaches the published report-card family template to sitting and paper downloads", () => {
    expect(pickAttachedReportCardType(["REPORT_CARD"], "sitting")).toBe("REPORT_CARD");
    expect(pickAttachedReportCardType(["CONSOLIDATED_REPORT"], "sitting")).toBe("CONSOLIDATED_REPORT");
    expect(pickAttachedReportCardType(["GRADE_SHEET", "REPORT_CARD"], "paper")).toBe("GRADE_SHEET");
    expect(pickAttachedReportCardType(["FEE_INVOICE"], "sitting")).toBeNull();
  });
});
