import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Platform } from "react-native";
import { MarkHereButton, MarkHereSheet, nextShiftDue, StaffAttendanceSettings } from "../attendance-geo";
import { QrDockButton } from "../staff-attendance-qr";
import { act as mutate } from "../../lib/mutate";
import { phoneLocationProblem, readFix, turnOnPhoneLocation } from "../../lib/attendance-geo";
import { useOptionalRecord } from "../../lib/record";
import { useFocusDay } from "../../lib/class-focus";
import { scanForBeacon } from "../../lib/beacon-scan";

jest.mock("../../lib/mutate", () => ({ act: jest.fn() }));
jest.mock("../../lib/attendance-geo", () => {
  const readFix = jest.fn();
  return {
    ...jest.requireActual("../../lib/attendance-geo"),
    readFix,
    phoneLocation: jest.fn(() => Promise.resolve({ on: true, gps: true, net: true, precise: true, allowed: true })),
    phoneLocationProblem: jest.fn(() => Promise.resolve(null)),
    turnOnPhoneLocation: jest.fn(() => Promise.resolve(null)),
    createFixWatcher: () => ({ start: () => Promise.resolve(), best: () => null, since: () => 0, subscribe: () => () => undefined, stop: () => undefined }),
    waitForFix: (_w: unknown, onProgress?: (f: unknown) => void) =>
      readFix().then((f: unknown) => {
        onProgress?.(f);
        return f;
      }),
  };
});
jest.mock("expo-location", () => ({}));
jest.mock("../../lib/beacon-scan", () => ({ ...jest.requireActual("../../lib/beacon-scan"), scanForBeacon: jest.fn() }));
jest.mock("../../lib/class-focus", () => ({
  ...jest.requireActual("../../lib/class-focus"),
  useFocusDay: jest.fn(() => null),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));
jest.mock("../../lib/record", () => ({ useRecord: jest.fn(), useOptionalRecord: jest.fn() }));
jest.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}));
jest.mock("@expo/vector-icons/Ionicons", () => {
  return function MockIonicon() {
    return null;
  };
});

const mockAct = mutate as jest.MockedFunction<typeof mutate>;
const mockReadFix = readFix as jest.MockedFunction<typeof readFix>;
const mockUseOptionalRecord = useOptionalRecord as jest.MockedFunction<typeof useOptionalRecord>;
const mockUseFocusDay = useFocusDay as jest.MockedFunction<typeof useFocusDay>;
const mockScan = scanForBeacon as jest.MockedFunction<typeof scanForBeacon>;
const BEACON_SCHOOL = {
  qr: false,
  location: false,
  beacon: true,
  lat: 28.6139,
  lng: 77.209,
  radiusM: 150,
  beaconUuid: "8ec76ea3-6668-48da-9866-75be8bc86f4d",
  beaconName: "Anekio-Gate-1",
  beaconRssi: -80,
  gpsBackup: true,
};
function withSetup(setup: object) {
  mockUseOptionalRecord.mockReturnValue({ data: { staffAttendanceSelf: { attendanceSetup: setup } } } as never);
}
const SCHOOL = { qr: false, location: true, lat: 28.6139, lng: 77.209, radiusM: 150 };
const originalOs = Platform.OS;

function setOs(os: typeof Platform.OS) {
  Object.defineProperty(Platform, "OS", { configurable: true, writable: true, value: os });
}

beforeEach(() => {
  jest.clearAllMocks();
  setOs("android");
});
afterAll(() => setOs(originalOs));

