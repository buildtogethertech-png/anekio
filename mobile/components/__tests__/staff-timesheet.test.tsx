import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { StaffTimesheet } from "../staff-timesheet";
import { act as mutate } from "../../lib/mutate";
import { ymd } from "../../lib/calendar";
import { DEFAULT_PAYROLL_RULES } from "../../lib/payroll";

jest.mock("../../lib/mutate", () => ({ act: jest.fn() }));
jest.mock("../date-field", () => ({ TimePicker: () => null }));
jest.mock("@expo/vector-icons/Ionicons", () => {
  return function MockIonicon() {
    return null;
  };
});

const mockAct = mutate as jest.MockedFunction<typeof mutate>;
const today = ymd(new Date());
const everyDay = { weekdays: [1, 2, 3, 4, 5, 6, 7], holidays: [] };

function tara(days: { date: string; status: string; inAt?: string; outAt?: string }[]) {
  return [{ kind: "teacher", id: "t1", name: "Tara Teacher", days }] as never;
}

beforeEach(() => jest.clearAllMocks());

describe("StaffTimesheet out time", () => {
  it("shows the out time under the in time", () => {
    render(
      <StaffTimesheet staff={tara([{ date: today, status: "PRESENT", inAt: "08:20", outAt: "15:10" }])} calendar={everyDay} rules={DEFAULT_PAYROLL_RULES} token="t" canEdit onBack={jest.fn()} onSaved={jest.fn()} />
    );
    expect(screen.getAllByText("08:20").length).toBeGreaterThan(1);
    expect(screen.getByLabelText("Out 15:10")).toBeTruthy();
  });

  it("lets the office set the out time", async () => {
    mockAct.mockResolvedValue({ ok: true } as never);
    const onSaved = jest.fn().mockResolvedValue(undefined);
    render(<StaffTimesheet staff={tara([{ date: today, status: "PRESENT", inAt: "08:20" }])} calendar={everyDay} rules={DEFAULT_PAYROLL_RULES} token="t" canEdit onBack={jest.fn()} onSaved={onSaved} />);
    fireEvent.press(screen.getByLabelText("Edit Tara Teacher in times"));
    fireEvent.changeText(screen.getByLabelText("Out time"), "15.30");
    fireEvent.press(screen.getByText("Save times"));
    await waitFor(() =>
      expect(mockAct).toHaveBeenCalledWith("t", "markStaffAttendance", {
        date: today,
        rows: [{ kind: "teacher", id: "t1", status: "PRESENT", inAt: "08:20", outAt: "15:30", clear: false, seenInAt: expect.any(String) }],
      })
    );
  });

  it("refuses an out time before the in time", async () => {
    render(<StaffTimesheet staff={tara([{ date: today, status: "PRESENT", inAt: "08:20" }])} calendar={everyDay} rules={DEFAULT_PAYROLL_RULES} token="t" canEdit onBack={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Edit Tara Teacher in times"));
    fireEvent.changeText(screen.getByLabelText("Out time"), "07:00");
    fireEvent.press(screen.getByText("Save times"));
    expect(await screen.findByText("Out time must be after In time.")).toBeTruthy();
    expect(mockAct).not.toHaveBeenCalled();
  });

  it("edits an In and Out for each of two shifts", async () => {
    mockAct.mockResolvedValue({ ok: true } as never);
    const part = (shiftId: string, name: string, startTime: string, endTime: string) => ({ shiftId, name, startTime, endTime, graceMinutes: 10 });
    const person = { kind: "teacher", id: "t1", name: "Tara Teacher", days: [], shifts: [{ from: "2020-01-01", ...part("m", "Morning", "07:30", "08:30"), more: [part("d", "Day", "10:00", "13:00")] }] };
    await render(<StaffTimesheet staff={[person] as never} calendar={everyDay} rules={DEFAULT_PAYROLL_RULES} token="t" canEdit onBack={jest.fn()} onSaved={jest.fn()} />);
    await fireEvent.press(screen.getByLabelText("Edit Tara Teacher in times"));
    await fireEvent.changeText(screen.getByLabelText("Morning in time"), "07:35");
    await fireEvent.changeText(screen.getByLabelText("Day in time"), "10.20");
    expect(screen.getByText("Late · 20 min")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save times"));
    await waitFor(() => expect(mockAct).toHaveBeenCalled());
    expect((mockAct.mock.calls[0][2] as { rows: { shifts: unknown[] }[] }).rows[0].shifts).toEqual([
      { shiftId: "m", status: "PRESENT", inAt: "07:35", outAt: "", seenInAt: "" },
      { shiftId: "d", status: "PRESENT", inAt: "10:20", outAt: "", seenInAt: "" },
    ]);
  });
});
