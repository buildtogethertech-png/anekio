import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ymd } from "../lib/calendar";
import { act } from "../lib/mutate";
import { shiftsOn, type PayrollRules, type ShiftSpan } from "../lib/payroll";
import type { RecordPayload } from "../lib/record";
import { DateField, TimePicker } from "./date-field";
import { prettyTime, prettyTimeRange } from "./exam-time-field";
import { Button, Field, Input, Modal } from "./ui";

type Person = NonNullable<RecordPayload["staff"]>[number];
type Shift = NonNullable<RecordPayload["staffShifts"]>[number];

const keyOf = (p: Person) => `${p.kind}:${p.id}`;
const mins = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const plus = (value: string, extra: number) => {
  const t = Math.min(23 * 60 + 59, mins(value) + extra);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
const dayText = (value: string) => {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

export type ShiftGroup<T> = { id: string; title: string; time: string; startTime: string; shiftId: string; members: T[] };

/** The day's staff under their shifts, earliest first; people on school time come last. Someone with two shifts is under both. */
export function groupByShift<T extends { shifts?: ShiftSpan[] }>(rows: T[], date: string, rules: PayrollRules): ShiftGroup<T>[] {
  const groups = new Map<string, ShiftGroup<T>>();
  for (const row of rows) {
    const parts = shiftsOn(row.shifts, date);
    for (const shift of parts.length ? parts : [null]) {
      const timing = shift ?? rules;
      const id = shift ? `${shift.shiftId || shift.name}:${shift.startTime}` : "";
      const group = groups.get(id) ?? {
        id,
        title: shift ? shift.name || "Shift" : "School time",
        time: prettyTimeRange(timing.startTime, timing.endTime) || prettyTime(timing.startTime),
        startTime: timing.startTime,
        shiftId: shift?.shiftId || "",
        members: [],
      };
      group.members.push(row);
      groups.set(id, group);
    }
  }
  return [...groups.values()].sort((a, b) => Number(!a.id) - Number(!b.id) || a.startTime.localeCompare(b.startTime) || a.title.localeCompare(b.title));
}

/** Their shift has not begun yet today, so an empty mark is "not here yet", not absent. */
export function shiftNotStarted(person: { shifts?: ShiftSpan[] }, date: string, now = new Date(), shiftId?: string) {
  const parts = shiftsOn(person.shifts, date);
  const shift = shiftId ? parts.find((p) => p.shiftId === shiftId) : parts[0];
  return Boolean(shift && date === ymd(now) && now.getHours() * 60 + now.getMinutes() < mins(shift.startTime));
}

/** A shift this long is usually AM picked for PM (2 AM to 4 PM). Returns the start they probably meant. */
export function likelyPm(startTime: string, endTime: string) {
  if (mins(endTime) - mins(startTime) <= 12 * 60 || mins(startTime) >= 12 * 60) return "";
  const pm = `${String(Number(startTime.slice(0, 2)) + 12).padStart(2, "0")}${startTime.slice(2)}`;
  return pm < endTime ? pm : "";
}

/** Settings → Staff shifts: make a shift, put staff in it. */
export function StaffShiftsSettings({
  token,
  shifts,
  staff,
  rules,
  canEdit,
  onSaved,
}: {
  token: string | null;
  shifts: Shift[];
  staff: Person[];
  rules: PayrollRules;
  canEdit: boolean;
  onSaved: (message: string) => Promise<void>;
}) {
  const today = ymd(new Date());
  const [form, setForm] = useState<{ id: string; name: string; startTime: string; endTime: string; grace: string } | null>(null);
  const [adding, setAdding] = useState<{ id: string; name: string; startTime: string; endTime: string } | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [from, setFrom] = useState(today);
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState<Shift | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [keep, setKeep] = useState(true);

  const inShift = (id: string) =>
    staff.filter((p) => {
      const parts = shiftsOn(p.shifts, today);
      return id ? parts.some((s) => s.shiftId === id) : !parts.length;
    });
  /** "Morning + Day" */
  const shiftNames = (p: Person, date: string) => shiftsOn(p.shifts, date).map((s) => s.name || "Shift").join(" + ");
  /** A move that has been planned but not started yet. */
  const planned = (p: Person) => (p.shifts ?? []).find((s) => s.from > today);

  const badTime = form ? form.endTime <= form.startTime : false;
  const grace = form && /^\d+$/.test(form.grace.trim()) && Number(form.grace) <= 120 ? Number(form.grace) : null;

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  function openPeople(shift: { id: string; name: string; startTime: string; endTime: string }) {
    setPicked({});
    setFrom(today);
    setQuery("");
    setError("");
    setKeep(true);
    setAdding(shift);
  }

  const save = () =>
    run(async () => {
      if (!form) return;
      const name = form.name.trim();
      if (!name) throw new Error("Give the shift a name, for example Morning.");
      if (badTime) throw new Error("The shift must end after it starts, on the same day.");
      if (grace == null) throw new Error("Grace must be 0 to 120 minutes.");
      const saved = await act<{ id: string }>(token, "saveStaffShift", {
        id: form.id || undefined,
        name,
        startTime: form.startTime,
        endTime: form.endTime,
        graceMinutes: grace,
      });
      const next = { id: saved.id, name, startTime: form.startTime, endTime: form.endTime };
      const isNew = !form.id;
      setForm(null);
      await onSaved(isNew ? `${name} shift added.` : `${name} shift saved.`);
      if (isNew) openPeople(next);
    });

  const move = (who: Person[], change: { shiftId: string; keep: boolean } | { shiftId: null; leave: string }, date: string, message: string) =>
    run(async () => {
      await act(token, "assignStaffShift", { ...change, from: date, people: who.map((p) => ({ kind: p.kind, id: p.id })) });
      setPicked({});
      await onSaved(message);
      if (change.shiftId) setAdding(null);
    });

  const chosen = staff.filter((p) => picked[keyOf(p)]);
  const members = adding ? inShift(adding.id) : [];
  // Someone picked is already in another shift: do both, or move here?
  const elsewhere = adding ? chosen.filter((p) => shiftsOn(p.shifts, from).some((s) => s.shiftId !== adding.id)) : [];
  const pm = form && !badTime ? likelyPm(form.startTime, form.endTime) : "";
  const needle = query.trim().toLowerCase();
  const others = adding
    ? staff.filter((p) => !members.includes(p) && (!needle || `${p.name} ${p.role} ${p.employeeId || ""}`.toLowerCase().includes(needle)))
    : [];
  const roleOf = (p: Person) => (p.kind === "teacher" ? "Teacher" : p.role);
  const errorLine = error ? (
    <Text accessibilityRole="alert" className="text-[13px] font-medium text-red-700">
      {error}
    </Text>
  ) : null;

  const namesOf = (list: Person[]) => {
    const first = list.slice(0, 3).map((p) => p.name).join(", ");
    return list.length > 3 ? `${first} +${list.length - 3} more` : first;
  };
  const row = (key: string, title: string, sub: string, list: Person[], shift?: Shift) => {
    const open = shift && canEdit ? () => openPeople(shift) : undefined;
    return (
      <View key={key} className={`flex-row flex-wrap items-center gap-x-3 gap-y-2.5 border-t border-ink-100 px-4 py-3.5 ${shift ? "" : "bg-ink-50"}`}>
        <Pressable
          accessibilityRole={open ? "button" : undefined}
          accessibilityLabel={open ? `Open ${title} shift` : undefined}
          disabled={!open}
          onPress={open}
          className={`min-w-0 flex-1 flex-row items-center gap-3 rounded-lg ${open ? "hover:opacity-70 active:opacity-70" : ""}`}
          style={{ minWidth: 200 }}
        >
          <View className={`h-10 w-10 items-center justify-center rounded-xl ${shift ? "bg-[#EEF3FF]" : "bg-ink-100"}`}>
            <Ionicons name={shift ? "time-outline" : "school-outline"} size={19} color={shift ? "#1F45C7" : "#64748b"} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-[15px] font-semibold text-ink-900" numberOfLines={1}>
              {title}
              <Text className="text-[13px] font-normal text-ink-500">{` · ${people(list.length)}`}</Text>
            </Text>
            <Text className="mt-0.5 text-[13px] text-ink-600">{sub}</Text>
            {list.length ? (
              <Text className="mt-0.5 text-[12px] text-ink-500" numberOfLines={1}>{namesOf(list)}</Text>
            ) : null}
          </View>
        </Pressable>
        {shift && open ? (
          <View className="flex-row items-center gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${list.length ? "Staff in" : "Add staff to"} ${title}`}
              onPress={open}
              className="h-10 flex-row items-center gap-1.5 rounded-lg border border-[#C7D6FF] bg-[#EEF3FF] px-3 hover:bg-[#DFE8FF] active:bg-[#DFE8FF]"
            >
              <Ionicons name={list.length ? "people-outline" : "person-add-outline"} size={16} color="#1F45C7" />
              <Text className="text-[13px] font-semibold text-[#1F45C7]">{list.length ? "Manage staff" : "Add staff"}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Edit ${title} shift`}
              onPress={() => {
                setError("");
                setForm({ id: shift.id, name: shift.name, startTime: shift.startTime, endTime: shift.endTime, grace: String(shift.graceMinutes) });
              }}
              className="h-10 flex-row items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 hover:bg-ink-50 active:bg-ink-50"
            >
              <Ionicons name="pencil-outline" size={15} color="#334155" />
              <Text className="text-[13px] font-semibold text-ink-800">Edit</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View>
      <View className="mb-3 flex-row flex-wrap items-center justify-between gap-3">
        <Text className="min-w-0 flex-1 text-[13px] leading-[18px] text-ink-600" style={{ minWidth: 220 }}>
          Late is counted from each person's own shift. Staff without a shift follow the school's time.
        </Text>
        {canEdit ? (
          <Button
            onPress={() => {
              setError("");
              setForm({ id: "", name: "", startTime: "07:00", endTime: "13:00", grace: "10" });
            }}
          >
            + New shift
          </Button>
        ) : null}
      </View>
      <View className="overflow-hidden rounded-xl border border-ink-200 bg-white" style={{ marginTop: 2 }}>
        <View style={{ marginTop: -1 }}>
          {shifts.map((s) =>
            row(s.id, s.name, `${prettyTimeRange(s.startTime, s.endTime)} · ${s.graceMinutes} min grace`, inShift(s.id), s)
          )}
          {row("none", "No shift", `School time, ${prettyTimeRange(rules.startTime, rules.endTime) || prettyTime(rules.startTime)}`, inShift(""))}
        </View>
      </View>

      <Modal
        open={Boolean(form)}
        title={form?.id ? "Edit shift" : "New shift"}
        onClose={() => setForm(null)}
        footer={
          <View className="flex-row flex-wrap items-center gap-2">
            {form?.id ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setRemoving(shifts.find((s) => s.id === form.id) ?? null);
                  setForm(null);
                }}
                className="mr-auto h-10 justify-center px-1"
              >
                <Text className="text-[14px] font-semibold text-red-700">Remove shift</Text>
              </Pressable>
            ) : (
              <View className="mr-auto" />
            )}
            <Button variant="ghost" onPress={() => setForm(null)}>
              Cancel
            </Button>
            <Button onPress={() => void save()} disabled={busy}>
              {busy ? "Saving…" : form?.id ? "Save" : "Save and add staff"}
            </Button>
          </View>
        }
      >
        {form ? (
          <View className="gap-4">
            <Field label="Shift name">
              <Input value={form.name} onChangeText={(name) => setForm({ ...form, name })} placeholder="Morning" maxLength={40} accessibilityLabel="Shift name" />
            </Field>
            <View className="flex-row flex-wrap justify-around gap-4">
              <View className="gap-1.5">
                <Text className="text-center text-xs font-medium text-ink-700">Starts</Text>
                <TimePicker value={form.startTime} onChange={(startTime) => setForm({ ...form, startTime })} />
              </View>
              <View className="gap-1.5">
                <Text className="text-center text-xs font-medium text-ink-700">Ends</Text>
                <TimePicker value={form.endTime} onChange={(endTime) => setForm({ ...form, endTime })} />
              </View>
            </View>
            <Field label="Grace minutes">
              <Input keyboardType="number-pad" value={form.grace} onChangeText={(value) => setForm({ ...form, grace: value })} className="w-28" accessibilityLabel="Grace minutes" />
            </Field>
            {badTime ? (
              <Text className="text-[13px] font-medium text-red-700">The shift must end after it starts, on the same day.</Text>
            ) : grace != null ? (
              <Text className="text-[13px] font-medium text-ink-800">{`Late after ${prettyTime(plus(form.startTime, grace))}`}</Text>
            ) : null}
            {pm ? (
              <View className="flex-row flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2.5">
                <Text className="min-w-0 flex-1 text-[13px] text-amber-900" style={{ minWidth: 180 }}>
                  {`This shift is ${Math.floor((mins(form.endTime) - mins(form.startTime)) / 60)} hours long. Did you mean ${prettyTime(pm)}?`}
                </Text>
                <Pressable accessibilityRole="button" onPress={() => setForm({ ...form, startTime: pm })} className="h-9 justify-center rounded-lg border border-amber-300 bg-white px-3">
                  <Text className="text-[13px] font-semibold text-amber-900">{`Use ${prettyTime(pm)}`}</Text>
                </Pressable>
              </View>
            ) : null}
            {form.id ? <Text className="text-[12px] text-ink-500">New times count from today. Past attendance does not change.</Text> : null}
            {errorLine}
          </View>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(adding)}
        title={adding ? `${adding.name} · ${prettyTimeRange(adding.startTime, adding.endTime)}` : ""}
        onClose={() => setAdding(null)}
        footer={
          <View className="gap-3">
            <View className="flex-row items-center justify-between gap-3">
              <Text className="text-[13px] font-medium text-ink-700">Applies from</Text>
              <View className="w-60">
                <DateField value={from} min={today} onChange={setFrom} />
              </View>
            </View>
            {elsewhere.length ? (
              <View className="gap-1.5" accessibilityRole="radiogroup">
                <Text className="text-[13px] text-ink-700" numberOfLines={2}>
                  {elsewhere.length === 1 ? `${elsewhere[0].name} is already in ${shiftNames(elsewhere[0], from)}.` : `${elsewhere.length} of them are already in another shift.`}
                </Text>
                <View className="flex-row gap-2">
                  {([[true, "Do both shifts"], [false, "Move here"]] as const).map(([value, label]) => (
                    <Pressable
                      key={label}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: keep === value }}
                      onPress={() => {
                        setError("");
                        setKeep(value);
                      }}
                      className={`h-10 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg border ${keep === value ? "border-[#1F45C7] bg-[#EEF3FF]" : "border-ink-200 bg-white"}`}
                    >
                      <Ionicons name={keep === value ? "radio-button-on" : "radio-button-off"} size={16} color={keep === value ? "#1F45C7" : "#94a3b8"} />
                      <Text className={`text-[13px] font-semibold ${keep === value ? "text-[#1F45C7]" : "text-ink-700"}`}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            {errorLine}
            <Button
              disabled={busy || !chosen.length}
              onPress={() =>
                adding &&
                void move(chosen, { shiftId: adding.id, keep }, from, `${people(chosen.length)} added to ${adding.name}${from > today ? ` from ${dayText(from)}` : ""}.`)
              }
            >
              {busy ? "Saving…" : chosen.length ? `Add ${people(chosen.length)}` : "Choose staff"}
            </Button>
          </View>
        }
      >
        {adding ? (
          <View className="gap-4">
            {members.length ? (
              <View>
                <Text className="mb-1 text-xs font-semibold text-ink-500">{`In this shift (${members.length})`}</Text>
                {members.map((p) => (
                  <View key={keyOf(p)} className="flex-row items-center gap-3 border-t border-ink-100 py-2.5">
                    <View className="min-w-0 flex-1">
                      <Text className="text-[14px] font-medium text-ink-900" numberOfLines={1}>{p.name}</Text>
                      <Text className="text-[12px] text-ink-500">
                        {shiftsOn(p.shifts, today).length > 1 ? `${roleOf(p)} · ${shiftNames(p, today)}` : roleOf(p)}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Take ${p.name} out of ${adding.name}`}
                      disabled={busy}
                      hitSlop={6}
                      onPress={() => {
                        const rest = shiftsOn(p.shifts, today).filter((s) => s.shiftId !== adding.id);
                        void move([p], { shiftId: null, leave: adding.id }, today, rest.length ? `${p.name} is now only in ${rest.map((s) => s.name).join(" + ")}.` : `${p.name} is back on school time.`);
                      }}
                    >
                      <Text className="text-[13px] font-semibold text-red-700">Take out</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            <View>
              <Text className="mb-1.5 text-xs font-semibold text-ink-500">Add staff</Text>
              <Input value={query} onChangeText={setQuery} placeholder="Search name or role" autoCorrect={false} accessibilityLabel="Search staff" />
              <View className="mt-2">
                {others.map((p) => {
                  const key = keyOf(p);
                  const on = Boolean(picked[key]);
                  const next = planned(p);
                  const now = shiftNames(p, today);
                  return (
                    <Pressable
                      key={key}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={p.name}
                      onPress={() => setPicked((cur) => ({ ...cur, [key]: !on }))}
                      className="flex-row items-center gap-3 border-t border-ink-100 py-2.5"
                    >
                      <View className="min-w-0 flex-1">
                        <Text className="text-[14px] font-medium text-ink-900" numberOfLines={1}>{p.name}</Text>
                        <Text className="text-[12px] text-ink-500">
                          {`${roleOf(p)} · ${now ? `Now in ${now}` : "No shift"}${next ? ` · ${shiftNames(p, next.from) || "School time"} from ${dayText(next.from)}` : ""}`}
                        </Text>
                      </View>
                      <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? "#1F45C7" : "#94a3b8"} />
                    </Pressable>
                  );
                })}
                {!others.length ? <Text className="py-4 text-center text-[13px] text-ink-500">{needle ? "Nobody matches." : "Everyone is in this shift."}</Text> : null}
              </View>
            </View>
          </View>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(removing)}
        title={removing ? `Remove ${removing.name} shift?` : ""}
        onClose={() => setRemoving(null)}
        footer={
          <View className="flex-row justify-end gap-2">
            <Button variant="ghost" onPress={() => setRemoving(null)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  if (!removing) return;
                  await act(token, "removeStaffShift", { id: removing.id });
                  setRemoving(null);
                  await onSaved(`${removing.name} shift removed.`);
                })
              }
            >
              {busy ? "Removing…" : "Remove shift"}
            </Button>
          </View>
        }
      >
        <View className="gap-2">
          <Text className="text-sm text-ink-700">
            {removing && inShift(removing.id).length
              ? `${people(inShift(removing.id).length)} will go back to school time from today. Past attendance does not change.`
              : "Nobody is in this shift now. Past attendance does not change."}
          </Text>
          {errorLine}
        </View>
      </Modal>
    </View>
  );
}