describe("Check in from the tile", () => {
  it("not checked in: the tile opens the sheet, and Check in there checks in", async () => {
    mockReadFix.mockResolvedValue({ lat: 28.6143, lng: 77.209, accuracy: 12, mocked: false });
    mockAct.mockResolvedValue({ ok: true, inAt: "08:52", outAt: "", checkedOut: false } as never);
    const onDone = jest.fn();
    render(<MarkHereButton tile token="t" today={{ marked: false }} onDone={onDone} />);
    expect(screen.getByText("Check in")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("My check in. Not checked in yet"));
    expect(await screen.findByTestId("mark-here-sheet")).toBeTruthy();
    expect(mockAct).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText("Check in here"));
    expect(await screen.findByText("Checked in at 8:52 AM")).toBeTruthy();
    expect(mockAct).toHaveBeenCalledWith("t", "markStaffAttendanceHere", expect.objectContaining({ lat: 28.6143, lng: 77.209, accuracy: 12, mocked: false }));
    expect(onDone).toHaveBeenCalled();
  });

  it("a refusal shows the server's reason in the sheet", async () => {
    mockReadFix.mockResolvedValue({ lat: 28.62, lng: 77.209, accuracy: 12, mocked: false });
    mockAct.mockRejectedValue(new Error("You are 5 km from school. Mark when you are inside (within 150 m)."));
    render(<MarkHereButton tile token="t" today={{ marked: false }} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("My check in. Not checked in yet"));
    fireEvent.press(await screen.findByLabelText("Check in here"));
    expect(await screen.findByText(/5 km from school/)).toBeTruthy();
  });

  it("once in, a tap opens the sheet; the header button works the same", async () => {
    const { rerender } = render(<MarkHereButton tile token="t" today={{ marked: true, inAt: "08:52" }} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("My check in. In at 8:52 AM"));
    expect(await screen.findByTestId("mark-here-sheet")).toBeTruthy();
    rerender(<MarkHereButton icon token="t" today={{ marked: true, inAt: "08:52" }} onDone={jest.fn()} />);
    expect(screen.getByLabelText("My check in. In at 8:52 AM")).toBeTruthy();
  });
});

