import { describe, expect, it } from "vitest";
import { exactDateRange, openingInvoiceTitle, openingInvoiceTitleTill, payRangeLabel } from "../../lib/fees";
import { feeMonthLabel } from "../../lib/fee-register";

const jan = "31 Dec 2026 to 30 Jan 2027 · Monthly fee";
const feb = "31 Jan 2027 to 27 Feb 2027 · Monthly fee";

describe("fee labels", () => {
  it("shows exact dates for students with their own billing day", () => {
    expect(openingInvoiceTitleTill(new Date(2026, 10, 14))).toBe("Fees till 14 Nov 2026");
    expect(feeMonthLabel("2026-12", jan)).toBe("31 Dec – 30 Jan");
    expect(payRangeLabel([jan])).toBe("31 Dec 2026 to 30 Jan 2027");
    expect(payRangeLabel([feb, jan])).toBe("31 Dec 2026 to 27 Feb 2027");
    expect(payRangeLabel([jan, "Fees till 31 Dec 2026"])).toBe("Fees till 30 Jan 2027");
  });

  it("keeps month labels for every other school", () => {
    const month = "December 2026 · Monthly fee";
    expect(openingInvoiceTitle("2026-10")).toBe("Fees till October 2026");
    for (const titles of [[], [month], [month, "January 2027 · 1-A · Apr 2026 – Mar 2027"], ["Fees till October 2026"], ["Books"], [jan, "Books"]]) expect(exactDateRange(titles)).toBeNull();
    expect(feeMonthLabel("2026-12", month)).toBe("Dec 2026");
    expect(payRangeLabel([month])).toBe("December 2026");
    expect(payRangeLabel(["January 2027 · Monthly fee", month])).toBe("December 2026 to January 2027");
  });
});
