import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { parsePayrollRules, timingOn } from "../../lib/payroll";
import { groupByShift, shiftNotStarted, StaffShiftsSettings } from "../staff-shifts";

const mockAct = jest.fn();
jest.mock("../../lib/mutate", () => ({ act: (...args: unknown[]) => mockAct(...args) }));
jest.mock("../date-field", () => ({ DateField: () => null, TimePicker: () => null }));

const rules = parsePayrollRules(JSON.stringify({ startTime: "08:00", endTime: "14:00", graceMinutes: 10 }));
const evening = { from: "2026-11-04", shiftId: "e", name: "Evening", startTime: "14:00", endTime: "20:00", graceMinutes: 10 };
const guard = { id: "g", kind: "staff" as const, name: "Ramesh", role: "Guard", phone: "", shifts: [evening] };
const tara = { id: "t", kind: "teacher" as const, name: "Tara", role: "Teacher", phone: "", shifts: [] };

describe("staff shifts", () => {
  it("uses the shift from its date and school time before it", () => {
    expect(timingOn(guard.shifts, "2026-11-03", rules).startTime).toBe("08:00");
    expect(timingOn(guard.shifts, "2026-11-04", rules).startTime).toBe("14:00");
    expect(timingOn([evening, { ...evening, from: "2026-11-06", shiftId: "", startTime: "" }], "2026-11-06", rules).startTime).toBe("08:00");
  });

  it("groups the day by shift with school time last", () => {
    expect(groupByShift([tara, guard], "2026-11-04", rules).map((g) => [g.title, g.members.length])).toEqual([["Evening", 1], ["School time", 1]]);
  });

  it("knows a shift that has not begun", () => {
    expect(shiftNotStarted(guard, "2026-11-04", new Date(2026, 10, 4, 11, 0))).toBe(true);
    expect(shiftNotStarted(guard, "2026-11-04", new Date(2026, 10, 4, 14, 1))).toBe(false);
    expect(shiftNotStarted(tara, "2026-11-04", new Date(2026, 10, 4, 6, 0))).toBe(false);
  });

  it("makes a shift, then adds the chosen staff", async () => {
    mockAct.mockResolvedValue({ id: "new" });
    const onSaved = jest.fn().mockResolvedValue(undefined);
    const view = await render(<StaffShiftsSettings token="t" shifts={[]} staff={[tara]} rules={rules} canEdit onSaved={onSaved} />);
    await fireEvent.press(view.getByText("+ New shift"));
    await fireEvent.press(view.getByText("Save and add staff"));
    await waitFor(() => expect(view.getByText(/Give the shift a name/)).toBeTruthy());
    expect(mockAct).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByLabelText("Shift name"), "Morning");
    await fireEvent.press(view.getByText("Save and add staff"));
    await waitFor(() => expect(view.getByText("Choose staff")).toBeTruthy());
    await fireEvent.press(view.getByLabelText("Tara"));
    await fireEvent.press(view.getByText("Add 1 person"));
    await waitFor(() => expect(mockAct).toHaveBeenLastCalledWith("t", "assignStaffShift", expect.objectContaining({ shiftId: "new", people: [{ kind: "teacher", id: "t" }] })));
  });
});
