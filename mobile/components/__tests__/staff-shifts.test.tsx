import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { parsePayrollRules, timingOn } from "../../lib/payroll";
import { groupByShift, likelyPm, shiftNotStarted, StaffShiftsSettings } from "../staff-shifts";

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

  const day = { shiftId: "d", name: "Day", startTime: "10:00", endTime: "13:00", graceMinutes: 10 };
  const both = { ...guard, shifts: [{ ...evening, more: [day] }] };

  it("lists a person with two shifts under both, by start time", () => {
    expect(groupByShift([tara, both], "2026-11-04", rules).map((g) => [g.title, g.members.length])).toEqual([["Day", 1], ["Evening", 1], ["School time", 1]]);
    const noon = new Date(2026, 10, 4, 12, 0);
    expect([shiftNotStarted(both, "2026-11-04", noon, "d"), shiftNotStarted(both, "2026-11-04", noon, "e")]).toEqual([false, true]);
  });

  it("spots AM picked for PM", () => {
    expect([likelyPm("02:00", "16:00"), likelyPm("06:00", "20:00"), likelyPm("07:00", "13:00"), likelyPm("08:00", "20:00")]).toEqual(["14:00", "18:00", "", ""]);
  });

  it("asks whether to do both shifts or move", async () => {
    mockAct.mockReset().mockResolvedValue({ count: 1 });
    const now = { ...guard, shifts: [{ ...evening, from: "2020-01-01" }] };
    const view = await render(<StaffShiftsSettings token="t" shifts={[{ id: "d", ...day }]} staff={[now, tara]} rules={rules} canEdit onSaved={jest.fn().mockResolvedValue(undefined)} />);
    await fireEvent.press(view.getByText("Add staff"));
    await fireEvent.press(view.getByLabelText("Tara"));
    expect(view.queryByText("Do both shifts")).toBeNull();
    await fireEvent.press(view.getByLabelText("Ramesh"));
    expect(view.getByText("Ramesh is already in Evening.")).toBeTruthy();
    await fireEvent.press(view.getByText("Add 2 people"));
    await waitFor(() => expect(mockAct).toHaveBeenLastCalledWith("t", "assignStaffShift", expect.objectContaining({ shiftId: "d", keep: true })));
  });
});