describe("MarkHereSheet", () => {
  // A fixed school morning, so "a class later today" never runs past midnight.
  beforeAll(() => {
    jest.useFakeTimers({ advanceTimers: true, now: new Date(2026, 10, 4, 10, 0, 0) });
  });
  afterAll(() => {
    jest.useRealTimers();
  });
  // A teacher with one more class later today; the school day ends at 23:59.
  function teacherDay() {
    const later = new Date(Date.now() + 60 * 60_000);
    const hh = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const end = new Date(later.getTime() + 40 * 60_000);
    const js = later.getDay();
    mockUseOptionalRecord.mockReturnValue({
      data: {
        kind: "TEACHER",
        schoolDay: { enabled: true, endsAt: "23:59" },
        staffAttendanceSelf: { name: "Kavita Joshi" },
        timetable: {
          periods: [{ id: "p5", name: "P5", start: hh(later), end: hh(end) }],
          slots: [{ weekday: js === 0 ? 7 : js, periodId: "p5", period: "P5", classLabel: "2-A", subject: "Maths" }],
        },
      },
    } as unknown as ReturnType<typeof useOptionalRecord>);
  }

  function phoneDay(status: "focus" | "break", extra: Record<string, unknown> = {}) {
    const focus = {
      enabled: true,
      day: { status, since: Date.now() - 65_000, breakReason: status === "break" ? "Lunch" : undefined },
      now: Date.now(),
      inClass: null,
      breakInClass: false,
      reasons: ["Free period", "Lunch", "Other"],
      guardAllowed: true,
      allowGuard: jest.fn(),
      takeBreak: jest.fn(),
      resume: jest.fn(),
      goHome: jest.fn(),
      ...extra,
    };
    mockUseFocusDay.mockReturnValue(focus as never);
    return focus;
  }

  afterEach(() => {
    mockUseFocusDay.mockReturnValue(null);
    mockUseOptionalRecord.mockReset();
  });

  it("shows In / Out / Hours and checks out (after school hours: no questions)", async () => {
    mockReadFix.mockResolvedValue({ lat: 28.6143, lng: 77.209, accuracy: 12, mocked: false });
    mockAct.mockResolvedValue({ ok: true, inAt: "08:52", outAt: "15:10", checkedOut: true } as never);
    render(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52" }} onClose={jest.fn()} onDone={jest.fn()} />);
    expect(screen.getByText("You're checked in")).toBeTruthy();
    expect(screen.getByText("Hours")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Check out here"));
    expect(await screen.findByText("Checked out at 3:10 PM")).toBeTruthy();
  });

  it("a day with an out time reads Done for today, and can check out again", () => {
    render(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52", outAt: "15:10" }} onClose={jest.fn()} onDone={jest.fn()} />);
    expect(screen.getByText("Done for today")).toBeTruthy();
    expect(screen.getByText("In 8:52 AM · Out 3:10 PM")).toBeTruthy();
    expect(screen.getByText("Check out again")).toBeTruthy();
  });

  it("shows the server's reason when it refuses", async () => {
    mockReadFix.mockResolvedValue({ lat: 28.62, lng: 77.209, accuracy: 12, mocked: false });
    mockAct.mockRejectedValue(new Error("Weak GPS signal. Step near a window or outside and try again."));
    render(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52" }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Check out here"));
    expect(await screen.findByText(/Weak GPS signal/)).toBeTruthy();
  });

  it("Check out before the day ends asks why, shows classes left, then goes home", async () => {
    teacherDay();
    const focus = phoneDay("focus");
    mockReadFix.mockResolvedValue({ lat: 28.6143, lng: 77.209, accuracy: 12, mocked: false });
    mockAct.mockResolvedValue({ ok: true, inAt: "08:52", outAt: "11:20", checkedOut: true } as never);
    render(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52" }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Check out here"));
    expect(screen.getByText("Going home early?")).toBeTruthy();
    expect(screen.getByText("2-A Maths")).toBeTruthy();
    expect(screen.getByLabelText("Check out and go home").props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByLabelText("Not well"));
    fireEvent.press(screen.getByLabelText("Check out and go home"));
    expect(await screen.findByText("Checked out at 11:20 AM")).toBeTruthy();
    expect(mockAct).toHaveBeenCalledWith("t", "markStaffAttendanceHere", expect.objectContaining({ earlyReason: "Not well" }));
    expect(focus.goHome).toHaveBeenCalledWith("Not well");
  });

  it("one tile says Break / Out, and the sheet has Break and Check out side by side", async () => {
    teacherDay();
    phoneDay("focus");
    render(<MarkHereButton tile token="t" today={{ marked: true, inAt: "08:52" }} onDone={jest.fn()} />);
    expect(screen.getByText("Break / Out")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("My check in. In at 8:52 AM"));
    expect(await screen.findByLabelText("Take a break")).toBeTruthy();
    expect(screen.getByLabelText("Check out here")).toBeTruthy();
  });

  it("Take a break needs a reason; on break, Resume is right there", () => {
    teacherDay();
    const focus = phoneDay("focus");
    const { rerender } = render(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52" }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Take a break"));
    fireEvent.press(screen.getByLabelText("Lunch"));
    fireEvent.press(screen.getByLabelText("Start break"));
    expect(focus.takeBreak).toHaveBeenCalledWith("Lunch");

    const onBreak = phoneDay("break");
    rerender(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52" }} onClose={jest.fn()} onDone={jest.fn()} />);
    expect(screen.getByText("On break · Lunch")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Resume"));
    expect(onBreak.resume).toHaveBeenCalled();
  });

  it("asks for the overlay permission only after a plain consent screen", () => {
    teacherDay();
    const focus = phoneDay("focus", { guardAllowed: false });
    render(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52" }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Allow the school day"));
    expect(screen.getByTestId("guard-consent")).toBeTruthy();
    expect(screen.getByText(/Your school's admin can see this/)).toBeTruthy();
    expect(screen.getByText(/does not read your messages/)).toBeTruthy();
    expect(focus.allowGuard).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText("I agree, continue"));
    expect(focus.allowGuard).toHaveBeenCalled();
  });

  it("Teacher phones on: Check in asks for the overlay first and checks in once it is allowed", async () => {
    teacherDay();
    mockReadFix.mockResolvedValue({ lat: 28.6143, lng: 77.209, accuracy: 12, mocked: false });
    mockAct.mockResolvedValue({ ok: true, inAt: "08:52", outAt: "", checkedOut: false } as never);
    const focus = phoneDay("focus", { guardAllowed: false, day: null });
    const props = { open: true, token: "t", today: { marked: false }, onClose: jest.fn(), onDone: jest.fn() };
    const { rerender } = render(<MarkHereSheet {...props} />);
    expect(screen.getByText(/Allow “Display over other apps” to check in/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Check in here"));
    expect(screen.getByTestId("guard-consent")).toBeTruthy();
    expect(mockAct).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText("I agree, continue"));
    expect(focus.allowGuard).toHaveBeenCalled();
    expect(mockAct).not.toHaveBeenCalled();
    phoneDay("focus", { guardAllowed: true, day: null });
    rerender(<MarkHereSheet {...props} />);
    expect(await screen.findByText("Checked in at 8:52 AM")).toBeTruthy();
    expect(mockAct).toHaveBeenCalledWith("t", "markStaffAttendanceHere", expect.objectContaining({ lat: 28.6143 }));
  });

  it("Teacher phones on: Not now on the consent screen does not check in", () => {
    teacherDay();
    phoneDay("focus", { guardAllowed: false, day: null });
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Check in here"));
    fireEvent.press(screen.getAllByLabelText("Not now")[0]);
    expect(mockAct).not.toHaveBeenCalled();
  });

  it("no break while a class is on (unless the school allows it)", () => {
    teacherDay();
    phoneDay("focus", { inClass: { classLabel: "2-A", subject: "Maths" } });
    render(<MarkHereSheet open token="t" today={{ marked: true, inAt: "08:52" }} onClose={jest.fn()} onDone={jest.fn()} />);
    expect(screen.getByLabelText("Take a break").props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText("2-A Maths is on now · break after it")).toBeTruthy();
  });
});

describe("Header dock", () => {
  function withSetup(setup: { qr: boolean; location: boolean }) {
    mockUseOptionalRecord.mockReturnValue({
      data: { staffAttendanceSelf: { today: { date: "2026-11-06", marked: false }, attendanceSetup: { ...SCHOOL, ...setup } }, staffAttendanceSetup: { ...SCHOOL, ...setup } },
      reloadSilently: jest.fn().mockResolvedValue(undefined),
      reloadInBackground: jest.fn().mockResolvedValue(undefined),
    } as unknown as ReturnType<typeof useOptionalRecord>);
  }

  it("keeps only the office scan desk, and only for QR schools", () => {
    withSetup({ qr: true, location: false });
    const { unmount } = render(<QrDockButton token="t" hasSelfQr={false} canScan />);
    expect(screen.getByLabelText("Scan staff attendance")).toBeTruthy();
    unmount();
    withSetup({ qr: false, location: true });
    render(<QrDockButton token="t" hasSelfQr={false} canScan />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("StaffAttendanceSettings", () => {
  const QR_ONLY = { qr: true, location: false, lat: 0, lng: 0, radiusM: 150 };

  it("lists every way, with RFID and fingerprint not ready yet", () => {
    render(<StaffAttendanceSettings token="t" setup={QR_ONLY} canEdit onSaved={jest.fn()} />);
    expect(screen.getByText("QR code")).toBeTruthy();
    expect(screen.getByText("Location")).toBeTruthy();
    expect(screen.getByText("RFID card")).toBeTruthy();
    expect(screen.getByText("Fingerprint")).toBeTruthy();
    expect(screen.getAllByText("Coming soon")).toHaveLength(2);
    expect(screen.queryByText("School point")).toBeNull();
  });

  it("picks one way: choosing location asks for the school point and turns QR off", async () => {
    mockReadFix.mockResolvedValue({ lat: 28.6139, lng: 77.209, accuracy: 9, mocked: false });
    mockAct.mockResolvedValue({ ok: true } as never);
    const onSaved = jest.fn();
    render(<StaffAttendanceSettings token="t" setup={QR_ONLY} canEdit onSaved={onSaved} />);
    expect(screen.getByRole("radio", { name: "QR code" }).props.accessibilityState.checked).toBe(true);
    fireEvent.press(screen.getByRole("radio", { name: "Location" }));
    expect(screen.getByRole("radio", { name: "QR code" }).props.accessibilityState.checked).toBe(false);
    expect(screen.getByText(/Not set/)).toBeTruthy();
    expect(screen.getByText("Set the school point to save")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Use my current location"));
    expect(await screen.findByText("School point taken (±9 m)")).toBeTruthy();
    fireEvent.press(screen.getByText("200 m"));
    fireEvent.press(screen.getByLabelText("Save staff attendance"));
    await waitFor(() =>
      expect(mockAct).toHaveBeenCalledWith(
        "t",
        "saveStaffAttendanceSetup",
        expect.objectContaining({ qr: false, location: true, beacon: false, lat: 28.6139, lng: 77.209, radiusM: 200 })
      )
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it("Test here tells how far the phone is and whether marking works", async () => {
    mockReadFix.mockResolvedValue({ lat: 28.6184, lng: 77.209, accuracy: 10, mocked: false });
    render(<StaffAttendanceSettings token="t" setup={SCHOOL} canEdit onSaved={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Test here"));
    expect(await screen.findByText(/^5\d\d m from the school point$/)).toBeTruthy();
    expect(screen.getByText(/marking would be refused here/)).toBeTruthy();
  });
});

describe("phone location warning", () => {
  const problem = phoneLocationProblem as jest.MockedFunction<typeof phoneLocationProblem>;
  const turnOn = turnOnPhoneLocation as jest.MockedFunction<typeof turnOnPhoneLocation>;

  it("shows before Check in when location accuracy is off, and Turn on clears it", async () => {
    problem.mockResolvedValue("services_off");
    turnOn.mockResolvedValue(null);
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    expect(await screen.findByTestId("phone-location-warning")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Turn on location"));
    await waitFor(() => expect(turnOn).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("phone-location-warning")).toBeNull());
  });

  it("GPS off (Battery saver): says so and offers Battery saver settings", async () => {
    problem.mockResolvedValue("gps_off");
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    expect(await screen.findByText(/GPS is off on this phone/)).toBeTruthy();
    expect(screen.getByLabelText("Battery saver settings")).toBeTruthy();
  });

  it("no warning when the phone is fine", async () => {
    problem.mockResolvedValue(null);
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    await waitFor(() => expect(problem).toHaveBeenCalled());
    expect(screen.queryByTestId("phone-location-warning")).toBeNull();
  });
});

describe("Bluetooth beacon", () => {
  afterEach(() => mockUseOptionalRecord.mockReset());

  it("checks in by the beacon when it is heard, without GPS", async () => {
    withSetup(BEACON_SCHOOL);
    mockScan.mockResolvedValue({ hit: { uuid: BEACON_SCHOOL.beaconUuid, rssi: -64 }, problem: null, rssi: -64 });
    mockAct.mockResolvedValue({ ok: true, inAt: "08:40", outAt: "", checkedOut: false } as never);
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Check in here"));
    expect(await screen.findByText("Checked in at 8:40 AM")).toBeTruthy();
    expect(mockScan).toHaveBeenCalledWith(expect.objectContaining({ uuid: BEACON_SCHOOL.beaconUuid, name: "Anekio-Gate-1", minRssi: -80 }));
    expect(mockAct).toHaveBeenCalledWith("t", "markStaffAttendanceHere", { beacon: { uuid: BEACON_SCHOOL.beaconUuid, rssi: -64 } });
    expect(mockReadFix).not.toHaveBeenCalled();
  });

  it("beacon not heard: falls back to GPS when the backup is on", async () => {
    withSetup(BEACON_SCHOOL);
    mockScan.mockResolvedValue({ hit: null, problem: "not_found" });
    mockReadFix.mockResolvedValue({ lat: 28.6143, lng: 77.209, accuracy: 12, mocked: false });
    mockAct.mockResolvedValue({ ok: true, inAt: "08:41", outAt: "", checkedOut: false } as never);
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Check in here"));
    expect(await screen.findByText("Checked in at 8:41 AM")).toBeTruthy();
    expect(mockAct).toHaveBeenCalledWith("t", "reportGeoFail", expect.objectContaining({ reason: "beacon_not_found" }));
    // The GPS mark also carries the phone's location state (device), for the logs.
    expect(mockAct).toHaveBeenCalledWith("t", "markStaffAttendanceHere", expect.objectContaining({ lat: 28.6143, lng: 77.209, accuracy: 12, mocked: false }));
  });

  it("beacon only: says what to do and offers Bluetooth settings", async () => {
    withSetup({ ...BEACON_SCHOOL, gpsBackup: false });
    mockScan.mockResolvedValue({ hit: null, problem: "bluetooth_off" });
    mockAct.mockResolvedValue({ ok: true } as never);
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Check in here"));
    expect(await screen.findByText("Turn on Bluetooth, then try again.")).toBeTruthy();
    expect(screen.getByLabelText("Open settings")).toBeTruthy();
    expect(mockAct).not.toHaveBeenCalledWith("t", "markStaffAttendanceHere", expect.anything());
  });

  it("settings: pick Bluetooth beacon, turn off the GPS backup, save", async () => {
    mockAct.mockResolvedValue({ ok: true } as never);
    render(<StaffAttendanceSettings token="t" setup={{ qr: true, location: false, lat: 0, lng: 0, radiusM: 150 }} canEdit onSaved={jest.fn()} />);
    fireEvent.press(screen.getByRole("radio", { name: "Bluetooth beacon" }));
    expect(screen.getByLabelText("Beacon ID").props.value).toBe("8ec76ea3-6668-48da-9866-75be8bc86f4d");
    expect(screen.getByText("Set the school point to save")).toBeTruthy();
    // Switches: rotating code, then GPS backup.
    fireEvent.press(screen.getAllByRole("switch")[1]);
    fireEvent.press(screen.getByText("5 m"));
    fireEvent.press(screen.getByLabelText("Save staff attendance"));
    await waitFor(() =>
      expect(mockAct).toHaveBeenCalledWith(
        "t",
        "saveStaffAttendanceSetup",
        expect.objectContaining({ qr: false, location: false, beacon: true, gpsBackup: false, beaconRssi: -65, beaconName: "Anekio-Gate-1" })
      )
    );
  });

  it("settings: Test beacon here says if check in works from this spot", async () => {
    mockScan.mockResolvedValue({ hit: null, problem: "weak", rssi: -86 });
    render(<StaffAttendanceSettings token="t" setup={BEACON_SCHOOL} canEdit onSaved={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Test beacon here"));
    expect(await screen.findByText("Beacon too weak here (-86 dBm)")).toBeTruthy();
  });

  it("settings: rotating code on shows the beacon key line for the sketch", async () => {
    mockAct.mockResolvedValue({ ok: true, key: "00112233445566778899aabbccddeeff" } as never);
    render(<StaffAttendanceSettings token="t" setup={BEACON_SCHOOL} canEdit onSaved={jest.fn()} />);
    fireEvent.press(screen.getAllByRole("switch")[0]);
    fireEvent.press(screen.getByLabelText("Show beacon key"));
    expect(await screen.findByText('const char* BEACON_KEY = "00112233445566778899aabbccddeeff";')).toBeTruthy();
    expect(mockAct).toHaveBeenCalledWith("t", "beaconKey", {});
  });

  it("check in with the rotating code sends the newest code", async () => {
    withSetup({ ...BEACON_SCHOOL, beaconSecure: true });
    mockScan.mockResolvedValue({ hit: { boot: "a7f2c001", ctr: 12, code: "1a2b3c4d", rssi: -61 }, problem: null, rssi: -61 });
    mockAct.mockResolvedValue({ ok: true, inAt: "08:45", outAt: "", checkedOut: false } as never);
    render(<MarkHereSheet open token="t" today={{ marked: false }} onClose={jest.fn()} onDone={jest.fn()} />);
    fireEvent.press(screen.getByLabelText("Check in here"));
    expect(await screen.findByText("Checked in at 8:45 AM")).toBeTruthy();
    expect(mockScan).toHaveBeenCalledWith(expect.objectContaining({ secure: true }));
    expect(mockAct).toHaveBeenCalledWith("t", "markStaffAttendanceHere", { beacon: { boot: "a7f2c001", ctr: 12, code: "1a2b3c4d", rssi: -61 } });
  });
});

describe("next shift on the phone", () => {
  const part = (shiftId: string, startTime: string, endTime: string) => ({ shiftId, name: shiftId, startTime, endTime, graceMinutes: 10, status: "" as const, inAt: "", outAt: "" });
  const day = (outAt: string, second = part("Day", "10:00", "13:00")) => ({
    marked: true,
    inAt: "07:30",
    outAt,
    shiftMarks: [{ ...part("Morning", "07:30", "08:30"), status: "PRESENT" as const, inAt: "07:30", outAt }, second],
  });
  const at = (h: number, m: number) => new Date(2026, 10, 4, h, m);

  it("offers Check in again, also when they forgot to check out", () => {
    for (const outAt of ["08:31", ""]) {
      expect([at(8, 40), at(9, 50), at(10, 20)].map((t) => nextShiftDue(day(outAt), t))).toEqual([false, true, true]);
    }
  });

  it("stays on Check out when one shift runs straight into the next", () => {
    expect(nextShiftDue(day("", part("Day", "08:30", "13:00")), at(9, 0))).toBe(false);
  });

  it("shows Check in on the button", async () => {
    jest.useFakeTimers({ now: at(9, 50), doNotFake: ["setTimeout", "setInterval", "setImmediate", "nextTick", "queueMicrotask"] });
    withSetup(SCHOOL);
    await render(<MarkHereButton token="t" tile today={day("")} onDone={jest.fn()} />);
    expect(screen.getByLabelText("My check in. Not checked in yet")).toBeTruthy();
    jest.useRealTimers();
  });
});
