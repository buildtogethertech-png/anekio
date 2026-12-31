import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { openInAppDoc } from "../lib/in-app-doc";
import { FlatList, Linking, Modal as RnModal, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { GeneratePayment, payLinkText, siblingsOf, payRangeLabel, exactDateRange, shortCycleLabel, whatsAppDigits } from "./generate-payment";
import { FilterBar, type FilterConfig, type FilterValues } from "./filter";
import { BackLink, Button, Card, Field, Input, Modal, Switch, Toast, useToast } from "./ui";
import { DateField, MonthField } from "./date-field";
import { Select } from "./form/select";
import { FeeReport } from "./fee-report";
import { act } from "../lib/mutate";
import { webOrigin } from "../lib/api";
import { receiptMessage, receiptPdfUrl, sendReceiptOnWhatsApp, shareReceiptPdf } from "../lib/receipt-share";
import { datesForSessionYear, ordinalDay, SESSION_YEAR_OPTIONS, sessionYearId } from "../lib/fee-setup";
import { useRecord } from "../lib/record";
import { AdhocInvoiceModal } from "./adhoc-invoice";
import { InvoiceReceipts, receiptPageUrl } from "./invoice-receipts";
import { useSession } from "../lib/session";
import { openSalaryProof, proofViewUrl } from "./salary-pay-sheet";
import { inr } from "../lib/payroll";

type Tab = "register" | "report" | "insight" | "setup";
type SetupPane = "academic" | "class" | "other" | "late";
type Person = NonNullable<ReturnType<typeof useRecord>["data"]>["people"] extends (infer P)[] | undefined ? P : never;
type Invoice = NonNullable<Person["invoices"]>[number];

type FeeLineDraft = { id: string; label: string; amount: string; scope: "ALL" | "ADD_ON" };

function admissionFeeSaveLines(rows: { label: string; amount: string }[]) {
  const mapped = rows.map((line) => ({
    label: line.label.trim() || "Admission fee",
    amount: Math.max(0, Math.round(Number(line.amount) || 0)),
  }));
  const charged = mapped.filter((line) => line.amount > 0);
  return charged.length ? charged : [{ label: mapped[0]?.label || "Admission fee", amount: 0 }];
}

function feeTabFromParam(value: string | string[] | undefined): Tab {
  const tab = Array.isArray(value) ? value[0] : value;
  return tab === "report" || tab === "insight" || tab === "setup" ? tab : "register";
}

function can(user: { permissions: string[] } | null, key: string) {
  return Boolean(user?.permissions.includes(key));
}

// Monthly = billed every month for everyone; one-time items (books, uniform) belong to admission.
const CLASS_CHARGE_SUGGESTIONS = ["Tuition", "Lab", "Computer", "Activity"];
const CLASS_ADDON_SUGGESTIONS = ["Transport", "Hostel", "Smart class", "Sports kit", "Picnic"];
const OTHER_FEE_SUGGESTIONS = ["Computer fee", "Exam fee", "Activity", "Uniform", "Smart class", "Annual function"];
const ADMISSION_SUGGESTIONS = ["Registration", "Prospectus", "Books", "Uniform", "ID card", "Caution deposit"];

type ChargeLine = { id: string; label: string; amount: string };

const CHARGE_TONES = {
  blue: { chip: "bg-blue-50", text: "text-blue-800" },
  amber: { chip: "bg-amber-50", text: "text-amber-900" },
  violet: { chip: "bg-violet-50", text: "text-violet-800" },
};

/** One group of fee charges: rows of name + ₹ amount, add/remove, suggestions and a total. */
function ChargeSection<L extends ChargeLine>({
  hero,
  collapsed,
  onToggle,
  title,
  hint,
  tone,
  lines,
  setLines,
  canEdit,
  keepOne,
  addLabel,
  placeholder,
  newLine,
  suggestions,
  totalLabel,
  total,
  allowZero,
}: {
  hero?: boolean;
  collapsed?: boolean;
  onToggle?: () => void;
  title: string;
  hint: string;
  tone: keyof typeof CHARGE_TONES;
  lines: L[];
  setLines: (update: (rows: L[]) => L[]) => void;
  canEdit: boolean;
  keepOne?: boolean;
  addLabel: string;
  placeholder: string;
  newLine: () => L;
  suggestions: string[];
  totalLabel: string;
  total: number;
  allowZero?: boolean;
}) {
  const look = CHARGE_TONES[tone];
  const filled = lines.filter((line) => Number(line.amount) > 0).length;
  if (collapsed) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: false }}
        onPress={onToggle}
        className="flex-row items-center gap-3 rounded-2xl border border-ink-200 bg-white px-4 py-3.5 active:bg-ink-50"
      >
        <View className="min-w-0 flex-1">
          <Text className="text-[15px] font-semibold text-ink-900">{title}</Text>
          <Text className="mt-0.5 text-xs text-ink-600" numberOfLines={1}>
            {total || allowZero ? `${inr(total)} ${totalLabel}` : filled ? `${filled} charge${filled === 1 ? "" : "s"}` : `Not set · ${hint}`}
          </Text>
        </View>
        <Ionicons name="chevron-down" size={18} color="#64748B" />
      </Pressable>
    );
  }
  return (
    <View className="rounded-2xl border border-ink-200 bg-white p-4">
      <Pressable disabled={!onToggle} onPress={onToggle} className="mb-3 flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className={hero ? "text-lg font-bold text-ink-900" : "text-[15px] font-semibold text-ink-900"}>{title}</Text>
          <Text className="mt-0.5 text-xs text-ink-600">{hint}</Text>
        </View>
        {onToggle ? (
          <Ionicons name="chevron-up" size={18} color="#64748B" />
        ) : total || allowZero ? (
          <View className={`rounded-full px-2.5 py-1 ${look.chip}`}>
            <Text className={`text-xs font-bold ${look.text}`}>{inr(total)}</Text>
          </View>
        ) : null}
      </Pressable>
      <View className="gap-2">
        {lines.map((line) => (
          <View key={line.id} className="flex-row items-center gap-2">
            <View className="min-w-0 flex-1">
              <Input
                placeholder={placeholder}
                value={line.label}
                className="h-12 text-[15px]"
                onChangeText={(label) => setLines((rows) => rows.map((row) => (row.id === line.id ? { ...row, label } : row)))}
              />
            </View>
            <View className="h-12 w-[124px] flex-row items-center rounded-md border border-ink-200 bg-white pl-3">
              <Text className="text-[15px] font-medium text-ink-700">₹</Text>
              <Input
                keyboardType="number-pad"
                placeholder="0"
                value={line.amount === "0" ? "" : line.amount}
                className="h-11 min-w-0 flex-1 border-0 bg-transparent pl-1 text-[15px]"
                onChangeText={(amount) =>
                  setLines((rows) => rows.map((row) => (row.id === line.id ? { ...row, amount: amount.replace(/[^\d]/g, "") } : row)))
                }
              />
            </View>
            {canEdit && !(keepOne && lines.length <= 1) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${line.label || "charge"}`}
                disabled={keepOne && lines.length <= 1}
                onPress={() => setLines((rows) => (keepOne && rows.length <= 1 ? rows : rows.filter((row) => row.id !== line.id)))}
                className={`h-10 w-9 items-center justify-center ${keepOne && lines.length <= 1 ? "opacity-30" : ""}`}
              >
                <Ionicons name="trash-outline" size={18} color="#B91C1C" />
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>
      {canEdit ? (
        <View className="mt-2 flex-row flex-wrap items-center gap-x-3 gap-y-2">
          <Pressable onPress={() => setLines((rows) => [...rows, newLine()])} className="h-9 flex-row items-center gap-1.5">
            <Ionicons name="add-circle-outline" size={18} color="#1F45C7" />
            <Text className="text-sm font-semibold text-[#1F45C7]">{addLabel}</Text>
          </Pressable>
          <SuggestionPills
            soft
            options={suggestions}
            used={lines.map((line) => line.label)}
            onPick={(label) =>
              setLines((rows) => {
                if (rows.some((row) => row.label.trim().toLowerCase() === label.toLowerCase())) return rows;
                const empty = rows.find((row) => !row.label.trim());
                if (empty) return rows.map((row) => (row.id === empty.id ? { ...row, label } : row));
                return [...rows, { ...newLine(), label }];
              })
            }
          />
        </View>
      ) : null}
      {total ? (
        <Text className={`mt-2 text-right ${hero ? "text-sm" : "text-xs"} text-ink-700`}>
          Total <Text className="font-semibold text-ink-900">{inr(total)}</Text> {totalLabel}
        </Text>
      ) : null}
    </View>
  );
}

function SuggestionPills({
  options,
  used = [],
  selected,
  onPick,
  soft,
}: {
  /** Quiet "+ Lab" chips (used next to an Add button). */
  soft?: boolean;
  options: string[];
  used?: string[];
  selected?: string;
  onPick: (label: string) => void;
}) {
  const usedSet = new Set(used.map((value) => value.trim().toLowerCase()).filter(Boolean));
  const selectedKey = selected?.trim().toLowerCase() || "";
  const visible = options.filter((label) => !usedSet.has(label.toLowerCase()) || label.toLowerCase() === selectedKey);
  if (!visible.length) return null;
  if (soft) {
    return (
      <View className="flex-row flex-wrap gap-1.5">
        {visible.map((label) => (
          <Pressable key={label} accessibilityRole="button" onPress={() => onPick(label)} className="h-8 justify-center rounded-full bg-ink-50 px-3 active:bg-ink-100">
            <Text className="text-xs font-medium text-ink-700">+ {label}</Text>
          </Pressable>
        ))}
      </View>
    );
  }
  return (
    <View className="flex-row flex-wrap gap-1.5">
      {visible.map((label) => {
        const on = label.toLowerCase() === selectedKey;
        return (
          <Pressable
            key={label}
            accessibilityRole="button"
            onPress={() => onPick(label)}
            className={`rounded-md px-3 py-1.5 ${on ? "bg-blue-600" : "border border-ink-200 bg-white"}`}
          >
            <Text className={`text-sm font-semibold ${on ? "text-white" : "text-ink-800"}`}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function lateRuleFromPolicy(row?: { lateKind?: string | null; lateIntervalUnit?: string | null } | null) {
  const kind = String(row?.lateKind || "").toUpperCase();
  const unit = String(row?.lateIntervalUnit || "DAY").toUpperCase();
  if (kind === "STATIC") return "STATIC";
  if (kind === "DAILY") return "DAILY";
  if (kind === "PERCENT_RECURRING") return unit === "MONTH" ? "PERCENT_RECURRING_MONTH" : "PERCENT_RECURRING_DAY";
  if (kind === "PERCENT") return unit === "MONTH" ? "PERCENT_MONTH" : "PERCENT";
  if (kind === "RECURRING" && unit === "DAY") return "RECURRING_DAY";
  return "RECURRING_MONTH";
}

type LateTiming = "ONE_TIME" | "RECURRING";
type LateCharge = "AMOUNT" | "PERCENT";
type LateIntervalUnit = "DAY" | "MONTH";

function lateSetupFromRule(rule: string): { timing: LateTiming; charge: LateCharge; unit: LateIntervalUnit } {
  switch (rule) {
    case "STATIC": return { timing: "ONE_TIME", charge: "AMOUNT", unit: "DAY" };
    case "PERCENT": return { timing: "ONE_TIME", charge: "PERCENT", unit: "DAY" };
    case "DAILY":
    case "RECURRING_DAY": return { timing: "RECURRING", charge: "AMOUNT", unit: "DAY" };
    case "PERCENT_RECURRING_DAY": return { timing: "RECURRING", charge: "PERCENT", unit: "DAY" };
    case "PERCENT_MONTH":
    case "PERCENT_RECURRING_MONTH": return { timing: "RECURRING", charge: "PERCENT", unit: "MONTH" };
    default: return { timing: "RECURRING", charge: "AMOUNT", unit: "MONTH" };
  }
}

function lateRuleForSetup(timing: LateTiming, charge: LateCharge, unit: LateIntervalUnit) {
  if (timing === "ONE_TIME") return charge === "PERCENT" ? "PERCENT" : "STATIC";
  if (charge === "PERCENT") return unit === "MONTH" ? "PERCENT_RECURRING_MONTH" : "PERCENT_RECURRING_DAY";
  return unit === "MONTH" ? "RECURRING_MONTH" : "RECURRING_DAY";
}

function moneyNumber(value?: string | number) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value || "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function compactInr(amount: number) {
  const rounded = Math.round(amount || 0);
  if (Math.abs(rounded) >= 100000) {
    const lakhs = rounded / 100000;
    const digits = Math.abs(lakhs) >= 10 ? 1 : 2;
    return `₹${lakhs.toFixed(digits).replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1")}L`;
  }
  return inr(rounded);
}

function currentFeePeriod() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function periodRangeLabel(start?: string, end?: string) {
  if (!start || !/^\d{4}-\d{2}$/.test(start)) return "";
  const format = (period: string, withYear: boolean) => {
    const [year, month] = period.split("-").map(Number);
    return new Date(year, month - 1, 1).toLocaleString("en-IN", { month: "short", ...(withYear ? { year: "numeric" } : {}) });
  };
  if (!end || !/^\d{4}-\d{2}$/.test(end) || end === start) return format(start, true);
  return start.slice(0, 4) === end.slice(0, 4) ? `${format(start, false)}–${format(end, true)}` : `${format(start, true)} – ${format(end, true)}`;
}

function periodLabel(period?: string) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return "Not generated";
  const [year, month] = period.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" });
}

function shortMonth(period?: string, title?: string) {
  const cycle = shortCycleLabel(title);
  if (cycle) return cycle;
  if (period && /^\d{4}-\d{2}$/.test(period)) {
    const [year, month] = period.split("-").map(Number);
    return new Date(year, month - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" });
  }
  return (title || "").split(" · ")[0] || title || "—";
}

function nextPeriod(period: string) {
  const [year, month] = period.split("-").map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

function newFeeLine(label = "", amount = "", scope: "ALL" | "ADD_ON" = "ALL"): FeeLineDraft {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, label, amount, scope };
}

function invoiceDueParts(inv: Invoice) {
  const remaining = moneyNumber(inv.remaining || moneyNumber(inv.amount) - moneyNumber(inv.paid));
  const late = typeof inv.late === "number" ? inv.late : Math.max(0, (inv.dueNow ?? remaining) - remaining);
  const dueNow = typeof inv.dueNow === "number" ? inv.dueNow : remaining + late;
  return { remaining, late, dueNow };
}

function timesLabel(count: number) {
  return count === 1 ? "1 month" : `${count} months`;
}

function dueBreakdown(open: Invoice[], fallbackLines: { label: string; amount: number }[]) {
  const buckets = new Map<string, { label: string; rate: number; months: number; total: number }>();
  function add(label: string, rate: number, months = 1) {
    const amount = Math.max(0, Math.round(rate));
    if (!label || amount <= 0 || months <= 0) return;
    const key = `${label.toLowerCase()}::${amount}`;
    const current = buckets.get(key) || { label, rate: amount, months: 0, total: 0 };
    current.months += months;
    current.total += amount * months;
    buckets.set(key, current);
  }
  for (const inv of open) {
    const parts = invoiceDueParts(inv);
    const billed = moneyNumber(inv.amount);
    const lines = (inv.lines || []).filter((line) => line.amount > 0);
    const source = lines.length ? lines : fallbackLines;
    const fullMonth = billed > 0 && parts.remaining >= billed;
    if (fullMonth && source.length) {
      for (const line of source) add(line.label, line.amount);
    } else if (parts.remaining > 0) {
      add(`${shortMonth(inv.period, inv.title)} balance`, parts.remaining);
    }
  }
  const lateGroups = new Map<number, number>();
  for (const inv of open) {
    const late = invoiceDueParts(inv).late;
    if (late > 0) lateGroups.set(late, (lateGroups.get(late) || 0) + 1);
  }
  const lateRows = [...lateGroups.entries()].map(([rate, months]) => ({
    label: "Late fine",
    rate,
    months,
    total: rate * months,
  }));
  const chargeRows = [...buckets.values()];
  const subtotal = chargeRows.reduce((sum, row) => sum + row.total, 0);
  const lateTotal = lateRows.reduce((sum, row) => sum + row.total, 0);
  return {
    months: open.length,
    monthLabels: open.map((inv) => shortMonth(inv.period, inv.title)),
    exactRange: exactDateRange(open.map((inv) => inv.title)),
    chargeRows,
    lateRows,
    subtotal,
    lateTotal,
    total: subtotal + lateTotal,
  };
}

function unpaidInvoices(person: Person) {
  return [...(person.invoices ?? [])]
    .filter((inv) => inv.status !== "paid" && invoiceDueParts(inv).dueNow > 0)
    .sort((a, b) => (a.period || a.title).localeCompare(b.period || b.title));
}

function unpaidPeriodLabel(open: Invoice[]) {
  if (!open.length) return "—";
  const exact = exactDateRange(open.map((inv) => inv.title));
  if (exact) return exact;
  const periods = open.map((inv) => inv.period || "").filter((period) => /^\d{4}-\d{2}$/.test(period));
  if (periods.length === open.length) {
    const sorted = [...periods].sort();
    const consecutive = sorted.every((period, index) => index === 0 || period === nextPeriod(sorted[index - 1]));
    const labels = sorted.map((period) => shortMonth(period));
    if (consecutive && labels.length > 1) return `${labels[0]} – ${labels[labels.length - 1]}`;
    return labels.join(", ");
  }
  return open.map((inv) => shortMonth(inv.period, inv.title)).join(", ");
}

function paymentMethodLabel(method: string) {
  const labels: Record<string, string> = {
    CASH: "Cash",
    UPI: "UPI",
    BANK: "Bank",
    CHEQUE: "Cheque",
    RAZORPAY: "Razorpay",
    CASHFREE: "Cashfree",
    BILLDESK: "BillDesk",
  };
  return labels[method] || method || "Payment";
}

function clockLabel(value?: string) {
  if (!value) return { day: "—", time: "" };
  const date = new Date(value);
  if (Number.isNaN(+date)) return { day: value, time: "" };
  return {
    day: date.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
    time: date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }),
  };
}

function paymentHistory(person: Person) {
  return (person.invoices ?? [])
    .flatMap((inv) =>
      (inv.payments ?? []).map((payment, index) => ({
        key: `${inv.id}-${payment.paidAt || index}`,
        title: inv.title,
        amount: payment.amount,
        method: payment.method,
        paidAt: payment.paidAt || "",
        invoiceId: inv.id,
        invoiceUrl: inv.invoiceUrl,
        receiptUrl: inv.receiptUrl,
      }))
    )
    .sort((a, b) => String(b.paidAt).localeCompare(String(a.paidAt)));
}

function lastPaymentOf(person: Person) {
  const latest = paymentHistory(person)[0];
  if (!latest) return null;
  return {
    date: clockLabel(latest.paidAt).day,
    mode: paymentMethodLabel(latest.method),
    amount: latest.amount,
  };
}

function statusOf(open: Invoice[]) {
  if (!open.length) return { id: "paid", label: "Paid" };
  if (open.some((inv) => inv.status === "overdue")) return { id: "overdue", label: "Overdue" };
  if (open.some((inv) => inv.status === "partial" || moneyNumber(inv.paid) > 0)) return { id: "partial", label: "Partial" };
  return { id: "unpaid", label: "Unpaid" };
}

function Head({ label, flex, right }: { label: string; flex: number; right?: boolean }) {
  return (
    <View style={{ flex, minWidth: 0 }} className={`justify-center px-2 py-2 ${right ? "items-end" : ""}`}>
      <Text numberOfLines={1} className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
        {label}
      </Text>
    </View>
  );
}

function Cell({ flex, right, children }: { flex: number; right?: boolean; children: ReactNode }) {
  return (
    <View style={{ flex, minWidth: 0 }} className={`justify-center px-2 py-2.5 ${right ? "items-end" : ""}`}>
      {typeof children === "string" || typeof children === "number" ? (
        <Text numberOfLines={1} className={`text-[13px] leading-5 text-ink-900 ${right ? "text-right" : ""}`}>
          {children}
        </Text>
      ) : (
        children
      )}
    </View>
  );
}

function studentMonths(person: Person) {
  return [...(person.invoices ?? [])].sort((a, b) => (b.period || b.title).localeCompare(a.period || a.title));
}

const stickyHead = Platform.OS === "web" ? { position: "sticky" as const, top: 0, zIndex: 2, backgroundColor: "#fff" } : { backgroundColor: "#fff" };

export function FeesBoard() {
  const { data, reload, refreshing } = useRecord();
  const { token, user } = useSession();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[]; pane?: string | string[] }>();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const didInitialRefresh = useRef(false);
  const [adhocOpen, setAdhocOpen] = useState(false);
  const [remindingId, setRemindingId] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkSending, setBulkSending] = useState(false);
  const [bulkDone, setBulkDone] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>(() => feeTabFromParam(params.tab));
  const [query, setQuery] = useState("");
  const [classId, setClassId] = useState("all");
  const [section, setSection] = useState("");
  const [status, setStatus] = useState("");
  const [sortBy, setSortBy] = useState<"due" | "name" | "admission" | "class">("due");
  const [monthsGte, setMonthsGte] = useState("");
  const [historyClassId, setHistoryClassId] = useState("");
  const [historyMode, setHistoryMode] = useState("");
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [selectedDueStudentId, setSelectedDueStudentId] = useState("");
  const [payDueStudentId, setPayDueStudentId] = useState("");
  const [payStartMethod, setPayStartMethod] = useState<"CASH" | "RAZORPAY">("CASH");
  const [includedOpen, setIncludedOpen] = useState(true);
  const [feeEditorOpen, setFeeEditorOpen] = useState(false);
  const [setupPane, setSetupPane] = useState<SetupPane>("class");
  const [editorClassId, setEditorClassId] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [tplName, setTplName] = useState("Monthly fee");
  const [admissionOpen, setAdmissionOpen] = useState(false);
  const [optionalOpen, setOptionalOpen] = useState(false);
  const [tplStartPeriod, setTplStartPeriod] = useState("");
  const [tplEndPeriod, setTplEndPeriod] = useState("");
  const [tplLines, setTplLines] = useState<FeeLineDraft[]>([newFeeLine("Tuition", "")]);
  const [tplAddOnLines, setTplAddOnLines] = useState<FeeLineDraft[]>([]);
  const [admissionClassId, setAdmissionClassId] = useState("");
  const [admissionLines, setAdmissionLines] = useState<FeeLineDraft[]>([newFeeLine("Admission fee", "")]);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogKind] = useState<"OTHER">("OTHER");
  const [catalogId, setCatalogId] = useState("");
  const [catalogLabel, setCatalogLabel] = useState("");
  const [catalogAmount, setCatalogAmount] = useState("");
  const [catalogActive, setCatalogActive] = useState(true);
  const [lateEnabled, setLateEnabled] = useState(false);
  const [lateAmount, setLateAmount] = useState("10");
  const [lateGrace, setLateGrace] = useState("5");
  const [lateEvery, setLateEvery] = useState("15");
  const [lateTiming, setLateTiming] = useState<LateTiming>("RECURRING");
  const [lateCharge, setLateCharge] = useState<LateCharge>("AMOUNT");
  const [lateIntervalUnit, setLateIntervalUnit] = useState<LateIntervalUnit>("MONTH");
  const [sessionStart, setSessionStart] = useState("");
  const [sessionEnd, setSessionEnd] = useState("");
  const [sessionDueDay, setSessionDueDay] = useState(10);

  useEffect(() => {
    setTab(feeTabFromParam(params.tab));
    const pane = Array.isArray(params.pane) ? params.pane[0] : params.pane;
    if (pane === "class" || pane === "other" || pane === "late") setSetupPane(pane);
  }, [params.tab, params.pane]);

  function selectTab(next: Tab) {
    setTab(next);
    router.replace({ pathname: "/fees", params: { tab: next } } as never);
  }

  const people = data?.people ?? [];
  const classes = data?.classes ?? [];
  const templates = data?.feeTemplates ?? [];
  const collect = can(user, "fees.collect");
  const configure = can(user, "fees.configure");
  const compact = width < 768;
  const currentSession = data?.school?.sessions?.find((row) => row.current) ?? data?.school?.sessions?.[0];
  const catalog = data?.feeCatalog ?? { items: [], late: { enabled: false, amount: 0, graceDays: 0 }, dueDay: 10 };
  const otherItems = catalog.items.filter((item) => item.kind === "OTHER");
  const classTemplate =
    selectedTemplateId === "new" ? null : templates.find((row) => row.id === selectedTemplateId && (!currentSession || row.sessionId === currentSession.id || !row.sessionId)) || null;
  const classTemplates = useMemo(
    () => templates.filter((row) => row.classId === editorClassId && (!currentSession || row.sessionId === currentSession.id || !row.sessionId)),
    [templates, editorClassId, currentSession?.id]
  );
  const defaultStartPeriod = currentSession?.startsOn?.slice(0, 7) || currentFeePeriod();
  const defaultEndPeriod = currentSession?.endsOn?.slice(0, 7) || defaultStartPeriod;
  const structureRange = periodRangeLabel(tplStartPeriod || defaultStartPeriod, tplEndPeriod || defaultEndPeriod);
  const tplTotal = tplLines.reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
  const tplAddOnTotal = tplAddOnLines.reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
  const admissionByClass = useMemo(() => {
    const totals = new Map<string, number>();
    for (const line of data?.admissionFeeLines || []) {
      if (!line.classId) continue;
      totals.set(line.classId, (totals.get(line.classId) || 0) + Math.max(0, Math.round(Number(line.amount) || 0)));
    }
    return totals;
  }, [data?.admissionFeeLines]);
  const admissionTotal = admissionLines.reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
  const feeStructures = useMemo(
    () =>
      templates
        .filter((row) => !currentSession || row.sessionId === currentSession.id || !row.sessionId)
        .sort((a, b) => {
          const classOrder = (classes.find((row) => row.id === a.classId)?.label || "").localeCompare(classes.find((row) => row.id === b.classId)?.label || "", undefined, { numeric: true });
          return classOrder || (a.startsPeriod || "").localeCompare(b.startsPeriod || "");
        }),
    [templates, classes, currentSession?.id]
  );
  const classRows = useMemo(
    () =>
      [...classes]
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
        .map((klass) => {
          const tpls = templates
            .filter((row) => row.classId === klass.id && (!currentSession || row.sessionId === currentSession.id || !row.sessionId))
            .sort((a, b) => (b.startsPeriod || "").localeCompare(a.startsPeriod || ""));
          const tpl = tpls[0];
          const monthly = (tpl?.lines || [])
            .filter((line) => line.scope !== "ADD_ON")
            .reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
          return {
            klass,
            template: tpl,
            monthly,
            dueDay: tpl?.dueDay || 10,
            active: Boolean(tpl?.lines?.length),
          };
        }),
    [classes, templates, currentSession?.id]
  );

  const sections = useMemo(() => {
    const ids = [...new Set(classes.map((row) => row.section).filter(Boolean))] as string[];
    return ids.sort();
  }, [classes]);

  const registerRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people
      .map((person) => {
        const open = unpaidInvoices(person);
        const fee = open.reduce((sum, inv) => sum + invoiceDueParts(inv).remaining, 0);
        const late = open.reduce((sum, inv) => sum + invoiceDueParts(inv).late, 0);
        const dueNow = open.reduce((sum, inv) => sum + invoiceDueParts(inv).dueNow, 0);
        const dueDates = open.map((inv) => inv.due).filter(Boolean);
        return {
          person,
          open,
          fee,
          late,
          dueNow,
          months: open.filter((inv) => /^\d{4}-\d{2}$/.test(inv.period || "")).length,
          others: open.filter((inv) => !/^\d{4}-\d{2}$/.test(inv.period || "")).length,
          period: unpaidPeriodLabel(open),
          dueDate: dueDates[0] || "—",
          status: statusOf(open),
          lastPayment: lastPaymentOf(person),
        };
      })
      .filter((row) => {
        if (classId !== "all" && row.person.classId !== classId) return false;
        if (section) {
          const klass = classes.find((item) => item.id === row.person.classId);
          if ((klass?.section || "") !== section) return false;
        }
        if (status && row.status.id !== status) return false;
        if (monthsGte && row.months < Number(monthsGte)) return false;
        if (!q) return true;
        return [row.person.name, row.person.classLabel, row.person.admissionNo, row.person.parent, row.person.parentPhone].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(q)
        );
      })
      .sort((a, b) => {
        const byName = a.person.name.localeCompare(b.person.name);
        if (sortBy === "name") return byName;
        if (sortBy === "admission") return String(a.person.admissionNo || "").localeCompare(String(b.person.admissionNo || ""), undefined, { numeric: true }) || byName;
        if (sortBy === "class") {
          return (
            String(a.person.classLabel || "").localeCompare(String(b.person.classLabel || ""), undefined, { numeric: true }) ||
            String(a.person.rollNumber || "").localeCompare(String(b.person.rollNumber || ""), undefined, { numeric: true }) ||
            byName
          );
        }
        return b.dueNow - a.dueNow || byName;
      });
  }, [people, query, classId, section, status, monthsGte, classes, sortBy]);

  const selectedDueStudent = selectedDueStudentId ? people.find((row) => row.id === selectedDueStudentId) || null : null;
  const payDueStudent = payDueStudentId ? people.find((row) => row.id === payDueStudentId) || null : null;

  const summary = useMemo(() => {
    const dueRows = registerRows.filter((row) => row.dueNow > 0);
    return {
      outstanding: dueRows.reduce((sum, row) => sum + row.dueNow, 0),
      overdue: dueRows.filter((row) => row.status.id === "overdue").reduce((sum, row) => sum + row.dueNow, 0),
      collected: people.reduce((sum, person) => sum + moneyNumber(person.paid), 0),
      students: dueRows.length,
      pending: dueRows.reduce((sum, row) => sum + row.months, 0),
    };
  }, [registerRows, people]);

  const todayKey = new Date().toDateString();
  const collectedToday = useMemo(
    () =>
      people.reduce(
        (sum, person) =>
          sum +
          paymentHistory(person)
            .filter((pay) => pay.paidAt && new Date(pay.paidAt).toDateString() === todayKey)
            .reduce((acc, pay) => acc + moneyNumber(pay.amount), 0),
        0
      ),
    [people, todayKey]
  );
  const monthKey = `${new Date().getFullYear()}-${new Date().getMonth()}`;
  const collectedThisMonth = useMemo(
    () =>
      people.reduce(
        (sum, person) =>
          sum +
          paymentHistory(person)
            .filter((pay) => {
              if (!pay.paidAt) return false;
              const paidAt = new Date(pay.paidAt);
              return `${paidAt.getFullYear()}-${paidAt.getMonth()}` === monthKey;
            })
            .reduce((acc, pay) => acc + moneyNumber(pay.amount), 0),
        0
      ),
    [people, monthKey]
  );
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: 0, overdue: 0, unpaid: 0, partial: 0, paid: 0 };
    for (const person of people) {
      if (classId !== "all" && person.classId !== classId) continue;
      counts.all += 1;
      const id = statusOf(unpaidInvoices(person)).id;
      counts[id] = (counts[id] || 0) + 1;
    }
    return counts;
  }, [people, classId]);

  const reportEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    const from = historyFrom.trim();
    const to = historyTo.trim();
    const payments = people.flatMap((person) =>
        (person.invoices ?? []).flatMap((inv) =>
          (inv.payments ?? []).map((payment, index) => ({
            key: `${inv.id}-${payment.paidAt || index}`,
            studentId: person.id,
            admissionNo: person.admissionNo,
            studentName: person.name,
            classLabel: person.classLabel,
            classId: person.classId || "",
            fee: inv.title,
            amount: payment.amount,
            mode: paymentMethodLabel(payment.method),
            method: payment.method,
            paidAt: payment.paidAt || "",
            invoiceId: inv.id,
            invoiceUrl: inv.invoiceUrl,
            receiptUrl: inv.receiptUrl,
            proofPath: payment.proofPath || "",
            receiptId: payment.receiptId || "",
            amountValue: payment.amountValue ?? 0,
          }))
        )
      );
    // One row per receipt: a payment that covered several fee items is one receipt, not several rows.
    const byReceipt = new Map<string, (typeof payments)[number]>();
    const rows: (typeof payments)[number][] = [];
    for (const row of payments) {
      if (!row.receiptId) {
        rows.push(row);
        continue;
      }
      const groupKey = `${row.studentId}|${row.receiptId}`;
      const first = byReceipt.get(groupKey);
      if (!first) {
        const copy = { ...row };
        byReceipt.set(groupKey, copy);
        rows.push(copy);
        continue;
      }
      if (!first.fee.split(" + ").includes(row.fee)) first.fee = `${first.fee} + ${row.fee}`;
      first.amountValue += row.amountValue;
      first.amount = inr(first.amountValue);
      if (!first.proofPath) first.proofPath = row.proofPath;
    }
    return rows
      .filter((row) => {
        if (historyClassId && row.classId !== historyClassId) return false;
        if (historyMode && row.method !== historyMode) return false;
        const day = row.paidAt.slice(0, 10);
        if (from && day && day < from) return false;
        if (to && day && day > to) return false;
        if (!q) return true;
        return [row.admissionNo, row.studentName, row.classLabel, row.fee, row.mode].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(q)
        );
      })
      .sort((a, b) => String(b.paidAt).localeCompare(String(a.paidAt)));
  }, [people, query, historyClassId, historyMode, historyFrom, historyTo]);

  const registerFilters: FilterConfig[] = [
    { key: "classId", label: "Class", type: "single-select", options: classes.map((row) => ({ id: row.id, label: row.label })) },
    { key: "section", label: "Section", type: "single-select", options: sections.map((id) => ({ id, label: id })) },
    {
      key: "status",
      label: "Status",
      type: "single-select",
      options: [
        { id: "unpaid", label: "Unpaid" },
        { id: "partial", label: "Partial" },
        { id: "overdue", label: "Overdue" },
        { id: "paid", label: "Paid" },
      ],
    },
    {
      key: "months",
      label: "Months due",
      type: "single-select",
      options: [
        { id: "1", label: "1+" },
        { id: "2", label: "2+" },
        { id: "3", label: "3+" },
      ],
    },
  ];

  const historyFilters: FilterConfig[] = [
    { key: "classId", label: "Class", type: "single-select", options: classes.map((row) => ({ id: row.id, label: row.label })) },
    {
      key: "mode",
      label: "Mode",
      type: "single-select",
      options: [
        { id: "CASH", label: "Cash" },
        { id: "UPI", label: "UPI" },
        { id: "BANK", label: "Bank" },
        { id: "CHEQUE", label: "Cheque" },
        { id: "RAZORPAY", label: "Razorpay" },
      ],
    },
    { key: "from", label: "From (YYYY-MM-DD)", type: "text", placeholder: "2026-04-01" },
    { key: "to", label: "To (YYYY-MM-DD)", type: "text", placeholder: "2026-09-13" },
  ];

  useEffect(() => {
    if (didInitialRefresh.current) return;
    didInitialRefresh.current = true;
    void reload();
  }, [reload]);

  useEffect(() => {
    if (tab !== "register" && tab !== "insight") setSelectedDueStudentId("");
  }, [tab]);

  useEffect(() => {
    if (!editorClassId) return;
    setSelectedTemplateId((current) =>
      current && (current === "new" || classTemplates.some((row) => row.id === current)) ? current : classTemplates[0]?.id || "new"
    );
  }, [editorClassId, classTemplates]);

  useEffect(() => {
    if (!feeEditorOpen) return;
    setTplName(classTemplate?.name || "Monthly fee");
    setTplStartPeriod(classTemplate?.startsPeriod || defaultStartPeriod);
    setTplEndPeriod(classTemplate?.endsPeriod || defaultEndPeriod);
    const allLines = (classTemplate?.lines || []).filter((line) => line.scope !== "ADD_ON");
    const addOnLines = (classTemplate?.lines || []).filter((line) => line.scope === "ADD_ON");
    setTplLines(allLines.length ? allLines.map((line) => newFeeLine(line.label, String(line.amount))) : [newFeeLine("Tuition", "")]);
    setTplAddOnLines(addOnLines.map((line) => newFeeLine(line.label, String(line.amount), "ADD_ON")));
  }, [feeEditorOpen, selectedTemplateId, classTemplate, defaultStartPeriod, defaultEndPeriod]);

  useEffect(() => {
    if (!feeEditorOpen || !editorClassId) return;
    const savedLines = (data?.admissionFeeLines || [])
      .filter((line) => line.classId === editorClassId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    setAdmissionLines(savedLines.length ? savedLines.map((line) => newFeeLine(line.label, String(line.amount))) : [newFeeLine("Admission fee", "")]);
  }, [feeEditorOpen, editorClassId, data?.admissionFeeLines]);

  useEffect(() => {
    const fromCatalog = catalog.late;
    const fromTemplate = templates.find((row) => row.lateKind && row.lateKind !== "NONE" && row.lateAmount > 0);
    const useCatalog = Boolean(fromCatalog?.enabled);
    const enabled = useCatalog || Boolean(fromTemplate);
    const amount = useCatalog ? fromCatalog.amount : fromTemplate?.lateAmount || 10;
    const graceDays = useCatalog ? fromCatalog.graceDays : fromTemplate?.lateGraceDays || 5;
    const rule = useCatalog ? fromCatalog.rule || "RECURRING_MONTH" : lateRuleFromPolicy(fromTemplate);
    setLateEnabled(enabled);
    setLateAmount(String(amount || 10));
    setLateGrace(String(graceDays || 0));
    setLateEvery(String((useCatalog ? fromCatalog.intervalCount : fromTemplate?.lateIntervalCount) || 15));
    const setup = lateSetupFromRule(rule);
    setLateTiming(setup.timing);
    setLateCharge(setup.charge);
    setLateIntervalUnit(setup.unit);
  }, [catalog.late, templates]);

  useEffect(() => {
    const sessionTemplates = templates.filter((row) => !currentSession || row.sessionId === currentSession.id || !row.sessionId);
    setSessionDueDay(sessionTemplates[0]?.dueDay || catalog.dueDay || 10);
  }, [currentSession?.id, currentSession?.startsOn, currentSession?.endsOn, data?.school?.sessionStart, data?.school?.sessionEnd, templates, catalog.dueDay]);

  async function openDueFeeDocument(inv: { id: string; invoiceUrl?: string; receiptUrl?: string }, paid: boolean) {
    const title = paid ? "Receipt" : "Invoice";
    const directUrl = paid ? inv.receiptUrl : inv.invoiceUrl;
    if (directUrl) {
      openInAppDoc(receiptPageUrl(directUrl), title);
      return;
    }
    try {
      const result = await act<{ ok: true; token: string }>(token, "ensurePayToken", { invoiceId: inv.id });
      const shareToken = encodeURIComponent(result.token);
      const url = paid ? `${webOrigin()}/pay/${shareToken}?paid=1` : `${webOrigin()}/i/${shareToken}`;
      openInAppDoc(url, title);
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not open fee document.");
    }
  }

  async function saveFeeTemplate() {
    if (!editorClassId) {
      toast.show("Choose a class.");
      return;
    }
    try {
      const lines = [
        ...tplLines.map((line) => ({
          label: line.label.trim() || "Charge",
          kind: "FLAT",
          amount: Math.max(0, Math.round(Number(line.amount) || 0)),
          scope: "ALL" as const,
        })),
        ...tplAddOnLines
          .map((line) => ({
            label: line.label.trim(),
            kind: "FLAT",
            amount: Math.max(0, Math.round(Number(line.amount) || 0)),
            scope: "ADD_ON" as const,
          }))
          .filter((line) => line.label && line.amount > 0),
      ].filter((line) => line.scope === "ADD_ON" || line.label || line.amount > 0);
      if (!lines.some((line) => line.scope === "ALL")) {
        toast.show("Add at least one charge.");
        return;
      }
      const saved = await act<{ ok: true; id: string }>(token, "saveFeeTemplate", {
        templateId: classTemplate?.id,
        classId: editorClassId,
        sessionId: currentSession?.id,
        // Name is implied by class + period; keep a custom one if the school set it earlier.
        name:
          tplName && tplName !== "Monthly fee"
            ? tplName
            : `${classes.find((row) => row.id === editorClassId)?.label || "Class"} · ${periodRangeLabel(tplStartPeriod || defaultStartPeriod, tplEndPeriod || defaultEndPeriod)}`,
        startsPeriod: tplStartPeriod,
        endsPeriod: tplEndPeriod,
        dueDay: sessionDueDay,
        lines,
      });
      await act(token, "saveAdmissionFeeSetup", { classId: editorClassId, lines: admissionFeeSaveLines(admissionLines) });
      setSelectedTemplateId(saved.id);
      setFeeEditorOpen(false);
      toast.show("Class fee saved.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not save.");
    }
  }

  async function saveCatalogItem() {
    try {
      const label = catalogLabel.trim();
      if (!label) {
        toast.show("Enter a name.");
        return;
      }
      await act(token, "saveFeeCatalog", {
        item: {
          id: catalogId || undefined,
          kind: catalogKind,
          label,
          amount: Math.max(0, Math.round(Number(catalogAmount) || 0)),
          active: catalogActive,
        },
      });
      setCatalogOpen(false);
      toast.show("Fee option saved.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not save.");
    }
  }

  async function saveLateFee() {
    try {
      const rule = lateRuleForSetup(lateTiming, lateCharge, lateIntervalUnit);
      await act(token, "applySessionLateFee", {
        enabled: lateEnabled,
        amount: Math.max(0, Number(lateAmount) || 0),
        graceDays: Math.max(0, Math.round(Number(lateGrace) || 0)),
        rule,
        intervalCount: Math.max(1, Math.round(Number(lateEvery) || 15)),
      });
      toast.show("Late fee saved for new invoices.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not save.");
    }
  }

  function openNewClassFee() {
    setEditorClassId("");
    setSelectedTemplateId("new");
    setFeeEditorOpen(true);
  }

  function openClassFee(templateId: string, classId: string) {
    setEditorClassId(classId);
    setSelectedTemplateId(templateId);
    setFeeEditorOpen(true);
  }

  async function saveAdmissionFee(applyToAll = false) {
    try {
      if (!applyToAll && !admissionClassId) throw new Error("Pick a class card first.");
      const lines = admissionFeeSaveLines(admissionLines);
      await act(token, "saveAdmissionFeeSetup", applyToAll ? { lines } : { classId: admissionClassId, lines });
      toast.show(applyToAll ? "One-time admission fee saved for every class." : "One-time admission fee saved for this class.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not save.");
    }
  }

  async function saveAcademicSession() {
    try {
      await act(token, "saveFeeAcademicSession", { startsOn: sessionStart, endsOn: sessionEnd });
      toast.show("Academic session saved.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not save.");
    }
  }

  async function saveSessionDueDay() {
    try {
      await act(token, "applySessionDueDay", { dueDay: sessionDueDay });
      toast.show("Due day saved for this session.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not save.");
    }
  }

  async function issueFeeTemplate(classIdToIssue?: string, templateId?: string) {
    if (!classIdToIssue || !templateId) {
      toast.show("Save this class fee first.");
      return;
    }
    try {
      const result = await act<{ ok: true; issued: number; through: string }>(token, "issueClassFees", { classId: classIdToIssue, templateId });
      toast.show(result.issued ? `${result.issued} invoice${result.issued === 1 ? "" : "s"} generated through ${periodLabel(result.through)}.` : "No eligible fee months to generate, or invoices already exist.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not issue.");
    }
  }

  const missingFeeClasses = classRows.filter((row) => !row.active).map((row) => row.klass.label);
  const feesTitle = (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="text-[22px] font-bold tracking-tight text-ink-900">Fees</Text>
    </View>
  );
  const missingFeeBanner =
    configure && missingFeeClasses.length ? (
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push("/fees?tab=setup&pane=class" as never)}
        className="flex-row items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5"
      >
        <Ionicons name="alert-circle-outline" size={16} color="#b45309" />
        <Text className="flex-1 text-sm text-amber-900" numberOfLines={1}>
          {missingFeeClasses.length === 1 ? `${missingFeeClasses[0]} has no fee` : `${missingFeeClasses.length} classes have no fee`}
        </Text>
        <Text className="text-sm font-semibold text-amber-800">Set up ›</Text>
      </Pressable>
    ) : null;
  const setupHeader = (
    <View className="mb-3">
      <BackLink label="Settings" onPress={() => router.push("/school" as never)} />
      <Text className="text-[22px] font-bold tracking-tight text-ink-900">Fee setup</Text>
    </View>
  );

  const modeTabs = (
    <View className="flex-row rounded-xl border border-ink-200 bg-white p-1 shadow-sm">
      {(
        [
          ["register", "Register"],
          ["report", "History"],
          ["insight", "Report"],
        ] as const
      ).map(([id, label]) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          onPress={() => selectTab(id)}
          className={`min-w-[76px] items-center rounded-lg px-3 py-2 ${tab === id ? "bg-clay-500" : "bg-white"}`}
        >
          <Text className={`text-sm font-semibold ${tab === id ? "text-white" : "text-ink-800"}`}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );

  const metricChips = (
    <View className="flex-row flex-wrap gap-2">
      {(
        [
          ["Outstanding", compactInr(summary.outstanding), "text-amber-900", "border-amber-100 bg-amber-50/40"],
          ["Overdue", compactInr(summary.overdue), "text-red-700", "border-red-100 bg-red-50/50"],
          ["Collected", compactInr(summary.collected), "text-green-800", "border-green-100 bg-green-50/40"],
          ["Students with dues", String(summary.students), "text-ink-900", "border-ink-100 bg-white"],
        ] as const
      ).map(([label, value, tone, surface]) => (
        <View key={label} className={`min-w-[112px] rounded-xl border px-3 py-2.5 ${surface}`}>
          <Text className="text-[10px] font-semibold uppercase tracking-wide text-ink-500">{label}</Text>
          <Text className={`mt-0.5 text-[16px] font-bold ${tone}`}>{value}</Text>
        </View>
      ))}
    </View>
  );

  const dueRows = registerRows.filter((row) => row.dueNow > 0);
  const reachableDueRows = dueRows.filter((row) => whatsAppDigits(row.person.parentPhone));
  const autoWhatsApp = Boolean(data?.school?.pay?.aisensyKeySet);

  async function sendBulkAutomatically() {
    setBulkSending(true);
    try {
      const result = await act<{ ok: true; sent: number; failed: { studentId: string; error: string }[] }>(token, "sendBulkPayLinks", {
        students: reachableDueRows.map((row) => ({ studentId: row.person.id, invoiceIds: row.open.map((inv) => inv.id) })),
      });
      setBulkOpen(false);
      toast.show(result.failed.length ? `Sent to ${result.sent}. ${result.failed.length} failed: ${result.failed[0].error}` : `Reminder sent to ${result.sent} parent${result.sent === 1 ? "" : "s"}.`);
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not send reminders.");
    } finally {
      setBulkSending(false);
    }
  }

  async function openNextReminder() {
    const next = reachableDueRows.find((row) => !bulkDone.includes(row.person.id));
    if (!next) return;
    setBulkDone((cur) => [...cur, next.person.id]);
    await remindOnWhatsApp(next);
  }

  const remindButton =
    tab === "register" && collect && dueRows.length ? (
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setBulkDone([]);
          setBulkOpen(true);
        }}
        className="flex-row items-center justify-center gap-2 rounded-md border border-ink-200 bg-white px-4 py-2.5"
      >
        <Ionicons name="logo-whatsapp" size={16} color="#16a34a" />
        <Text className="text-sm font-medium text-ink-800">Remind {dueRows.length}</Text>
      </Pressable>
    ) : null;

  const nextReminder = reachableDueRows.find((row) => !bulkDone.includes(row.person.id));
  const bulkModal = (
    <Modal open={bulkOpen} title={`Remind ${dueRows.length} parent${dueRows.length === 1 ? "" : "s"}`} sheetOnPhone onClose={() => !bulkSending && setBulkOpen(false)}>
      <View className="gap-4">
        {dueRows.length > reachableDueRows.length ? (
          <Text className="text-xs text-amber-800">{dueRows.length - reachableDueRows.length} without a valid parent phone will be skipped.</Text>
        ) : null}

        <View className="gap-2 rounded-xl border border-ink-200 p-4">
          <Text className="text-sm font-semibold text-ink-900">Send to everyone at once</Text>
          <Text className="text-xs leading-5 text-ink-600">
            {autoWhatsApp
              ? "Goes out from the school's WhatsApp number with each family's amount and pay link."
              : "Connect the school's WhatsApp (AiSensy) in Settings to use this."}
          </Text>
          <Button disabled={!autoWhatsApp || bulkSending || !reachableDueRows.length} onPress={() => void sendBulkAutomatically()} className="mt-1 self-start">
            {bulkSending ? "Sending..." : `Send to ${reachableDueRows.length}`}
          </Button>
        </View>

        <View className="gap-2 rounded-xl border border-ink-200 p-4">
          <Text className="text-sm font-semibold text-ink-900">Send from my WhatsApp</Text>
          <Text className="text-xs leading-5 text-ink-600">WhatsApp opens one chat at a time with the message ready. Press send, come back, open the next.</Text>
          <View className="mt-1 overflow-hidden rounded-lg border border-ink-100">
            {reachableDueRows.map((row, n) => {
              const done = bulkDone.includes(row.person.id);
              return (
                <View key={row.person.id} className={`flex-row items-center gap-3 px-3 py-2 ${n ? "border-t border-ink-100" : ""}`}>
                  <Ionicons name={done ? "checkmark-circle" : "ellipse-outline"} size={16} color={done ? "#16a34a" : "#A3AEC2"} />
                  <Text className={`min-w-0 flex-1 text-sm ${done ? "text-ink-500" : "text-ink-900"}`} numberOfLines={1}>
                    {row.person.name} <Text className="text-ink-500">· {row.person.classLabel}</Text>
                  </Text>
                  <Text className="text-sm font-medium text-ink-900">{compactInr(row.dueNow)}</Text>
                </View>
              );
            })}
          </View>
          <Button variant="ghost" disabled={!nextReminder || Boolean(remindingId)} onPress={() => void openNextReminder()} className="mt-1 self-start">
            {nextReminder
              ? `Open WhatsApp · ${nextReminder.person.name} (${bulkDone.length + 1} of ${reachableDueRows.length})`
              : "All done"}
          </Button>
        </View>
      </View>
    </Modal>
  );

  const toolbar = (
    <View className="mb-3 gap-3">
      <View className="flex-row flex-wrap items-start justify-between gap-3">
        <View>
          {feesTitle}
          <Text className="mt-0.5 text-sm text-ink-600">
            {tab === "register" ? `${summary.pending} fee periods need attention across ${summary.students} students.` : tab === "report" ? "Review every payment and receipt in one place." : tab === "insight" ? "Collection performance for the current academic session." : "Configure the school’s fee structure."}
          </Text>
        </View>
        <View className="flex-row flex-wrap items-center gap-2">
          {remindButton}
          {tab === "register" && can(user, "fees.collect") ? (
            <Button variant="ghost" accessibilityLabel="New invoice" onPress={() => setAdhocOpen(true)}>
              New invoice
            </Button>
          ) : null}
          {modeTabs}
        </View>
      </View>
      {bulkModal}
      <AdhocInvoiceModal
        open={adhocOpen}
        token={token}
        student={null}
        students={people.map((row) => ({ id: row.id, name: row.name, classId: row.classId, classLabel: row.classLabel, admissionNo: row.admissionNo }))}
        catalog={data?.feeCatalog?.items}
        onClose={() => setAdhocOpen(false)}
        onDone={async (message) => {
          setAdhocOpen(false);
          toast.show(message);
          await reload();
        }}
      />
      {tab === "register" ? missingFeeBanner : null}
      {tab !== "insight" && tab !== "setup" ? metricChips : null}
      <View className="min-w-[220px] flex-1">
        {tab === "setup" ? null : tab === "insight" ? (
          <Text className="text-sm text-ink-700">Collected is payment date. Billed and outstanding are invoices.</Text>
        ) : (
          <FilterBar
            searchValue={query}
            onSearchChange={setQuery}
            searchPlaceholder={tab === "report" ? "Search student, admission no, receipt..." : "Search student, admission no, parent..."}
            filters={tab === "report" ? historyFilters : registerFilters}
            values={
              tab === "report"
                ? { classId: historyClassId, mode: historyMode, from: historyFrom, to: historyTo }
                : { classId: classId === "all" ? "" : classId, section, status, months: monthsGte }
            }
            onApply={(values: FilterValues) => {
              if (tab === "report") {
                setHistoryClassId(String(values.classId || ""));
                setHistoryMode(String(values.mode || ""));
                setHistoryFrom(String(values.from || ""));
                setHistoryTo(String(values.to || ""));
                return;
              }
              setClassId(String(values.classId || "all"));
              setSection(String(values.section || ""));
              setStatus(String(values.status || ""));
              setMonthsGte(String(values.months || ""));
            }}
          />
        )}
      </View>
    </View>
  );

  /** Opens WhatsApp with a ready reminder and a pay link for everything this student owes. */
  async function remindOnWhatsApp(row: (typeof registerRows)[number]) {
    const wa = whatsAppDigits(row.person.parentPhone);
    if (!wa) {
      toast.show("Add the parent's phone number first.");
      return;
    }
    setRemindingId(row.person.id);
    try {
      const res = await act<{ ok: true; path: string }>(token, "ensurePayLink", {
        studentId: row.person.id,
        invoiceIds: row.open.map((inv) => inv.id),
      });
      if (!res.path) throw new Error("Could not make the pay link.");
      const text = payLinkText({
        studentName: row.person.name,
        range: payRangeLabel(row.open.map((inv) => inv.title)),
        due: row.dueNow,
        url: `${webOrigin()}${res.path}`,
      });
      await Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`);
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not open WhatsApp.");
    } finally {
      setRemindingId("");
    }
  }

  function RowAction({
    icon,
    color,
    label,
    disabled,
    onPress,
  }: {
    icon: keyof typeof Ionicons.glyphMap;
    color: string;
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        hitSlop={6}
        onPress={(event) => {
          (event as unknown as { stopPropagation?: () => void })?.stopPropagation?.();
          onPress();
        }}
        className={`h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-white hover:bg-slate-50 ${disabled ? "opacity-40" : ""}`}
        style={Platform.OS === "web" ? ({ cursor: disabled ? "default" : "pointer" } as object) : undefined}
      >
        <Ionicons name={icon} size={18} color={color} />
      </Pressable>
    );
  }

  const registerTable = (
    <View className="w-full">
      <View className="flex-row border-b border-ink-200 bg-slate-50/70" style={stickyHead}>
        <Head label="Student" flex={2.15} />
        <Head label="Amount due" flex={1.15} right />
        <Head label="Status" flex={0.9} />
        <Head label="Fee period" flex={1.25} />
        <Head label="Last payment" flex={1.3} right />
        <Head label="" flex={1} right />
      </View>
      {refreshing && !registerRows.length
        ? Array.from({ length: 8 }).map((_, index) => (
            <View key={`sk-${index}`} className="h-[52px] border-b border-ink-50 bg-white px-3 justify-center">
              <View className="h-3 w-2/3 rounded bg-ink-100" />
            </View>
          ))
        : registerRows.map((row) => {
            const active = selectedDueStudentId === row.person.id;
            return (
              <Pressable
                key={row.person.id}
                accessibilityRole="button"
                accessibilityLabel={`${row.person.name} fee detail`}
                onPress={() => setSelectedDueStudentId(row.person.id)}
                className={`flex-row border-b border-ink-100 ${active ? "bg-blue-50" : "bg-white hover:bg-slate-50"}`}
                style={{ minHeight: 68, cursor: "pointer" }}
              >
                <Cell flex={2.15}>
                  <Text numberOfLines={1} className="text-[13px] font-semibold leading-5 text-clay-600">
                    {row.person.name}
                  </Text>
                  <Text numberOfLines={1} className="mt-0.5 text-[11px] text-ink-500">
                    {row.person.classLabel} · {row.person.admissionNo || "No admission no."}
                  </Text>
                </Cell>
                <Cell flex={1.15} right>
                  <Text numberOfLines={1} className={`text-[14px] font-bold leading-5 ${row.dueNow ? "text-amber-900" : "text-green-700"}`}>
                    {row.dueNow ? compactInr(row.dueNow) : "No dues"}
                  </Text>
                  <Text numberOfLines={1} className="mt-0.5 text-[11px] text-ink-500">
                    {row.late ? `${compactInr(row.fee)} + ${compactInr(row.late)} late` : compactInr(row.fee)}
                  </Text>
                </Cell>
                <Cell flex={0.9}>
                  <Text
                    numberOfLines={1}
                    className={`self-start rounded-full px-2 py-1 text-[11px] font-semibold ${
                      row.status.id === "paid"
                        ? "bg-green-50 text-green-700"
                        : row.status.id === "overdue"
                          ? "bg-red-50 text-red-700"
                          : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {row.status.label}
                  </Text>
                </Cell>
                <Cell flex={1.25}>
                  <Text numberOfLines={1} className="text-[13px] font-medium text-ink-900">{row.period}</Text>
                  <Text numberOfLines={1} className="mt-0.5 text-[11px] text-ink-500">
                    {[
                      row.months ? `${row.months} month${row.months === 1 ? "" : "s"}` : "",
                      row.others ? `${row.others} other` : "",
                      `due ${row.dueDate}`,
                    ].filter(Boolean).join(" · ").replace(/^due/, "Due")}
                  </Text>
                </Cell>
                <Cell flex={1.2} right>
                  {row.lastPayment ? (
                    <>
                      <Text numberOfLines={1} className="text-[12px] font-medium text-ink-900">{row.lastPayment.amount}</Text>
                      <Text numberOfLines={1} className="mt-0.5 text-[11px] text-ink-500">{row.lastPayment.date} · {row.lastPayment.mode}</Text>
                    </>
                  ) : (
                    <Text className="text-[12px] text-ink-400">No payment yet</Text>
                  )}
                </Cell>
                <Cell flex={1} right>
                  <View className="flex-row items-center justify-end gap-1.5">
                    {row.dueNow > 0 ? (
                      <RowAction
                        icon="logo-whatsapp"
                        color="#16a34a"
                        label={`Send fee reminder to ${row.person.name}'s parent on WhatsApp`}
                        disabled={!whatsAppDigits(row.person.parentPhone) || remindingId === row.person.id}
                        onPress={() => void remindOnWhatsApp(row)}
                      />
                    ) : null}
                    <RowAction
                      icon="call-outline"
                      color="#1F45C7"
                      label={`Call ${row.person.name}'s parent`}
                      disabled={!whatsAppDigits(row.person.parentPhone)}
                      onPress={() => void Linking.openURL(`tel:+${whatsAppDigits(row.person.parentPhone)}`)}
                    />
                    <Ionicons name="chevron-forward" size={16} color="#94a3b8" />
                  </View>
                </Cell>
              </Pressable>
            );
          })}
    </View>
  );

  const historyTable = (
    <View className="w-full">
      <View className="flex-row border-b border-ink-200" style={stickyHead}>
        <Head label="Time" flex={1.3} />
        <Head label="Adm no." flex={1} />
        <Head label="Student" flex={1.6} />
        <Head label="Class" flex={0.8} />
        <Head label="Fee" flex={1.9} />
        <Head label="Amount" flex={1} right />
        <Head label="Mode" flex={0.9} />
        <Head label="Documents" flex={1.7} />
      </View>
      {reportEvents.map((row) => {
        const when = clockLabel(row.paidAt);
        return (
          <View key={row.key} className="flex-row border-b border-ink-50 bg-white hover:bg-ink-50" style={{ minHeight: 56 }}>
            <Cell flex={1.3}>
              <Text numberOfLines={1} className="text-[13px] leading-5 text-ink-900">
                {when.day}
                {when.time ? `, ${when.time}` : ""}
              </Text>
            </Cell>
            <Cell flex={1}>{row.admissionNo || "—"}</Cell>
            <Cell flex={1.6}>
              <Text numberOfLines={1} className="text-[13px] font-medium leading-5 text-ink-900">
                {row.studentName}
              </Text>
            </Cell>
            <Cell flex={0.8}>{row.classLabel}</Cell>
            <Cell flex={1.9}>{row.fee}</Cell>
            <Cell flex={1} right>
              {row.amount}
            </Cell>
            <Cell flex={0.9}>{row.mode}</Cell>
            <Cell flex={1.7}>
              <View className="flex-row flex-wrap gap-1.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open invoice for ${row.studentName}`}
                  onPress={() => {
                    void openDueFeeDocument({ id: row.invoiceId, invoiceUrl: row.invoiceUrl, receiptUrl: row.receiptUrl }, false);
                  }}
                  className="flex-row items-center gap-1 rounded-md bg-indigo-50 px-2 py-1"
                >
                  <Ionicons name="document-text-outline" size={13} color="#4338ca" />
                  <Text className="text-[11px] font-semibold text-indigo-800">Invoice</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open receipt for ${row.studentName}`}
                  onPress={() => {
                    void openDueFeeDocument({ id: row.invoiceId, invoiceUrl: row.invoiceUrl, receiptUrl: row.receiptUrl }, true);
                  }}
                  className="flex-row items-center gap-1 rounded-md bg-emerald-50 px-2 py-1"
                >
                  <Ionicons name="receipt-outline" size={13} color="#047857" />
                  <Text className="text-[11px] font-semibold text-emerald-800">Receipt</Text>
                </Pressable>
                {row.proofPath ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`Open attachment for ${row.studentName}`}
                    onPress={() => void openAttachment(row.proofPath)}
                    className="flex-row items-center gap-1 rounded-md bg-slate-100 px-2 py-1"
                  >
                    <Ionicons name="attach" size={13} color="#1F45C7" />
                    <Text className="text-[11px] font-semibold text-[#1F45C7] underline">Attachment</Text>
                  </Pressable>
                ) : null}
              </View>
            </Cell>
          </View>
        );
      })}
      {!reportEvents.length ? (
        <View className="px-3 py-8">
          <Text className="text-sm text-ink-600">No payments match these filters.</Text>
        </View>
      ) : null}
    </View>
  );

  const selectedOpen = selectedDueStudent ? unpaidInvoices(selectedDueStudent) : [];
  const selectedMonths = selectedDueStudent ? studentMonths(selectedDueStudent) : [];
  const selectedDue = selectedOpen.reduce((sum, inv) => sum + invoiceDueParts(inv).dueNow, 0);
  const selectedLate = selectedOpen.reduce((sum, inv) => sum + invoiceDueParts(inv).late, 0);
  const selectedStructure = (() => {
    if (!selectedDueStudent) return { name: "Monthly fee", lines: [] as { label: string; amount: number }[] };
    const classTpls = templates
      .filter((row) => row.classId === selectedDueStudent.classId && (!currentSession || row.sessionId === currentSession.id || !row.sessionId))
      .sort((a, b) => (b.startsPeriod || "").localeCompare(a.startsPeriod || ""));
    const tpl = classTpls[0];
    const classLines = (tpl?.lines || [])
      .filter((line) => line.scope !== "ADD_ON" && Number(line.amount) > 0)
      .map((line) => ({ label: line.label, amount: Number(line.amount) || 0 }));
    const addOns = (selectedDueStudent.feeAddOns || []).map((row) => ({ label: row.label, amount: row.amount }));
    return { name: tpl?.name || "Monthly fee", lines: [...classLines, ...addOns] };
  })();
  const breakdown = dueBreakdown(selectedOpen, selectedStructure.lines);

  function BreakdownRow({ label, rate, months, total, tone }: { label: string; rate: number; months: number; total: number; tone?: "late" }) {
    const color = tone === "late" ? "text-amber-900" : "text-ink-900";
    return (
      <View className="flex-row border-b border-ink-50" style={{ minHeight: 44 }}>
        <Cell flex={1.5}>
          <Text className={`text-[13px] leading-5 ${color}`}>{label}</Text>
        </Cell>
        <Cell flex={1} right>
          {inr(rate)}
        </Cell>
        <Cell flex={0.8} right>
          {String(months)}
        </Cell>
        <Cell flex={1.1} right>
          <Text className={`text-[13px] font-semibold leading-5 ${color}`}>{inr(total)}</Text>
        </Cell>
      </View>
    );
  }

  /** Receipts that paid this invoice, newest first. One receipt can also cover other months. */
  function ReceiptLines({ inv, inset }: { inv: Invoice; inset?: boolean }) {
    return (
      <InvoiceReceipts
        payments={inv.payments}
        canCancel={collect}
        className={inset ? "px-3 pb-3 pl-[34px]" : "mt-1.5"}
        onChanged={async (message) => {
          toast.show(message);
          await reload();
        }}
      />
    );
  }

  function MonthRow({ inv }: { inv: Invoice }) {
    const parts = invoiceDueParts(inv);
    const paid = inv.status === "paid" || parts.dueNow <= 0;
    const latestPay = [...(inv.payments ?? [])].sort((a, b) => String(b.paidAt || "").localeCompare(String(a.paidAt || "")))[0];
    const when = clockLabel(latestPay?.paidAt);
    return (
      <View className="border-b border-ink-50 py-2">
        <View className="flex-row items-start justify-between gap-2">
          <View className="min-w-0 flex-1">
            <Text numberOfLines={1} className="text-[13px] font-medium leading-5 text-ink-900">
              {shortMonth(inv.period, inv.title)}
            </Text>
            <Text numberOfLines={1} className="mt-0.5 text-[11px] leading-4 text-ink-600">
              {paid
                ? `${when.day !== "—" ? when.day : "Paid"} · ${inv.paid || inv.amount}`
                : `Due ${compactInr(parts.dueNow)}${parts.late ? ` · Late ${compactInr(parts.late)}` : ""}`}
            </Text>
          </View>
          <Text className={`text-[13px] font-semibold leading-5 ${paid ? "text-green-700" : "text-amber-900"}`}>
            {paid ? "Paid" : compactInr(parts.dueNow)}
          </Text>
        </View>
        <View className="mt-2 flex-row flex-wrap gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Invoice ${shortMonth(inv.period, inv.title)}`}
            onPress={() => void openDueFeeDocument(inv, false)}
            className="flex-row items-center gap-1 rounded-md bg-indigo-50 px-2.5 py-1"
          >
            <Ionicons name="document-text-outline" size={14} color="#4338ca" />
            <Text className="text-xs font-semibold text-indigo-800">Invoice</Text>
          </Pressable>
          {paid ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Receipt ${shortMonth(inv.period, inv.title)}`}
              onPress={() => void openDueFeeDocument(inv, true)}
              className="flex-row items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1"
            >
              <Ionicons name="receipt-outline" size={14} color="#047857" />
              <Text className="text-xs font-semibold text-emerald-800">Receipt</Text>
            </Pressable>
          ) : null}
        </View>
        <ReceiptLines inv={inv} />
      </View>
    );
  }

  const parentDigits = (() => {
    const d = String(selectedDueStudent?.parentPhone || "").replace(/\D/g, "");
    if (d.length === 10) return `91${d}`;
    if (d.length === 12 && d.startsWith("91")) return d;
    if (d.length === 11 && d.startsWith("0")) return `91${d.slice(1)}`;
    return "";
  })();
  const chargeList = selectedDueStudent
    ? [
        ...(breakdown.chargeRows.length
          ? breakdown.chargeRows
          : selectedStructure.lines.map((line) => ({ label: line.label, rate: line.amount, months: 1, total: line.amount }))
        ).map((row) => ({ ...row, late: false })),
        ...breakdown.lateRows.map((row) => ({ ...row, late: true })),
      ]
    : [];
  const openRange = breakdown.exactRange ? breakdown.exactRange : breakdown.monthLabels.length
    ? breakdown.monthLabels.length === 1
      ? breakdown.monthLabels[0]
      : `${breakdown.monthLabels[0]} – ${breakdown.monthLabels[breakdown.monthLabels.length - 1]}`
    : "";

  const upcomingMonths = (() => {
    if (!selectedDueStudent) return [] as { period: string; amount: number; due: string }[];
    const tpl = templates
      .filter((row) => row.classId === selectedDueStudent.classId && (!currentSession || row.sessionId === currentSession.id || !row.sessionId))
      .sort((a, b) => (b.startsPeriod || "").localeCompare(a.startsPeriod || ""))[0];
    if (!tpl?.endsPeriod) return [];
    const monthly = selectedStructure.lines.reduce((sum, line) => sum + line.amount, 0);
    if (monthly <= 0) return [];
    const periods = selectedMonths.map((inv) => inv.period).filter((v): v is string => Boolean(v && /^\d{4}-\d{2}$/.test(v))).sort();
    let cursor = periods.length ? nextPeriod(periods[periods.length - 1]) : tpl.startsPeriod || currentFeePeriod();
    const out: { period: string; amount: number; due: string }[] = [];
    while (cursor <= tpl.endsPeriod && out.length < 12) {
      const [y, m] = cursor.split("-").map(Number);
      out.push({
        period: cursor,
        amount: monthly,
        due: new Date(y, m - 1, tpl.dueDay || 10).toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      });
      cursor = nextPeriod(cursor);
    }
    return out;
  })();
  const sessionBilled = moneyNumber(selectedDueStudent?.billed);
  const sessionPaid = moneyNumber(selectedDueStudent?.paid);
  const sessionAhead = upcomingMonths.reduce((sum, row) => sum + row.amount, 0);
  const lastPay = selectedDueStudent ? lastPaymentOf(selectedDueStudent) : null;
  const firstDue = (() => {
    const MON: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const parse = (raw: string) => {
      const text = raw.trim();
      const named = /^(\d{1,2})\s+([A-Za-z]{3})\w*,?\s+(\d{4})$/.exec(text);
      if (named && MON[named[2].toLowerCase()] !== undefined) return new Date(Number(named[3]), MON[named[2].toLowerCase()], Number(named[1]));
      const slash = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
      if (slash) return new Date(Number(slash[3]), Number(slash[2]) - 1, Number(slash[1]));
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
      if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      return null;
    };
    const dates = selectedOpen
      .map((inv) => parse(String(inv.due || "")))
      .filter((d): d is Date => Boolean(d && !Number.isNaN(d.getTime())))
      .sort((a, b) => a.getTime() - b.getTime());
    return dates[0] ?? null;
  })();
  const daysLate = firstDue ? Math.floor((new Date().setHours(0, 0, 0, 0) - firstDue.getTime()) / 86400000) : 0;
  const isOverdue = selectedDue > 0 && (daysLate > 0 || selectedOpen.some((inv) => inv.status === "overdue"));
  const dueLabel = firstDue ? firstDue.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "";
  const paidShare = sessionBilled > 0 ? Math.min(1, sessionPaid / sessionBilled) : 0;

  /** Re-send a paid month's receipt link (with receipt no. and UTR) to the parent. */
  async function reshareReceipt(inv: (typeof selectedMonths)[number], via: "whatsapp" | "share") {
    if (!selectedDueStudent) return;
    const latest = [...(inv.payments ?? [])].sort((a, b) => String(b.paidAt || "").localeCompare(String(a.paidAt || "")))[0];
    const ref = latest?.receiptNo || String(latest?.reference || "").split(":")[0];
    try {
      const url = latest?.receiptUrl || (await receiptPdfUrl(token, [inv.id]));
      const text = receiptMessage({
        studentName: selectedDueStudent.name,
        amount: latest?.receiptUrl ? inr(latest.receiptTotal || latest.amountValue || 0) : String(inv.paid || inv.amount),
        range: shortMonth(inv.period, inv.title),
        method: latest ? paymentMethodLabel(latest.method) : undefined,
        when: latest?.paidAt ? new Date(latest.paidAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : undefined,
        receiptNo: ref.toUpperCase() || undefined,
        url,
      });
      if (via === "whatsapp" && parentDigits) await sendReceiptOnWhatsApp(parentDigits, text);
      else if ((await shareReceiptPdf(url, `Receipt-${(ref || inv.id.slice(-8)).replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`, text)) === "copied") toast.show("Receipt link copied.");
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not share the receipt.");
    }
  }

  const phoneDuePanel = selectedDueStudent ? (
    <View className="min-h-0 flex-1 bg-white">
      <View className="flex-row items-center border-b border-ink-100 px-2 py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to fees"
          hitSlop={8}
          onPress={() => {
            setSelectedDueStudentId("");
            setIncludedOpen(false);
          }}
          className="flex-row items-center px-1 py-1"
        >
          <Ionicons name="chevron-back" size={22} color="#1F45C7" />
          <Text className="text-[15px] font-medium text-[#1F45C7]">Fees</Text>
        </Pressable>
      </View>
      <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 24 }}>
        <View className="flex-row items-center gap-3 px-4 pt-4">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${selectedDueStudent.name}'s profile`}
            onPress={() => router.push({ pathname: "/people", params: { student: selectedDueStudent.id } } as never)}
            className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
          >
            <View className="h-12 w-12 items-center justify-center rounded-full bg-[#EEF3FF]">
              <Text className="text-base font-semibold text-[#1F45C7]">
                {selectedDueStudent.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part[0])
                  .join("")
                  .toUpperCase()}
              </Text>
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-lg font-bold text-ink-900" numberOfLines={1}>
                {selectedDueStudent.name}
              </Text>
              <Text className="mt-0.5 text-[13px] text-ink-500" numberOfLines={1}>
                {selectedDueStudent.classLabel}
                {selectedDueStudent.admissionNo ? ` · ${selectedDueStudent.admissionNo}` : ""}
              </Text>
              {selectedDueStudent.parent ? (
                <Text className="text-[13px] text-ink-500" numberOfLines={1}>
                  Parent · <Text className="font-medium text-ink-700">{selectedDueStudent.parent}</Text>
                </Text>
              ) : null}
            </View>
          </Pressable>
          {parentDigits ? (
            <View className="flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Call parent"
                hitSlop={4}
                onPress={() => void Linking.openURL(`tel:+${parentDigits}`)}
                className="h-10 w-10 items-center justify-center rounded-full border border-ink-100 bg-white active:opacity-70"
              >
                <Ionicons name="call-outline" size={18} color="#334155" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="WhatsApp parent"
                hitSlop={4}
                onPress={() => void Linking.openURL(`https://wa.me/${parentDigits}`)}
                className="h-10 w-10 items-center justify-center rounded-full border border-ink-100 bg-white active:opacity-70"
              >
                <Ionicons name="logo-whatsapp" size={19} color="#16a34a" />
              </Pressable>
            </View>
          ) : null}
        </View>

        <View
          className={`mx-4 mt-4 rounded-2xl border px-4 py-4 ${
            !selectedDue ? "border-green-100 bg-green-50" : isOverdue ? "border-red-100 bg-red-50" : "border-amber-100 bg-amber-50"
          }`}
        >
          {selectedDue ? (
            <>
              <View className="flex-row items-center gap-2">
                <View className={`h-2 w-2 rounded-full ${isOverdue ? "bg-red-500" : "bg-amber-500"}`} />
                <Text className={`text-[13px] font-semibold ${isOverdue ? "text-red-700" : "text-amber-800"}`}>
                  {isOverdue ? (daysLate > 0 ? `Overdue · ${daysLate} ${daysLate === 1 ? "day" : "days"} late` : "Overdue") : "Due now"}
                </Text>
              </View>
              <Text className="mt-1 text-[36px] font-bold leading-[42px] text-ink-900">{inr(selectedDue)}</Text>
              <Text className="mt-0.5 text-[13px] text-ink-600">
                {[openRange, dueLabel ? `due ${dueLabel}` : "", selectedLate ? `includes ${inr(selectedLate)} late fee` : ""].filter(Boolean).join(" · ")}
              </Text>
            </>
          ) : (
            <View className="flex-row items-center gap-2">
              <Ionicons name="checkmark-circle" size={22} color="#15803d" />
              <Text className="text-base font-semibold text-green-800">All paid</Text>
            </View>
          )}
          {chargeList.length && selectedDue ? (
            <>
              <Pressable
                accessibilityRole="button"
                onPress={() => setIncludedOpen((v) => !v)}
                className="mt-3 flex-row items-center gap-1 self-start"
              >
                <Text className="text-[13px] font-semibold text-[#1F45C7]">What's included</Text>
                <Ionicons name={includedOpen ? "chevron-up" : "chevron-down"} size={14} color="#1F45C7" />
              </Pressable>
              {includedOpen ? (
                <View className={`mt-2 gap-1.5 border-t pt-2 ${isOverdue ? "border-red-100" : "border-amber-100"}`}>
                  {chargeList.map((row) => (
                    <View key={`${row.label}-${row.rate}-${row.late}`} className="flex-row justify-between gap-3">
                      <Text className={`text-sm ${row.late ? "text-amber-800" : "text-ink-700"}`}>
                        {row.label}
                        {row.months > 1 ? ` × ${row.months}` : ""}
                      </Text>
                      <Text className={`text-sm font-medium ${row.late ? "text-amber-800" : "text-ink-900"}`}>{inr(row.total)}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          ) : null}
        </View>

        <View className="mx-4 mt-3 rounded-2xl border border-ink-100 px-3.5 py-3">
          <View className="flex-row items-baseline justify-between gap-3">
            <Text className="text-[15px] text-ink-700">
              <Text className="font-semibold text-green-700">{compactInr(sessionPaid)}</Text> paid of {compactInr(sessionBilled)} billed
            </Text>
            {sessionAhead > 0 ? <Text className="text-[13px] text-ink-500">+{compactInr(sessionAhead)} to bill</Text> : null}
          </View>
          <View className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-100">
            <View className="h-full rounded-full bg-green-500" style={{ width: `${Math.round(paidShare * 100)}%` }} />
          </View>
          <Text className="mt-2 text-[13px] text-ink-500">
            {lastPay ? `Last paid ${lastPay.amount} on ${lastPay.date} · ${lastPay.mode}` : "No payment yet this session"}
          </Text>
        </View>

        <Text className="mx-4 mb-2 mt-5 text-[12px] font-semibold uppercase tracking-wide text-ink-500">This session</Text>
        <View className="mx-4 overflow-hidden rounded-xl border border-ink-100">
          {selectedMonths.map((inv, i) => {
            const parts = invoiceDueParts(inv);
            const paid = inv.status === "paid" || parts.dueNow <= 0;
            const overdue = !paid && inv.status === "overdue";
            const latestPay = [...(inv.payments ?? [])].sort((a, b) => String(b.paidAt || "").localeCompare(String(a.paidAt || "")))[0];
            const when = clockLabel(latestPay?.paidAt);
            const partPaid = !paid && (inv.payments ?? []).length > 0;
            return (
              <View key={inv.id} className={i ? "border-t border-ink-100" : ""}>
              <View className="flex-row items-center gap-3 px-3 py-3">
                <View className={`h-2.5 w-2.5 rounded-full ${paid ? "bg-green-500" : overdue ? "bg-red-500" : "bg-amber-400"}`} />
                <View className="min-w-0 flex-1">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-sm font-semibold text-ink-900">{shortMonth(inv.period, inv.title)}</Text>
                    <Text
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        paid ? "bg-green-50 text-green-700" : overdue ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {paid ? "Paid" : partPaid ? "Part paid" : overdue ? "Overdue" : "Due"}
                    </Text>
                  </View>
                  <Text className="mt-0.5 text-xs text-ink-500" numberOfLines={1}>
                    {paid
                      ? `${when.day !== "—" ? when.day : "Paid"}${latestPay ? ` · ${paymentMethodLabel(latestPay.method)}` : ""}`
                      : parts.late
                        ? `includes ${inr(parts.late)} late`
                        : "Not paid yet"}
                  </Text>
                </View>
                <View className="items-end">
                  <Text className={`text-sm font-semibold ${paid ? "text-green-700" : "text-ink-900"}`}>
                    {paid ? inv.paid || inv.amount : inr(parts.dueNow)}
                  </Text>
                  <View className="mt-0.5 flex-row items-center gap-3">
                    {paid ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={parentDigits ? "Send receipt on WhatsApp" : "Share receipt link"}
                        hitSlop={8}
                        onPress={() => void reshareReceipt(inv, parentDigits ? "whatsapp" : "share")}
                      >
                        <Ionicons name={parentDigits ? "logo-whatsapp" : "share-outline"} size={15} color={parentDigits ? "#16a34a" : "#1F45C7"} />
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={6}
                      onPress={() => void openDueFeeDocument(inv, paid)}
                    >
                      <Text className="text-xs font-medium text-[#1F45C7]">{paid ? "Receipt" : "Invoice"}</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
              <ReceiptLines inv={inv} inset />
              </View>
            );
          })}
          {upcomingMonths.map((row, i) => (
            <View
              key={row.period}
              className={`flex-row items-center gap-3 px-3 py-3 ${selectedMonths.length || i ? "border-t border-ink-100" : ""}`}
            >
              <View className="h-2.5 w-2.5 rounded-full border border-ink-300 bg-white" />
              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-2">
                  <Text className="text-sm font-medium text-ink-500">{shortMonth(row.period)}</Text>
                  <Text className="rounded-full bg-ink-50 px-2 py-0.5 text-[11px] font-semibold text-ink-500">Upcoming</Text>
                </View>
                <Text className="mt-0.5 text-xs text-ink-400">Due {row.due}</Text>
              </View>
              <Text className="text-sm font-medium text-ink-400">{inr(row.amount)}</Text>
            </View>
          ))}
          {!selectedMonths.length && !upcomingMonths.length ? <Text className="px-3 py-4 text-sm text-ink-600">No fee months yet.</Text> : null}
        </View>
      </ScrollView>
      {collect && selectedDue > 0 ? (
        <View className="border-t border-ink-100 bg-white px-4 pb-3 pt-3">
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setPayStartMethod("CASH");
              setPayDueStudentId(selectedDueStudent.id);
            }}
            className="h-12 flex-row items-center justify-center gap-2 rounded-xl bg-[#1F45C7] active:opacity-80"
          >
            <Ionicons name="cash-outline" size={18} color="#fff" />
            <Text className="text-[15px] font-semibold text-white">Collect {inr(selectedDue)}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  ) : null;

  const dueStudentPanel = selectedDueStudent ? (
    <ScrollView className="min-h-0 flex-1 bg-white" contentContainerStyle={{ paddingBottom: 28 }}>
      <View className="border-b border-ink-100 px-4 py-4 sm:px-5">
        <View className="flex-row items-start justify-between gap-3">
          <View className="min-w-0 flex-1" style={{ flexShrink: 1 }}>
            <Text className="text-lg font-semibold leading-6 text-ink-900" numberOfLines={2}>
              {selectedDueStudent.name}
            </Text>
            <Text className="mt-1 text-sm leading-5 text-ink-600" numberOfLines={1}>
              {selectedDueStudent.classLabel} · {selectedDueStudent.admissionNo}
            </Text>
            <Text className="mt-0.5 text-sm leading-5 text-ink-700" numberOfLines={1}>
              Parent · {selectedDueStudent.parent || "—"}
            </Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close student" onPress={() => setSelectedDueStudentId("")} className="h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-50">
            <Ionicons name="close" size={18} color="#dc2626" />
          </Pressable>
        </View>
        {breakdown.monthLabels.length ? (
          <View className="mt-3 flex-row flex-wrap items-center gap-1.5">
            <Text className="text-sm leading-5 text-ink-600">Open months</Text>
            {breakdown.monthLabels.map((label) => (
              <View key={label} className="rounded-full bg-ink-50 px-2.5 py-1">
                <Text className="text-xs font-semibold text-ink-800">{label}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <View className="mt-3 flex-row gap-2">
          <View className="min-w-0 flex-1 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2.5">
            <Text className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">Due now</Text>
            <Text className="mt-0.5 text-base font-semibold text-amber-950" numberOfLines={1}>
              {selectedDue ? inr(selectedDue) : "No dues"}
            </Text>
            <Text className="mt-0.5 text-[11px] leading-4 text-ink-600" numberOfLines={1}>
              {breakdown.months ? `${timesLabel(breakdown.months)} open` : "Settled"}
            </Text>
          </View>
          <View className="min-w-0 flex-1 rounded-lg border border-ink-100 bg-ink-50 px-3 py-2.5">
            <Text className="text-[10px] font-semibold uppercase tracking-wide text-ink-500">Late fine</Text>
            <Text className="mt-0.5 text-base font-semibold text-ink-900" numberOfLines={1}>
              {selectedLate ? inr(selectedLate) : "—"}
            </Text>
            <Text className="mt-0.5 text-[11px] leading-4 text-ink-600" numberOfLines={1}>
              {selectedLate ? "In due now" : "None"}
            </Text>
          </View>
        </View>
        <View className="mt-3 flex-row flex-wrap gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${selectedDueStudent.name} profile`}
            onPress={() => router.push({ pathname: "/people", params: { student: selectedDueStudent.id } } as never)}
            className="h-10 min-w-[96px] flex-1 flex-row items-center justify-center gap-1.5 rounded-md border border-sky-200 bg-sky-50"
          >
            <Ionicons name="person-outline" size={16} color="#0369a1" />
            <Text className="text-sm font-semibold text-sky-800">Student</Text>
          </Pressable>
          {selectedOpen[0] || selectedMonths[0] ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open invoice"
              onPress={() => void openDueFeeDocument(selectedOpen[0] || selectedMonths[0], false)}
              className="h-10 min-w-[96px] flex-1 flex-row items-center justify-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50"
            >
              <Ionicons name="document-text-outline" size={16} color="#4338ca" />
              <Text className="text-sm font-semibold text-indigo-800">Invoice</Text>
            </Pressable>
          ) : null}
          {collect && selectedDue > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setPayDueStudentId(selectedDueStudent.id)}
              className="h-10 min-w-[140px] flex-[1.2] flex-row items-center justify-center gap-1.5 rounded-md bg-blue-600"
            >
              <Ionicons name="cash-outline" size={16} color="#fff" />
              <Text className="text-sm font-semibold text-white">Collect payment</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View className="border-b border-ink-100 px-4 py-4 sm:px-5">
        {selectedStructure.lines.length || breakdown.chargeRows.length ? (
          compact ? (
            <View className="overflow-hidden rounded-lg border border-ink-100 bg-white">
              {(breakdown.chargeRows.length ? breakdown.chargeRows : selectedStructure.lines.map((line) => ({ label: line.label, rate: line.amount, months: 1, total: line.amount }))).map((row) => (
                <View key={`${row.label}-${row.rate}`} className="flex-row items-start justify-between gap-3 border-b border-ink-50 px-3 py-2.5">
                  <View className="min-w-0 flex-1" style={{ flexShrink: 1 }}>
                    <Text className="text-sm text-ink-900">{row.label}</Text>
                    <Text className="mt-0.5 text-xs text-ink-600">
                      {inr(row.rate)} × {row.months} month{row.months === 1 ? "" : "s"}
                    </Text>
                  </View>
                  <Text className="text-sm font-semibold text-ink-900">{inr(row.total)}</Text>
                </View>
              ))}
              {breakdown.lateRows.map((row) => (
                <View key={`${row.label}-${row.rate}`} className="flex-row items-start justify-between gap-3 border-b border-ink-50 px-3 py-2.5">
                  <View className="min-w-0 flex-1" style={{ flexShrink: 1 }}>
                    <Text className="text-sm text-amber-900">{row.label}</Text>
                    <Text className="mt-0.5 text-xs text-ink-600">
                      {inr(row.rate)} × {row.months}
                    </Text>
                  </View>
                  <Text className="text-sm font-semibold text-amber-900">{inr(row.total)}</Text>
                </View>
              ))}
              <View className="flex-row items-center justify-between bg-ink-50 px-3 py-3">
                <Text className="text-sm font-semibold text-ink-900">Total due</Text>
                <Text className="text-sm font-semibold text-ink-900">{inr(selectedDue || breakdown.total)}</Text>
              </View>
            </View>
          ) : (
          <View className="overflow-hidden rounded-lg border border-ink-100 bg-white">
            <View className="flex-row border-b border-ink-200 bg-ink-50">
              <Head label="Particular" flex={1.5} />
              <Head label="Rate" flex={1} right />
              <Head label="Months" flex={0.8} right />
              <Head label="Amount" flex={1.1} right />
            </View>
            {breakdown.chargeRows.length
              ? breakdown.chargeRows.map((row) => (
                  <BreakdownRow key={`${row.label}-${row.rate}`} label={row.label} rate={row.rate} months={row.months} total={row.total} />
                ))
              : selectedStructure.lines.map((line) => (
                  <BreakdownRow key={line.label} label={line.label} rate={line.amount} months={1} total={line.amount} />
                ))}
            {breakdown.lateRows.map((row) => (
              <BreakdownRow key={`${row.label}-${row.rate}`} label={row.label} rate={row.rate} months={row.months} total={row.total} tone="late" />
            ))}
            <View className="flex-row bg-ink-50" style={{ minHeight: 48 }}>
              <Cell flex={1.5}>
                <Text className="text-sm font-semibold text-ink-900">Total due</Text>
              </Cell>
              <Cell flex={1} right>
                {""}
              </Cell>
              <Cell flex={0.8} right>
                {""}
              </Cell>
              <Cell flex={1.1} right>
                <Text className="text-sm font-semibold text-ink-900">{inr(selectedDue || breakdown.total)}</Text>
              </Cell>
            </View>
          </View>
          )
        ) : (
          <Text className="mt-2 text-sm leading-5 text-ink-600">No fee structure on this class yet.</Text>
        )}
      </View>

      <View className="px-4 pt-4 sm:px-5">
        <Text className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Fee history</Text>
        {selectedMonths.map((inv) => (
          <MonthRow key={inv.id} inv={inv} />
        ))}
        {!selectedMonths.length ? <Text className="py-2 text-sm text-ink-600">No fee months yet.</Text> : null}
      </View>
    </ScrollView>
  ) : null;

  const setupTabs = (
    <View className={compact ? "mb-3 flex-row gap-2" : "mb-3 flex-row flex-wrap gap-1.5 self-start"}>
      {(
        [
          ["class", "Class Fees"],
          ["other", "Add-ons"],
          ["late", "Settings"],
        ] as const
      ).map(([id, label]) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          onPress={() => setSetupPane(id)}
          className={
            compact
              ? `rounded-full border px-3.5 py-1.5 ${setupPane === id ? "border-[#1F45C7] bg-[#EEF3FF]" : "border-ink-200 bg-white"}`
              : `rounded-full px-3.5 py-1.5 ${setupPane === id ? "bg-ink-900" : "bg-white"}`
          }
        >
          <Text
            className={`text-[13px] font-semibold ${
              compact ? (setupPane === id ? "text-[#1F45C7]" : "text-ink-700") : setupPane === id ? "text-white" : "text-ink-700"
            }`}
          >
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );

  const catalogTable = () => {
    const rows = otherItems;
    return (
      <View className="overflow-hidden rounded-md border border-ink-100 bg-white">
        <View className="flex-row items-center justify-between border-b border-ink-100 px-3 py-2.5">
          <View>
            <Text className="text-sm font-semibold text-ink-900">Universal add-ons</Text>
            <Text className="mt-0.5 text-xs text-ink-600">Optional monthly charges available across the school.</Text>
          </View>
          {configure ? (
            <Button
              variant="ghost"
              onPress={() => {
                setCatalogId("");
                setCatalogLabel("");
                setCatalogAmount("");
                setCatalogActive(true);
                setCatalogOpen(true);
              }}
            >
              + Add add-on
            </Button>
          ) : null}
        </View>
        <View className="flex-row border-b border-ink-200 px-3">
          <Head label="Add-on" flex={2} />
          <Head label="Monthly fee" flex={1} right />
          <Head label="Status" flex={0.8} />
        </View>
        {rows.map((item) => (
          <Pressable
            key={item.id}
            disabled={!configure}
            onPress={() => {
              setCatalogId(item.id);
              setCatalogLabel(item.label);
              setCatalogAmount(String(item.amount));
              setCatalogActive(item.active);
              setCatalogOpen(true);
            }}
            className="flex-row border-b border-ink-50 px-3 hover:bg-ink-50"
            style={{ minHeight: 48 }}
          >
            <Cell flex={2}>{item.label}</Cell>
            <Cell flex={1} right>
              {inr(item.amount)}
            </Cell>
            <Cell flex={0.8}>
              <Text className={`text-[13px] ${item.active ? "text-green-700" : "text-ink-500"}`}>{item.active ? "Active" : "Inactive"}</Text>
            </Cell>
          </Pressable>
        ))}
        {!rows.length ? (
          <View className="px-3 py-6">
            <Text className="text-sm text-ink-600">No universal add-ons yet. Add Computer, Activity, Library, and similar optional charges.</Text>
          </View>
        ) : null}
      </View>
    );
  };

  const setupBody =
    setupPane === "academic" ? (
      <View className="overflow-hidden rounded-md border border-ink-100 bg-white p-4">
        <View className="flex-row flex-wrap items-start justify-between gap-6">
          <View className="min-w-[280px] flex-1 gap-3">
            <Text className="text-sm font-semibold text-ink-900">Academic</Text>
            <Text className="text-xs leading-5 text-ink-600">Session dates, monthly due day, and one-time admission fee.</Text>
            <View className="max-w-[240px]">
              <Select
                label="Academic session"
                value={sessionYearId(sessionStart, sessionEnd)}
                options={SESSION_YEAR_OPTIONS}
                placeholder="Pick session"
                onChange={(id) => {
                  const next = datesForSessionYear(id, sessionStart, sessionEnd);
                  setSessionStart(next.startsOn);
                  setSessionEnd(next.endsOn);
                }}
              />
            </View>
            <View className="flex-row flex-wrap gap-3">
              <View className="min-w-[200px] flex-1">
                <Field label="Starts">
                  <DateField value={sessionStart} onChange={setSessionStart} />
                </Field>
              </View>
              <View className="min-w-[200px] flex-1">
                <Field label="Ends">
                  <DateField value={sessionEnd} onChange={setSessionEnd} />
                </Field>
              </View>
            </View>
            {configure ? (
              <View className="items-start">
                <Button onPress={() => void saveAcademicSession()}>Save session</Button>
              </View>
            ) : null}
          </View>
          <View className="gap-2 self-start" style={{ width: 168, flexShrink: 0 }}>
            <Field label="Due day" hint="1–28 each month">
              <Input
                keyboardType="number-pad"
                value={String(sessionDueDay)}
                onChangeText={(value) => setSessionDueDay(Math.min(28, Math.max(1, Math.round(Number(value) || 1))))}
              />
            </Field>
            <Text className="text-[11px] leading-4 text-ink-600">Invoices are due on the {ordinalDay(sessionDueDay)}.</Text>
            {configure ? (
              <View className="self-start">
                <Button onPress={() => void saveSessionDueDay()}>Save due day</Button>
              </View>
            ) : null}
          </View>
        </View>
        <View className="mt-5 border-t border-ink-100 pt-4">
          <Text className="text-sm font-semibold text-ink-900">Admission fee</Text>
          <Text className="mt-1 text-xs leading-5 text-ink-600">
            One-time charge at the start of the academic session. Pick a class card, then set that class’s admission fee. This is not a monthly class fee.
          </Text>
          {classRows.length ? (
            <View className="mt-3 flex-row flex-wrap gap-2">
              {classRows.map((row) => {
                const selected = admissionClassId === row.klass.id;
                const total = admissionByClass.get(row.klass.id) || 0;
                return (
                  <Pressable
                    key={row.klass.id}
                    accessibilityRole="button"
                    onPress={() => setAdmissionClassId(row.klass.id)}
                    className={`min-w-[140px] flex-1 rounded-md border px-3 py-3 ${selected ? "border-clay-500 bg-blue-50" : "border-ink-200 bg-white"}`}
                    style={{ maxWidth: 220 }}
                  >
                    <Text className={`text-sm font-semibold ${selected ? "text-ink-900" : "text-ink-800"}`}>{row.klass.label}</Text>
                    <Text className="mt-1 text-base font-semibold text-ink-900">{inr(total)}</Text>
                    <Text className="mt-0.5 text-[11px] text-ink-600">One-time</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Text className="mt-3 text-sm text-ink-600">Add classes in Settings first, then set each class’s one-time admission fee here.</Text>
          )}
          <View className="mt-4 gap-2">
            <View className="flex-row px-1">
              <Text className="flex-1 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Charge</Text>
              <Text className="w-32 text-right text-[11px] font-semibold uppercase tracking-wide text-ink-500">Amount</Text>
              <View className="w-16" />
            </View>
            {admissionLines.map((line) => (
              <View key={line.id} className="flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <Input
                    placeholder="e.g. Admission fee"
                    value={line.label}
                    onChangeText={(label) => setAdmissionLines((rows) => rows.map((row) => (row.id === line.id ? { ...row, label } : row)))}
                  />
                </View>
                <View className="w-32">
                  <Input
                    keyboardType="number-pad"
                    value={line.amount}
                    onChangeText={(amount) => setAdmissionLines((rows) => rows.map((row) => (row.id === line.id ? { ...row, amount } : row)))}
                  />
                </View>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setAdmissionLines((rows) => (rows.length > 1 ? rows.filter((row) => row.id !== line.id) : rows))}
                  className="w-16 items-center py-2"
                >
                  <Text className="text-xs font-semibold text-red-700">Remove</Text>
                </Pressable>
              </View>
            ))}
            {configure ? (
              <View className="gap-2 pt-1">
                <Pressable onPress={() => setAdmissionLines((rows) => [...rows, newFeeLine("Admission fee", "")])} className="self-start py-1">
                  <Text className="text-xs font-semibold text-blue-700">+ Add charge</Text>
                </Pressable>
                <SuggestionPills
                  options={ADMISSION_SUGGESTIONS}
                  used={admissionLines.map((line) => line.label)}
                  onPick={(label) =>
                    setAdmissionLines((rows) => {
                      if (rows.some((row) => row.label.trim().toLowerCase() === label.toLowerCase())) return rows;
                      const empty = rows.find((row) => !row.label.trim());
                      if (empty) return rows.map((row) => (row.id === empty.id ? { ...row, label } : row));
                      return [...rows, newFeeLine(label)];
                    })
                  }
                />
              </View>
            ) : null}
            <View className="mt-2 flex-row items-center justify-between border-t border-ink-100 pt-3">
              <View>
                <Text className="text-sm font-semibold text-ink-900">Admission total</Text>
                <Text className="mt-0.5 text-xs text-ink-600">
                  Type: One time · {classes.find((row) => row.id === admissionClassId)?.label || "Selected class"}
                </Text>
              </View>
              <Text className="text-sm font-semibold text-ink-900">{inr(admissionTotal)}</Text>
            </View>
            {configure ? (
              <View className="mt-3 flex-row flex-wrap justify-end gap-2">
                <Button variant="ghost" onPress={() => void saveAdmissionFee(true)}>
                  Save for all classes
                </Button>
                <Button onPress={() => void saveAdmissionFee()}>Save</Button>
              </View>
            ) : null}
          </View>
        </View>
      </View>
    ) : setupPane === "class" && width < 768 ? (
      (() => {
        const admissionByClass = new Map<string, number>();
        for (const line of data?.admissionFeeLines || []) {
          if (!line.classId) continue;
          admissionByClass.set(line.classId, (admissionByClass.get(line.classId) || 0) + Math.max(0, Number(line.amount) || 0));
        }
        const missing = classes.filter((klass) => !feeStructures.some((row) => row.classId === klass.id));
        const dueDay = feeStructures[0]?.dueDay || sessionDueDay || 10;
        return (
          <View>
            <View className="mb-2 flex-row items-center justify-between px-1">
              <Text className="text-sm font-semibold text-ink-900">
                Class fees <Text className="font-normal text-ink-600">· due on the {ordinalDay(dueDay)}</Text>
              </Text>
              {configure ? (
                <Pressable onPress={openNewClassFee} className="h-9 flex-row items-center gap-1 rounded-full bg-[#1F45C7] px-3.5">
                  <Ionicons name="add" size={16} color="#FFFFFF" />
                  <Text className="text-[13px] font-semibold text-white">Add</Text>
                </Pressable>
              ) : null}
            </View>
            <View className="overflow-hidden rounded-2xl border border-ink-200 bg-white">
              {feeStructures.map((template, index) => {
                const monthly = (template.lines || [])
                  .filter((line) => line.scope !== "ADD_ON")
                  .reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
                const label = classes.find((row) => row.id === template.classId)?.label || "Class";
                const range = template.startsPeriod && template.endsPeriod ? periodRangeLabel(template.startsPeriod, template.endsPeriod) : "";
                const admission = admissionByClass.get(template.classId) || 0;
                const customName = template.name && template.name !== "Monthly fee" && !template.name.startsWith(`${label} ·`) ? template.name : "";
                return (
                  <Pressable
                    key={template.id}
                    disabled={!configure}
                    onPress={() => openClassFee(template.id, template.classId)}
                    className={`flex-row items-center gap-3 px-4 py-3 active:bg-ink-50 ${index ? "border-t border-ink-100" : ""}`}
                  >
                    <View className="min-w-0 flex-1">
                      <View className="flex-row items-baseline justify-between gap-2">
                        <Text className="text-[15px] font-semibold text-ink-900" numberOfLines={1}>
                          {label}
                          {customName ? <Text className="text-xs font-normal text-ink-600">{`  ${customName}`}</Text> : null}
                        </Text>
                        <Text className="text-[15px] font-semibold text-ink-900">
                          {inr(monthly)}
                          <Text className="text-xs font-normal text-ink-600"> /month</Text>
                        </Text>
                      </View>
                      {range ? (
                        <Text className="mt-0.5 text-xs text-ink-600" numberOfLines={1}>
                          {range}
                          {admission ? ` · + ${inr(admission)} admission` : ""}
                        </Text>
                      ) : (
                        <Text className="mt-0.5 text-xs font-medium text-amber-700">⚠ No period set · tap to fix</Text>
                      )}
                    </View>
                    {configure ? <Ionicons name="chevron-forward" size={16} color="#94A3B8" /> : null}
                  </Pressable>
                );
              })}
              {missing.map((klass, index) => (
                <View
                  key={klass.id}
                  className={`flex-row items-center gap-3 bg-ink-50/60 px-4 py-3 ${feeStructures.length || index ? "border-t border-ink-100" : ""}`}
                >
                  <View className="min-w-0 flex-1">
                    <Text className="text-[15px] font-semibold text-ink-900">{klass.label}</Text>
                    <Text className="mt-0.5 text-xs text-ink-500">No fee set</Text>
                  </View>
                  {configure ? (
                    <Pressable
                      onPress={() => {
                        openNewClassFee();
                        setEditorClassId(klass.id);
                      }}
                      className="h-8 justify-center rounded-full border border-[#1F45C7] px-3"
                    >
                      <Text className="text-xs font-semibold text-[#1F45C7]">Set up</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
              {!feeStructures.length && !missing.length ? (
                <Text className="px-4 py-6 text-sm text-ink-600">Add classes first, then set their fees here.</Text>
              ) : null}
            </View>
          </View>
        );
      })()
    ) : setupPane === "class" ? (
      <View className="overflow-hidden rounded-md border border-ink-100 bg-white">
        <View className="flex-row items-center justify-between gap-3 border-b border-ink-100 px-3 py-3">
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-semibold text-ink-900">Class fees</Text>
            <Text className="mt-0.5 text-xs text-ink-600">Add a new structure whenever the fee changes. Periods for the same class cannot overlap.</Text>
          </View>
          {configure ? <Button onPress={openNewClassFee}>Add class fee</Button> : null}
        </View>
        <View className="flex-row border-b border-ink-200 px-3">
          <Head label="Class" flex={1.2} />
          <Head label="Monthly fee" flex={1} right />
          <Head label="Applies" flex={1.4} />
          <Head label="Due" flex={0.7} />
        </View>
        {feeStructures.map((template) => {
          const monthly = (template.lines || []).filter((line) => line.scope !== "ADD_ON").reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
          return (
          <Pressable
            key={template.id}
            disabled={!configure}
            onPress={() => openClassFee(template.id, template.classId)}
            className="flex-row border-b border-ink-50 px-3"
            style={{ minHeight: 48 }}
          >
            <Cell flex={1.2}>
              <Text className="text-[13px] font-semibold text-ink-900">{classes.find((row) => row.id === template.classId)?.label || "Class"}</Text>
              <Text className="mt-0.5 text-[11px] text-ink-600">{template.name}</Text>
            </Cell>
            <Cell flex={1} right>
              {inr(monthly)}
            </Cell>
            <Cell flex={1.4}>{periodRangeLabel(template.startsPeriod, template.endsPeriod)}</Cell>
            <Cell flex={0.7}>{ordinalDay(template.dueDay || 10)}</Cell>
          </Pressable>
          );
        })}
        {!feeStructures.length ? (
          <View className="px-3 py-6">
            <Text className="text-sm text-ink-600">No class fee structures yet. Add one to start billing a class.</Text>
          </View>
        ) : null}
      </View>
    ) : setupPane === "other" ? (
      catalogTable()
    ) : (
      <View className="gap-4">
      <Card className="p-4">
        <View className="flex-row flex-wrap items-end justify-between gap-4">
          <View className="min-w-[220px] flex-1">
            <Text className="text-sm font-semibold text-ink-900">Monthly due day</Text>
            <Text className="mt-1 text-xs leading-5 text-ink-600">Use a date from 1 to 28 so it works every month, including February.</Text>
          </View>
          <View className="w-32">
            <Field label="Due date">
              <Input
                keyboardType="number-pad"
                value={String(sessionDueDay)}
                onChangeText={(value) => setSessionDueDay(Math.min(28, Math.max(1, Math.round(Number(value) || 1))))}
              />
            </Field>
          </View>
          {configure ? <Button onPress={() => void saveSessionDueDay()}>Save due day</Button> : null}
        </View>
      </Card>
      <Card className="p-4">
        <View className="flex-row items-center justify-between gap-4">
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-semibold text-ink-900">Late fee</Text>
            <Text className="mt-1 text-xs leading-5 text-ink-600">One rule for all new invoices. Existing and paid invoices do not change.</Text>
          </View>
          <Switch on={lateEnabled} disabled={!configure} onPress={() => setLateEnabled((value) => !value)} />
        </View>
        {lateEnabled ? (
          <View className="mt-4 flex-row flex-wrap items-end gap-3 rounded-lg bg-ink-50 p-3">
            <View className="w-44">
              <Select
                label="Schedule"
                value={lateTiming}
                options={[{ id: "ONE_TIME", label: "One-time" }, { id: "RECURRING", label: "Recurring" }]}
                onChange={(value) => setLateTiming(value as LateTiming)}
              />
            </View>
            <View className="w-44">
              <Select
                label="Charge type"
                value={lateCharge}
                options={[{ id: "AMOUNT", label: "Amount (₹)" }, { id: "PERCENT", label: "Percentage (%)" }]}
                onChange={(value) => setLateCharge(value as LateCharge)}
              />
            </View>
            <View className="w-32">
              <Field label={lateCharge === "PERCENT" ? "Fine (%)" : "Fine (₹)"}>
                <Input keyboardType="number-pad" value={lateAmount} onChangeText={setLateAmount} />
              </Field>
            </View>
            {lateTiming === "RECURRING" ? <>
              <View className="w-28">
                <Field label="Every">
                  <Input keyboardType="number-pad" value={lateEvery} onChangeText={setLateEvery} />
                </Field>
              </View>
              <View className="w-36">
                <Text className="mb-1.5 text-xs font-medium text-ink-700">Interval</Text>
                <View className="flex-row rounded-md border border-ink-200 bg-white p-0.5">
                  {(["DAY", "MONTH"] as const).map((unit) => <Pressable key={unit} accessibilityRole="button" onPress={() => setLateIntervalUnit(unit)} className={`flex-1 items-center rounded px-2 py-2 ${lateIntervalUnit === unit ? "bg-ink-900" : "bg-white"}`}><Text className={`text-xs font-semibold ${lateIntervalUnit === unit ? "text-white" : "text-ink-700"}`}>{unit === "DAY" ? "Days" : "Months"}</Text></Pressable>)}
                </View>
              </View>
            </> : null}
            <View className="w-32">
              <Field label="Grace days">
                <Input keyboardType="number-pad" value={lateGrace} onChangeText={setLateGrace} />
              </Field>
            </View>
            <Text className="basis-full text-xs leading-5 text-ink-600">
              {lateCharge === "PERCENT" ? `${Math.max(0, Number(lateAmount) || 0)}% of the unpaid invoice amount` : `₹${Math.max(0, Math.round(Number(lateAmount) || 0))}`} {lateTiming === "ONE_TIME" ? "is added once after the grace period." : `is added every ${Math.max(1, Math.round(Number(lateEvery) || 1))} ${lateIntervalUnit === "DAY" ? "day" : "month"}${Math.max(1, Math.round(Number(lateEvery) || 1)) === 1 ? "" : "s"} after the grace period.`}
            </Text>
          </View>
        ) : (
          <Text className="mt-3 text-sm text-ink-600">No late fee will be added on new invoices.</Text>
        )}
        {configure ? (
          <View className="mt-4 items-end">
            <Button onPress={() => void saveLateFee()}>Save late fee</Button>
          </View>
        ) : null}
      </Card>
      </View>
    );

  const phoneTabs = (
    <View className="flex-row rounded-xl bg-ink-100 p-1">
      {(
        [
          ["register", "Register"],
          ["report", "History"],
          ["insight", "Report"],
        ] as const
      ).map(([id, label]) => (
        <Pressable
          key={id}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === id }}
          onPress={() => selectTab(id)}
          className={`flex-1 items-center rounded-lg py-2 ${tab === id ? "bg-white shadow-sm" : ""}`}
        >
          <Text className={`text-[13px] font-semibold ${tab === id ? "text-[#1F45C7]" : "text-ink-600"}`}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );

  const phoneSummary = (
    <View className="rounded-2xl bg-[#1F45C7] px-4 py-3.5">
      <View className="flex-row items-end justify-between">
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-medium text-white/75">Total due</Text>
          <Text className="mt-0.5 text-[26px] font-bold leading-8 text-white">{compactInr(summary.outstanding)}</Text>
          <Text className="mt-0.5 text-xs text-white/85">
            {summary.students} {summary.students === 1 ? "student" : "students"}
            {summary.overdue && summary.overdue >= summary.outstanding
              ? " · all overdue"
              : summary.overdue
                ? ` · ${compactInr(summary.overdue)} overdue`
                : ""}
          </Text>
        </View>
        <View className="items-end rounded-xl bg-white/15 px-3 py-2">
          <Text className="text-[11px] text-white/80">{collectedToday ? "Collected today" : "Collected this month"}</Text>
          <Text className="text-base font-bold text-white">{compactInr(collectedToday || collectedThisMonth)}</Text>
        </View>
      </View>
      {collect && dueRows.length ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setBulkDone([]);
            setBulkOpen(true);
          }}
          className="mt-3 flex-row items-center justify-center gap-2 rounded-lg bg-white py-2.5"
        >
          <Ionicons name="logo-whatsapp" size={16} color="#16a34a" />
          <Text className="text-sm font-semibold text-ink-900">
            Remind {dueRows.length} {dueRows.length === 1 ? "parent" : "parents"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  const sortOptions = [
    ["due", "Due"],
    ["name", "Name"],
    ["admission", "Adm. no."],
    ["class", "Class"],
  ] as const;
  const sortIndex = Math.max(
    0,
    sortOptions.findIndex(([id]) => id === sortBy)
  );
  const statusChips = (
    <View className="flex-row items-center gap-2">
    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="min-w-0 flex-1" contentContainerStyle={{ gap: 8 }}>
      {(
        [
          ["", "All", statusCounts.all],
          ["overdue", "Overdue", statusCounts.overdue],
          ["unpaid", "Unpaid", statusCounts.unpaid],
          ["partial", "Partial", statusCounts.partial],
          ["paid", "Paid", statusCounts.paid],
        ] as const
      )
        .filter(([id, , count]) => !id || count > 0)
        .map(([id, label, count]) => {
          const on = status === id;
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => setStatus(id)}
              className={`flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 ${on ? "border-[#1F45C7] bg-[#EEF3FF]" : "border-ink-200 bg-white"}`}
            >
              <Text className={`text-[13px] font-medium ${on ? "text-[#1F45C7]" : "text-ink-700"}`}>{label}</Text>
              <Text className={`text-[12px] ${on ? "text-[#1F45C7]" : "text-ink-400"}`}>{count}</Text>
            </Pressable>
          );
        })}
    </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Sorted by ${sortOptions[sortIndex][1]}. Tap to sort by ${sortOptions[(sortIndex + 1) % sortOptions.length][1]}`}
        onPress={() => setSortBy(sortOptions[(sortIndex + 1) % sortOptions.length][0])}
        className="flex-row items-center gap-1 rounded-full border border-ink-200 bg-white px-3 py-1.5"
      >
        <Ionicons name="swap-vertical" size={14} color="#475569" />
        <Text className="text-[13px] font-medium text-ink-700">{sortOptions[sortIndex][1]}</Text>
      </Pressable>
    </View>
  );

  const phoneSearch = (
    <FilterBar
      searchValue={query}
      onSearchChange={setQuery}
      searchPlaceholder={tab === "report" ? "Search student or receipt" : "Search student or parent"}
      filters={tab === "report" ? historyFilters : registerFilters}
      values={
        tab === "report"
          ? { classId: historyClassId, mode: historyMode, from: historyFrom, to: historyTo }
          : { classId: classId === "all" ? "" : classId, section, status, months: monthsGte }
      }
      onApply={(values: FilterValues) => {
        if (tab === "report") {
          setHistoryClassId(String(values.classId || ""));
          setHistoryMode(String(values.mode || ""));
          setHistoryFrom(String(values.from || ""));
          setHistoryTo(String(values.to || ""));
          return;
        }
        setClassId(String(values.classId || "all"));
        setSection(String(values.section || ""));
        setStatus(String(values.status || ""));
        setMonthsGte(String(values.months || ""));
      }}
    />
  );

  const phoneRegisterRow = (row: (typeof registerRows)[number]) => {
    const overdue = row.status.id === "overdue";
    const paid = row.status.id === "paid";
    const first = [...row.open].sort((a, b) => (a.period || a.title).localeCompare(b.period || b.title))[0];
    const oldest = first ? shortMonth(first.period, first.title).replace(/ \d{4}$/, "") : "";
    return (
      <Pressable
        key={row.person.id}
        accessibilityRole="button"
        accessibilityLabel={`${row.person.name} fee detail`}
        onPress={() => setSelectedDueStudentId(row.person.id)}
        className="flex-row items-center gap-2.5 border-b border-ink-100 px-3 py-3 active:bg-slate-50"
      >
        <View className={`h-10 w-10 items-center justify-center rounded-full ${overdue ? "bg-red-50" : paid ? "bg-green-50" : "bg-[#EEF3FF]"}`}>
          <Text className={`text-[13px] font-semibold ${overdue ? "text-red-700" : paid ? "text-green-700" : "text-[#1F45C7]"}`}>
            {row.person.name
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => part[0])
              .join("")
              .toUpperCase()}
          </Text>
        </View>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-[15px] font-semibold text-ink-900">{row.person.name}</Text>
          <Text numberOfLines={1} className="mt-0.5 text-[13px] text-ink-600">
            {row.person.classLabel}
            {row.person.admissionNo ? ` · ${row.person.admissionNo}` : ""}
          </Text>
          {row.months ? (
            <Text numberOfLines={1} className={`mt-0.5 text-[13px] font-medium ${overdue && row.months > 1 ? "text-red-600" : "text-amber-700"}`}>
              {row.months} mo due{oldest ? ` · ${oldest}` : ""}
            </Text>
          ) : null}
        </View>
        <View className="items-end">
          <Text className={`text-[15px] font-bold ${paid ? "text-green-700" : overdue ? "text-red-700" : "text-ink-900"}`}>
            {row.dueNow ? compactInr(row.dueNow) : "Paid"}
          </Text>
          {row.late ? <Text className="mt-0.5 text-[12px] text-ink-600">+{compactInr(row.late)} late</Text> : null}
        </View>
        {row.dueNow > 0 && whatsAppDigits(row.person.parentPhone) ? (
          <RowAction
            icon="logo-whatsapp"
            color="#16a34a"
            label={`Send fee reminder to ${row.person.name}'s parent on WhatsApp`}
            disabled={remindingId === row.person.id}
            onPress={() => void remindOnWhatsApp(row)}
          />
        ) : null}
        {whatsAppDigits(row.person.parentPhone) ? (
          <RowAction
            icon="call-outline"
            color="#1F45C7"
            label={`Call ${row.person.name}'s parent`}
            onPress={() => void Linking.openURL(`tel:+${whatsAppDigits(row.person.parentPhone)}`)}
          />
        ) : null}
      </Pressable>
    );
  };

  async function openAttachment(path: string) {
    // PDFs need the system viewer on the phone apps; photos open in the app's document viewer.
    if (Platform.OS !== "web" && /\.pdf$/i.test(path)) return openSalaryProof(token, path);
    try {
      openInAppDoc(await proofViewUrl(token, path), "Attachment");
    } catch {
      await openSalaryProof(token, path);
    }
  }

  const phoneReportRow = (row: (typeof reportEvents)[number]) => {
    const when = clockLabel(row.paidAt);
    return (
      <Pressable
        key={row.key}
        accessibilityRole="button"
        onPress={() => void openDueFeeDocument({ id: row.invoiceId, invoiceUrl: row.invoiceUrl, receiptUrl: row.receiptUrl }, true)}
        className="flex-row items-center gap-3 border-b border-ink-100 px-4 py-3 active:bg-slate-50"
      >
        <View className="h-10 w-10 items-center justify-center rounded-full bg-green-50">
          <Ionicons name="receipt-outline" size={18} color="#047857" />
        </View>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-[15px] font-semibold text-ink-900">{row.studentName}</Text>
          <Text numberOfLines={1} className="mt-0.5 text-xs text-ink-500">
            {row.fee} · {row.mode}
          </Text>
          {row.proofPath ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Open attachment for ${row.studentName}`}
              hitSlop={8}
              onPress={(event) => {
                event?.stopPropagation?.();
                void openAttachment(row.proofPath);
              }}
              className="mt-1 flex-row items-center gap-1 self-start"
            >
              <Ionicons name="attach" size={13} color="#1F45C7" />
              <Text className="text-xs font-semibold text-[#1F45C7] underline">Attachment</Text>
            </Pressable>
          ) : null}
        </View>
        <View className="items-end">
          <Text className="text-[15px] font-bold text-green-700">{row.amount}</Text>
          <Text className="mt-0.5 text-[11px] text-ink-500">
            {when.day}
            {when.time ? `, ${when.time}` : ""}
          </Text>
        </View>
      </Pressable>
    );
  };

  type PhoneListRow = (typeof registerRows)[number] | (typeof reportEvents)[number];
  // FlatList rows sit in one rounded card: side borders on every row, top/bottom edges on the first/last.
  const phoneCardEdge = (index: number, count: number) => ({
    backgroundColor: "#fff",
    borderColor: "#EFF6FF",
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: "hidden" as const,
    ...(index === 0 ? { borderTopWidth: 1, borderTopLeftRadius: 12, borderTopRightRadius: 12 } : null),
    ...(index === count - 1 ? { borderBottomWidth: 1, borderBottomLeftRadius: 12, borderBottomRightRadius: 12 } : null),
  });
  const phoneList = compact && !selectedDueStudent && (tab === "register" || tab === "report");
  const phoneInsight = compact && !selectedDueStudent && tab === "insight";


  if (phoneInsight) {
    return (
      <View className="min-h-0 flex-1">
        {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
        <FeeReport
          people={people}
          classes={classes}
          sessions={data?.school?.sessions ?? []}
          refreshing={refreshing}
          onOpenPayment={(inv, paid) => void openDueFeeDocument(inv, paid)}
          onOpenStudent={(studentId) => setSelectedDueStudentId(studentId)}
          header={
            <View className="gap-3 pb-3">
              {feesTitle}
              {phoneTabs}
            </View>
          }
        />
      </View>
    );
  }

  if (phoneList) {
    return (
      <View className="min-h-0 flex-1">
        {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
        <FlatList<PhoneListRow>
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 110 }}
          keyboardShouldPersistTaps="handled"
          data={tab === "register" ? (refreshing && !registerRows.length ? [] : registerRows) : reportEvents}
          keyExtractor={(row) => ("person" in row ? row.person.id : row.key)}
          extraData={remindingId}
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={7}
          ListHeaderComponent={
            <View className="gap-3 pb-3">
              {feesTitle}
              {phoneTabs}
              {tab === "register" ? missingFeeBanner : null}
              {tab === "register" ? phoneSummary : null}
              {phoneSearch}
              {tab === "register" ? statusChips : null}
              {tab === "register" ? null : remindButton}
              {bulkModal}
            </View>
          }
          renderItem={({ item, index }) => {
            const count = tab === "register" ? registerRows.length : reportEvents.length;
            return (
              <View style={phoneCardEdge(index, count)}>{"person" in item ? phoneRegisterRow(item) : phoneReportRow(item)}</View>
            );
          }}
          ListEmptyComponent={
            <View className="overflow-hidden rounded-xl border border-ink-100 bg-white">
              {tab === "register" && refreshing ? (
                Array.from({ length: 6 }).map((_, index) => (
                  <View key={`sk-${index}`} className="h-[68px] justify-center border-b border-ink-50 px-4">
                    <View className="h-3 w-2/3 rounded bg-ink-100" />
                  </View>
                ))
              ) : (
                <Text className="px-4 py-8 text-center text-sm text-ink-600">
                  {tab === "register" ? "No students match." : "No payments match these filters."}
                </Text>
              )}
            </View>
          }
        />
        <GeneratePayment
          open={Boolean(payDueStudent)}
          student={payDueStudent}
          siblings={siblingsOf(payDueStudent, people)}
          title={payDueStudent ? `Payment · ${payDueStudent.name}` : undefined}
          startMethod={payStartMethod}
          onClose={() => setPayDueStudentId("")}
          onDone={async (message) => {
            setPayDueStudentId("");
            toast.show(message);
            await reload();
          }}
        />
      </View>
    );
  }

  return (
    <View className="min-h-0 flex-1">
      {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
      {compact && selectedDueStudent && (tab === "register" || tab === "insight") ? null : tab === "setup" ? null : toolbar}
      {tab === "setup" ? (
        <ScrollView className="flex-1" contentContainerStyle={compact ? { paddingBottom: 110 } : undefined} keyboardShouldPersistTaps="handled">
          {setupHeader}
          {setupTabs}
          {setupBody}
        </ScrollView>
      ) : compact && selectedDueStudent && (tab === "register" || tab === "insight") ? (
        <View className="min-h-0 flex-1 overflow-hidden rounded-xl border border-ink-100 bg-white">
          {phoneDuePanel}
        </View>
      ) : tab === "insight" ? (
        <View className="min-h-0 flex-1 flex-row overflow-hidden rounded-xl border border-ink-100 bg-white">
          <View className="min-w-0 flex-1">
            <FeeReport
              people={people}
              classes={classes}
              sessions={data?.school?.sessions ?? []}
              refreshing={refreshing}
              onOpenPayment={(inv, paid) => void openDueFeeDocument(inv, paid)}
              onOpenStudent={(studentId) => {
                setSelectedDueStudentId(studentId);
              }}
            />
          </View>
          {!compact && selectedDueStudent ? (
            <View className="min-h-0 overflow-hidden border-l border-ink-200 bg-white" style={{ width: 480 }}>
              {dueStudentPanel}
            </View>
          ) : null}
        </View>
      ) : (
        <View className="min-h-0 flex-1 flex-row overflow-hidden rounded-xl border border-ink-100 bg-white">
          <View className="min-w-0 flex-1 overflow-hidden bg-white">
            {compact ? (
              <ScrollView>
                {(tab === "register" ? registerRows : reportEvents).map((row) =>
                  tab === "register" && "person" in row ? (
                    <Pressable
                      key={row.person.id}
                      onPress={() => {
                        setSelectedDueStudentId(row.person.id);
                      }}
                      className="border-b border-ink-50 px-3 py-3"
                    >
                      <Text className="text-sm font-semibold text-ink-900">{row.person.name}</Text>
                      <Text className="mt-0.5 text-xs text-ink-600">
                        {row.person.admissionNo} · {row.person.classLabel} · {row.period}
                      </Text>
                      <Text className="mt-1 text-sm font-semibold text-amber-900">{row.dueNow ? compactInr(row.dueNow) : "No dues"}</Text>
                    </Pressable>
                  ) : "key" in row ? (
                    <Pressable
                      key={row.key}
                      onPress={() => void openDueFeeDocument({ id: row.invoiceId, invoiceUrl: row.invoiceUrl, receiptUrl: row.receiptUrl }, true)}
                      className="border-b border-ink-50 px-3 py-3"
                    >
                      <Text className="text-sm font-semibold text-ink-900">{row.studentName}</Text>
                      <Text className="mt-0.5 text-xs text-ink-600">
                        {row.admissionNo} · {row.fee} · {row.mode}
                      </Text>
                      <Text className="mt-1 text-sm font-semibold text-ink-900">{row.amount}</Text>
                    </Pressable>
                  ) : null
                )}
              </ScrollView>
            ) : (
              <ScrollView
                style={{ flex: 1, ...(Platform.OS === "web" ? { overflowX: "hidden" as const } : {}) }}
                contentContainerStyle={{ flexGrow: 1, width: "100%" }}
                showsHorizontalScrollIndicator={false}
              >
                {tab === "register" ? registerTable : historyTable}
              </ScrollView>
            )}
          </View>
          {!compact && tab === "register" && selectedDueStudent ? (
            <View className="min-h-0 overflow-hidden border-l border-ink-200 bg-white" style={{ width: 480 }}>
              {dueStudentPanel}
            </View>
          ) : null}
        </View>
      )}

      <GeneratePayment
        open={Boolean(payDueStudent)}
        student={payDueStudent}
        siblings={siblingsOf(payDueStudent, people)}
        title={payDueStudent ? `Payment · ${payDueStudent.name}` : undefined}
        startMethod={payStartMethod}
        onClose={() => setPayDueStudentId("")}
        onDone={async (message) => {
          setPayDueStudentId("");
          toast.show(message);
          await reload();
        }}
      />

      {(() => {
        const startP = tplStartPeriod || defaultStartPeriod;
        const endP = tplEndPeriod || defaultEndPeriod;
        const months = (() => {
          const a = /^(\d{4})-(\d{2})/.exec(startP || "");
          const b = /^(\d{4})-(\d{2})/.exec(endP || "");
          if (!a || !b) return 0;
          return Math.max(0, (Number(b[1]) - Number(a[1])) * 12 + Number(b[2]) - Number(a[2]) + 1);
        })();
        const phoneEditor = width < 768;
        const editorBody = (
          <View className="gap-4 pb-1">
            <View className="gap-3">
              <Select
                label="Class"
                value={editorClassId}
                options={classes.map((row) => ({ id: row.id, label: row.label }))}
                placeholder="Choose class"
                onChange={setEditorClassId}
              />
              <View>
                <View className="mb-1.5 flex-row items-center justify-between">
                  <Text className="text-xs font-medium text-ink-700">Applies</Text>
                  {months ? <Text className="text-xs font-semibold text-ink-900">{months} month{months === 1 ? "" : "s"}</Text> : null}
                </View>
                <View className="flex-row items-center gap-2">
                  <View className="min-w-0 flex-1">
                    <MonthField placeholder={defaultStartPeriod} value={tplStartPeriod} onChange={setTplStartPeriod} />
                  </View>
                  <Ionicons name="arrow-forward" size={16} color="#94A3B8" />
                  <View className="min-w-0 flex-1">
                    <MonthField placeholder={defaultEndPeriod} value={tplEndPeriod} onChange={setTplEndPeriod} />
                  </View>
                </View>
              </View>
            </View>

            <ChargeSection
              hero
              title="Monthly fee"
              hint="Billed to every student in this class, every month."
              tone="blue"
              lines={tplLines}
              setLines={setTplLines}
              canEdit={configure}
              keepOne
              addLabel="Add charge"
              placeholder="e.g. Tuition"
              newLine={() => newFeeLine()}
              suggestions={CLASS_CHARGE_SUGGESTIONS}
              totalLabel="per month"
              total={tplTotal}
            />
            <ChargeSection
              collapsed={!admissionOpen}
              onToggle={() => setAdmissionOpen((open) => !open)}
              title="Admission fee"
              hint="One-time, when a student joins this class. ₹0 is allowed."
              tone="amber"
              lines={admissionLines}
              setLines={setAdmissionLines}
              canEdit={configure}
              keepOne
              addLabel="Add admission charge"
              placeholder="e.g. Admission fee"
              newLine={() => newFeeLine("Admission fee", "")}
              suggestions={ADMISSION_SUGGESTIONS}
              totalLabel="one time"
              total={admissionTotal}
              allowZero
            />
            <ChargeSection
              collapsed={!optionalOpen}
              onToggle={() => setOptionalOpen((open) => !open)}
              title="Optional charges"
              hint="Only for students who opt in."
              tone="violet"
              lines={tplAddOnLines}
              setLines={setTplAddOnLines}
              canEdit={configure}
              addLabel="Add optional charge"
              placeholder="e.g. Transport"
              newLine={() => newFeeLine("", "", "ADD_ON")}
              suggestions={CLASS_ADDON_SUGGESTIONS}
              totalLabel="per month, only if opted in"
              total={tplAddOnTotal}
            />
          </View>
        );
        const summary = (
          <View className="flex-row items-end justify-between gap-3">
            <View className="min-w-0 flex-1">
              {tplTotal ? (
                <>
                  <Text className="text-lg font-bold text-ink-900">
                    {inr(tplTotal)}
                    <Text className="text-sm font-normal text-ink-700"> / month</Text>
                  </Text>
                  <Text className="text-xs text-ink-700" numberOfLines={1}>
                    {months ? `${inr(tplTotal)} × ${months} = ${inr(tplTotal * months)} per year` : ""}
                    {admissionTotal ? ` · + ${inr(admissionTotal)} admission` : ""}
                  </Text>
                </>
              ) : (
                <Text className="text-xs text-ink-500">Yearly total appears once you add amounts.</Text>
              )}
            </View>
            {collect && classTemplate ? (
              <Button variant="ghost" onPress={() => void issueFeeTemplate(editorClassId, classTemplate.id)}>
                Generate invoices
              </Button>
            ) : null}
          </View>
        );
        const title = classes.find((row) => row.id === editorClassId)?.label ? `${classes.find((row) => row.id === editorClassId)?.label} fee` : "Class fee";
        if (phoneEditor) {
          return (
            <RnModal visible={feeEditorOpen} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setFeeEditorOpen(false)}>
              <SafeAreaView className="flex-1 bg-white" edges={["top", "bottom"]}>
                <View className="h-14 flex-row items-center border-b border-ink-100 px-2">
                  <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => setFeeEditorOpen(false)} className="h-11 w-11 items-center justify-center">
                    <Ionicons name="close" size={24} color="#0f2744" />
                  </Pressable>
                  <Text className="flex-1 text-center text-[17px] font-semibold text-ink-900" numberOfLines={1}>{title}</Text>
                  <View className="w-11" />
                </View>
                <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
                  {editorBody}
                </ScrollView>
                <View className="gap-3 border-t border-ink-100 px-4 pb-3 pt-3">
                  {summary}
                  {configure ? (
                    <Pressable onPress={() => void saveFeeTemplate()} className="h-12 items-center justify-center rounded-2xl bg-[#1F45C7] active:opacity-90">
                      <Text className="text-[15px] font-semibold text-white">Save fee</Text>
                    </Pressable>
                  ) : null}
                </View>
              </SafeAreaView>
            </RnModal>
          );
        }
        return (
          <Modal
            open={feeEditorOpen}
            wide
            title={title}
            onClose={() => setFeeEditorOpen(false)}
            footer={
              <View className="gap-3">
                {summary}
                <View className="flex-row justify-end gap-2">
                  <Button variant="ghost" onPress={() => setFeeEditorOpen(false)}>Cancel</Button>
                  {configure ? <Button onPress={() => void saveFeeTemplate()}>Save fee</Button> : null}
                </View>
              </View>
            }
          >
            {editorBody}
          </Modal>
        );
      })()}

      <Modal
        open={catalogOpen}
        title="Universal add-on"
        onClose={() => setCatalogOpen(false)}
        footer={
          <View className="flex-row justify-end gap-2">
            <Button variant="ghost" onPress={() => setCatalogOpen(false)}>
              Cancel
            </Button>
            {configure ? <Button onPress={() => void saveCatalogItem()}>Save</Button> : null}
          </View>
        }
      >
        <View className="gap-3">
          <Field label="Add-on name">
            <Input
              placeholder="e.g. Computer fee"
              value={catalogLabel}
              onChangeText={setCatalogLabel}
            />
          </Field>
          <SuggestionPills
            options={OTHER_FEE_SUGGESTIONS}
            used={otherItems.map((item) => item.label)}
            selected={catalogLabel}
            onPick={setCatalogLabel}
          />
          <Field label="Monthly fee">
            <Input keyboardType="number-pad" value={catalogAmount} onChangeText={setCatalogAmount} />
          </Field>
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-ink-800">Active</Text>
            <Switch on={catalogActive} onPress={() => setCatalogActive((value) => !value)} />
          </View>
          <Text className="text-xs text-ink-600">Price changes apply to future invoices only. Existing invoices stay unchanged.</Text>
        </View>
      </Modal>
    </View>
  );
}
