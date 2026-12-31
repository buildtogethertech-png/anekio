import { prettyTime } from "./exam-time-field";
import { groupByShift, shiftNotStarted } from "./staff-shifts";
import { dayOfShifts, shiftMarksFor, shiftOn, shiftsOn, timingOn } from "../lib/payroll";
import { AdmissionNoField, type AdmissionNoDraft } from "./admission-number";
import { createElement, useMemo, useState, useEffect, useRef } from "react";
import { SetPasswordModal } from "./set-password-modal";
import type { ViewStyle } from "react-native";
import { DocViewer } from "./doc-viewer";
import { MoveOutModal } from "./move-out";
import { BonafideButton } from "./bonafide";
import { openInAppDoc } from "../lib/in-app-doc";
import type { ReactNode } from "react";
import { AdmissionKitModal } from "./admission-kit-modal";
import { StudentSheet } from "./student-sheet";
import { Alert, FlatList, Image, Linking, Modal as RnModal, Platform, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { GeneratePayment, siblingsOf } from "./generate-payment";
import { InvoiceReceipts, receiptPageUrl } from "./invoice-receipts";
import { Dropdown } from "./form";
import { Badge, Button, Card, Chip, CloseButton, Empty, Field, Input, Modal, PageHeader, Segmented, Sheet, Stat, Switch, Toast, useToast } from "./ui";
import { Select } from "./form/select";
import { DateField, MonthField } from "./date-field";
import { FilterBar, type FilterConfig, type FilterValues, SearchBox } from "./filter";
import { classTeachersByClass, StaffAdmitForm, type StaffAdmitFiles, type StaffAdmitPayload } from "./staff-admit-form";
import { StaffAttendanceDetail } from "./staff-attendance-detail";
import { SectionCard, StudentAdmitForm, type StudentAdmitFiles, type StudentAdmitInitial, type StudentAdmitPayload } from "./student-admit-form";
import { useAssetUrl } from "../lib/assets";
import { ReportCardSheet, type ReportCardData } from "./report-card-sheet";
import { studentSeriesScore, studentYearScore } from "../lib/exams";
import { act } from "../lib/mutate";
import { fetchMarksheetHtml, openMarksheetPdf } from "../lib/print-html";
import { pickFile, uploadFile } from "../lib/upload";
import { ParentUpdatesReview } from "./parent-details";
import { TodayTodo } from "./today-todo";
import { RenewalReminder } from "./renewal-reminder";
import { webOrigin } from "../lib/api";
import { useRecord, type AdmissionFormField } from "../lib/record";
import { useSession } from "../lib/session";
import { canChangeManager, ManagerPicker } from "./manager-picker";
import { AttendanceDots, DayMark, OnLeaveSign } from "./attendance-mark";
import { inr, parsePayrollRules, salaryPayState } from "../lib/payroll";
import { lastAttendanceDots } from "../lib/attendance-summary";
import { calendarFrom, closedCaption, closedReason, ymd } from "../lib/calendar";
import { QuickDocumentButton } from "./document-studio";
import { cloneFields, FormBuilderModal } from "./form-builder";
import { COMMON_ENQUIRY_FIELDS } from "../lib/common-form-fields";
import { StaffTimesheet } from "./staff-timesheet";
import { StaffMonthlyReport } from "./staff-monthly-report";
import { StaffSalaryBoard } from "./staff-salary-board";
import { StaffPhoneReport } from "./staff-phone-report";
import { FEATURES } from "../lib/features";
import { OnboardingBoard } from "./onboarding-board";
import { StaffAttendanceQrButton, StaffAttendanceQrScanButton } from "./staff-attendance-qr";
import { studentMetaLine } from "../lib/student-label";
import { FeesBoard as RefactoredFeesBoard } from "./fees-board";
import { ManageFeeBody, MonthlyFeeBillSummary, feeAssignmentFromStudent } from "./manage-fee";
import { ClassRollNumbers } from "./class-roll-numbers";
import { ClassSwitch } from "./class-switch";
import { AdhocInvoiceModal } from "./adhoc-invoice";
import { openSalaryProof } from "./salary-pay-sheet";
import { ReviseSalaryModal } from "./revise-salary";
import { confirmLoginAs } from "../lib/login-as";
import { FillFieldScreen } from "./quick-fill";
import { GEO_MAX_ACCURACY_M } from "../lib/attendance-geo";

export const FeesBoard = RefactoredFeesBoard;

function can(user: { permissions: string[] } | null, key: string) {
  return Boolean(user?.permissions.includes(key));
}

function dayKey(value?: string) {
  const raw = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dt = new Date(raw);
  if (Number.isNaN(+dt)) return raw.slice(0, 10);
  if (dt.getTimezoneOffset() === -330 && dt.getHours() === 18 && dt.getMinutes() === 30 && dt.getSeconds() === 0) {
    const next = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 1);
    return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(dt);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return year && month && day ? `${year}-${month}-${day}` : raw.slice(0, 10);
}

function dayOn<T extends { date: string }>(days: T[] | undefined, date: string) {
  const want = dayKey(date);
  return days?.find((row) => dayKey(row.date) === want);
}

function phoneHref(phone?: string) {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `tel:+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `tel:+${digits}`;
  return digits.length >= 8 ? `tel:+${digits}` : "";
}

function whatsappHref(phone?: string, text?: string) {
  const digits = (phone || "").replace(/\D/g, "");
  const number = digits.length === 10 ? `91${digits}` : digits.length >= 10 ? digits : "";
  return number ? `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ""}` : "";
}

function Row({ title, hint }: { title: string; hint?: string }) {
  return (
    <Card className="p-4">
      <Text className="font-medium text-ink-900">{title}</Text>
      {hint ? <Text className="mt-1 text-sm text-ink-700">{hint}</Text> : null}
    </Card>
  );
}

/** "2026-04" → "Apr 2026". */
function monthLabelOf(month: string) {
  const [y, m] = month.split("-").map(Number);
  return y && m ? new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : month;
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-start justify-between gap-4 border-b border-ink-100 py-2.5">
      <Text className="w-24 shrink-0 pt-0.5 text-xs text-ink-700">{label}</Text>
      <Text className="min-w-0 flex-1 text-right text-sm text-ink-900">{value || "—"}</Text>
    </View>
  );
}

function Pencil({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} className="h-8 w-8 items-center justify-center rounded-md">
      <Ionicons name="pencil-outline" size={16} color="#1d4ed8" />
    </Pressable>
  );
}

function SectionLabel({ children }: { children: string }) {
  return <Text className="text-xs font-medium uppercase tracking-wide text-ink-700">{children}</Text>;
}

function FeeText({ label, tone }: { label?: string; tone?: string }) {
  // Only dues are worth a badge; a paid-up row stays plain.
  const color = tone === "overdue" ? "text-red-700" : "text-amber-800";
  const bg = tone === "overdue" ? "bg-red-50" : "bg-amber-50";
  if (!label || tone === "paid") return null;
  return (
    <View className={`shrink-0 rounded px-2 py-1 ${bg}`}>
      <Text className={`text-[11px] font-semibold ${color}`}>{label}</Text>
    </View>
  );
}

/** A student's photo when there is one, else their initials. */
function StudentAvatar({ name, photo, size, on }: { name: string; photo?: string; size: number; on?: boolean }) {
  const url = useAssetUrl(photo || null);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2 }} className={`items-center justify-center overflow-hidden ${on ? "bg-white" : "bg-[#EEF3FF]"}`}>
      {url ? (
        <Image source={{ uri: url }} resizeMode="cover" style={{ width: size, height: size }} />
      ) : (
        <Text style={{ fontSize: Math.round(size * 0.34) }} className="font-semibold text-[#1F45C7]">{initials(name)}</Text>
      )}
    </View>
  );
}

function MoneyText({ amount }: { amount: number }) {
  if (amount <= 0) return <Text className="text-sm font-medium text-leaf-600">No dues</Text>;
  return <Text className="text-sm font-semibold text-amber-800">₹{Math.round(amount).toLocaleString("en-IN")} due</Text>;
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

function moneyNumber(value?: string | number) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const raw = String(value || "").replace(/[^\d.-]/g, "");
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function ratio(numerator: number, denominator: number) {
  if (denominator <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((numerator / denominator) * 100)));
}

function FeeHealthTile({ label, value, hint, tone = "ink" }: { label: string; value: string; hint: string; tone?: "ink" | "leaf" | "warn" | "danger" }) {
  const toneClass =
    tone === "leaf"
      ? "text-green-700"
      : tone === "warn"
        ? "text-amber-800"
        : tone === "danger"
          ? "text-red-700"
          : "text-ink-900";
  return (
    <View className="min-w-[150px] flex-1 rounded-md border border-ink-100 bg-white px-3 py-3">
      <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-700">{label}</Text>
      <Text className={`mt-1 text-lg font-semibold ${toneClass}`}>{value}</Text>
      <Text className="mt-1 text-xs leading-4 text-ink-700">{hint}</Text>
    </View>
  );
}

function FeeBarRow({
  label,
  value,
  max,
  detail,
  tone = "blue",
}: {
  label: string;
  value: number;
  max: number;
  detail: string;
  tone?: "blue" | "amber" | "red" | "green";
}) {
  const width = max > 0 ? Math.max(5, Math.round((value / max) * 100)) : 0;
  const bar = tone === "red" ? "bg-red-500" : tone === "amber" ? "bg-amber-500" : tone === "green" ? "bg-emerald-500" : "bg-blue-500";
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="min-w-0 flex-1 text-xs font-medium text-ink-900" numberOfLines={1}>{label}</Text>
        <Text className="text-xs text-ink-700">{detail}</Text>
      </View>
      <View className="h-2 overflow-hidden rounded-full bg-ink-100">
        {value > 0 ? <View className={`h-full rounded-full ${bar}`} style={{ width: `${width}%` }} /> : null}
      </View>
    </View>
  );
}

function FeeHealthChart({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <View className="min-w-[260px] flex-1 rounded-md border border-ink-100 bg-white p-3">
      <View className="mb-3">
        <Text className="text-sm font-semibold text-ink-900">{title}</Text>
        <Text className="mt-0.5 text-xs leading-4 text-ink-700">{subtitle}</Text>
      </View>
      <View className="gap-3">{children}</View>
    </View>
  );
}

function DetailField({ label, value }: { label: string; value?: string }) {
  return (
    <View className="min-w-[44%] flex-1 py-2">
      <Text className="text-xs text-ink-700">{label}</Text>
      <Text className={`mt-1 text-sm ${value ? "font-medium text-ink-900" : "text-ink-400"}`} numberOfLines={2}>
        {value || "Not provided"}
      </Text>
    </View>
  );
}

function openInNewTab(url: string) {
  if (!url) return;
  if (Platform.OS === "web" && typeof window !== "undefined") window.open(url, "_blank", "noopener");
  else void Linking.openURL(url).catch(() => undefined);
}

function admissionFileAccept(field: AdmissionFormField) {
  if (field.fileType === "image") return "image/png,image/jpeg,image/webp";
  if (field.fileType === "pdf") return "application/pdf,.pdf";
  return "image/png,image/jpeg,image/webp,application/pdf,.pdf";
}

/** One document the school's admission form asks for (School setup → Forms & Templates). */
function AdmissionDocumentRow({
  field,
  path,
  first,
  pending,
  canUpload,
  onUpload,
}: {
  field: AdmissionFormField;
  path?: string;
  first: boolean;
  pending: boolean;
  canUpload: boolean;
  onUpload: () => void;
}) {
  const url = useAssetUrl(path);
  const name = path ? path.split("/").pop() || "File" : "";
  return (
    <View className={`flex-row items-center justify-between gap-3 px-3 py-3 ${first ? "" : "border-t border-ink-100"}`}>
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-medium text-ink-900">
          {field.label}
          {field.required ? <Text className="text-red-600"> *</Text> : null}
        </Text>
        <Text className="mt-1 text-xs text-ink-700" numberOfLines={1}>
          {path ? name : field.helpText || "Not uploaded"}
        </Text>
      </View>
      <View className="flex-row items-center gap-3">
        <Badge tone={path ? "leaf" : "ink"}>{path ? "uploaded" : "missing"}</Badge>
        {path ? (
          <Pressable disabled={!url} onPress={() => openInNewTab(url)} hitSlop={8}>
            <Text className="text-xs font-medium text-clay-600">{url ? "Preview" : "Loading…"}</Text>
          </Pressable>
        ) : null}
        {canUpload ? (
          <Pressable disabled={pending} onPress={onUpload} hitSlop={8}>
            <Text className="text-xs font-medium text-clay-600">{pending ? "Uploading..." : path ? "Replace" : "Upload"}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function AdmissionDetails({ fields, values }: { fields: AdmissionFormField[]; values?: Record<string, string> }) {
  // Files live on the Documents tab; Overview shows the written answers only.
  const custom = fields.filter((field) => !field.builtin && field.type !== "file" && (field.visible || values?.[field.id]));
  if (!custom.length) return null;
  return (
    <View className="flex-row flex-wrap gap-x-6">
      {custom.map((field) => (
        <DetailField key={field.id} label={field.label} value={values?.[field.id]} />
      ))}
    </View>
  );
}

function DetailSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="border-t border-ink-100 pt-4">
      <View className="mb-2 flex-row items-center justify-between gap-3">
        <Text className="text-sm font-semibold text-ink-900">{title}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

function MetricTile({ label, value, tone = "ink", hint }: { label: string; value: string; tone?: "ink" | "leaf" | "warn"; hint?: string }) {
  const valueColor = tone === "leaf" ? "text-green-700" : tone === "warn" ? "text-amber-800" : "text-ink-900";
  return (
    <View className="min-w-[30%] flex-1 rounded-md bg-ink-50 px-3 py-3">
      <Text className="text-xs text-ink-700">{label}</Text>
      <Text className={`mt-1 text-base font-semibold ${valueColor}`}>{value}</Text>
      {hint ? <Text className="mt-1 text-xs text-ink-700">{hint}</Text> : null}
    </View>
  );
}

function UnderlineTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0 border-b border-ink-100" contentContainerStyle={{ paddingRight: 24 }}>
      <View className="flex-row gap-5">
        {tabs.map((tab) => {
          const on = tab.id === value;
          return (
            <Pressable
              key={tab.id}
              onPress={() => onChange(tab.id)}
              className={`pb-2 ${on ? "border-b-2 border-clay-500" : ""}`}
              style={Platform.OS === "web" ? ({ outlineStyle: "none" } as unknown as ViewStyle) : undefined}
            >
              <Text className={`text-sm font-medium ${on ? "text-clay-600" : "text-ink-700"}`}>{tab.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

type PeopleKind = "student" | "teacher" | "parent";
type StudentTab = "overview" | "fees" | "attendance" | "reports" | "documents";
type StudentSort = "name" | "roll" | "class" | "due";

function studentTabFromParam(value: string | string[] | undefined): StudentTab {
  const tab = Array.isArray(value) ? value[0] : value;
  return tab === "fees" || tab === "attendance" || tab === "reports" || tab === "documents" ? tab : "overview";
}

const PATH_OPTIONS = [
  { id: "OLYMPIAD", label: "Olympiad" },
  { id: "SPORTS", label: "Sports" },
  { id: "SPELLING", label: "Spelling" },
  { id: "ARTS", label: "Arts" },
  { id: "SCIENCE", label: "Science" },
] as const;

function pathIds(path?: string[]) {
  const rows = path ?? [];
  return PATH_OPTIONS.filter((p) => rows.includes(p.id) || rows.includes(p.label)).map((p) => p.id);
}

function childText(children: { name: string }[] | string | undefined) {
  if (Array.isArray(children)) return children.map((c) => c.name).join(", ");
  return children || "";
}

function joinedHint(joinedOn?: string) {
  const [y, m, d] = String(joinedOn || "")
    .trim()
    .slice(0, 10)
    .split("-")
    .map(Number);
  if (!y || !m || !d) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `Joined ${d} ${months[m - 1]} ${y}`;
}

function StatBox({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <View className="min-w-[30%] flex-1 rounded-md border border-ink-200 px-3 py-2">
      <Text className="text-xs text-ink-700">{label}</Text>
      <Text className="mt-0.5 text-lg font-semibold text-ink-900">{value}</Text>
      {hint ? <Text className="text-xs text-amber-800">{hint}</Text> : null}
    </View>
  );
}

function LockedFeePanel({ kind }: { kind: "trend" | "health" }) {
  const bars = kind === "trend" ? [30, 62, 44, 78, 52, 86, 68] : [70, 18, 52];
  return (
    <View className="relative mt-5 min-h-[160px] overflow-hidden rounded-md bg-ink-50">
      <View className="fee-permission-blur pointer-events-none absolute inset-0 opacity-80">
        {kind === "trend" ? (
          <View className="h-full flex-row items-end gap-2 px-4 pb-4 pt-8">
            {bars.map((height, index) => (
              <View key={index} className="flex-1 items-center justify-end">
                <View className="h-28 w-full max-w-16 justify-end overflow-hidden rounded-md bg-white">
                  <View className="w-full rounded-md bg-sky-300" style={{ height }} />
                </View>
                <View className="mt-2 h-2 w-8 rounded-full bg-ink-200" />
              </View>
            ))}
          </View>
        ) : (
          <View className="h-full justify-center gap-5 px-7 py-6">
            <View className="h-4 flex-row overflow-hidden rounded-full bg-white">
              <View className="h-full bg-emerald-300" style={{ width: "28%" }} />
              <View className="h-full bg-amber-300" style={{ width: "24%" }} />
              <View className="h-full flex-1 bg-red-300" />
            </View>
            {[0, 1, 2].map((row) => (
              <View key={row} className="flex-row items-center justify-between">
                <View className="h-3 w-28 rounded-full bg-white" />
                <View className="h-3 w-8 rounded-full bg-white" />
              </View>
            ))}
            <View className="h-9 rounded-md bg-white" />
          </View>
        )}
      </View>
      <View className="absolute inset-0 items-center justify-center bg-white/70 px-4">
        <View className="h-11 w-11 items-center justify-center rounded-full bg-ink-900">
          <Ionicons name="lock-closed" size={18} color="#ffffff" />
        </View>
        <Text className="mt-3 text-center text-sm font-semibold text-ink-900">No permission</Text>
        <Text className="mt-1 text-center text-xs text-ink-700">Fee collection data is hidden for this role.</Text>
      </View>
    </View>
  );
}

/** Office employee who is "Also a teacher": today's teaching, and one tap into Teacher mode. */
function MyTeachingCard() {
  const { data } = useRecord();
  const { switchHat } = useSession();
  const router = useRouter();
  const mine = data?.myTeaching;
  if (!mine) return null;
  const parts = [
    mine.periodsToday ? `${mine.periodsToday} period${mine.periodsToday === 1 ? "" : "s"} today` : "No periods today",
    mine.marksToEnter ? `${mine.marksToEnter} marks sheet${mine.marksToEnter === 1 ? "" : "s"} to enter` : "",
    mine.papersToSet ? `${mine.papersToSet} paper${mine.papersToSet === 1 ? "" : "s"} to set` : "",
  ].filter(Boolean);
  const due = mine.marksToEnter + mine.papersToSet > 0;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        void switchHat("TEACHER").then(() => router.replace("/" as never)).catch(() => undefined);
      }}
      className="mb-4 flex-row items-center gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3.5"
    >
      <View className={`h-10 w-10 items-center justify-center rounded-xl ${due ? "bg-amber-50" : "bg-[#EEF3FF]"}`}>
        <Ionicons name="school-outline" size={20} color={due ? "#B45309" : "#1F45C7"} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-[15px] font-semibold text-ink-900">My teaching today</Text>
        <Text className="mt-0.5 text-[13px] text-ink-600" numberOfLines={1}>{parts.join(" · ")}</Text>
      </View>
      <View className="flex-row items-center gap-1">
        <Text className="text-[13px] font-semibold text-[#1F45C7]">Teacher mode</Text>
        <Ionicons name="chevron-forward" size={15} color="#1F45C7" />
      </View>
    </Pressable>
  );
}

export function DeskBoard() {
  const { data, reload } = useRecord();
  const { token, user } = useSession();
  const router = useRouter();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const [coverageFor, setCoverageFor] = useState("");
  const [coverBusy, setCoverBusy] = useState("");
  const [coverMore, setCoverMore] = useState<Record<string, boolean>>({});
  const [autoBusy, setAutoBusy] = useState(false);
  const [decideBusy, setDecideBusy] = useState("");
  const [reviewId, setReviewId] = useState("");
  // Attendance card: today, or an earlier day picked with ‹ ›.
  const todayYmd = ymd(new Date());
  const [attDate, setAttDate] = useState(todayYmd);
  const [pastAttendance, setPastAttendance] = useState<Record<string, { present: number; absent: number; marked: number }> | null>(null);
  const [pastBusy, setPastBusy] = useState(false);
  useEffect(() => {
    if (attDate === todayYmd) {
      setPastAttendance(null);
      return;
    }
    let live = true;
    setPastBusy(true);
    act<{ classes: { classId: string; present: number; absent: number; marked: number }[] }>(token, "classAttendanceOn", { date: attDate })
      .then((r) => {
        if (live) setPastAttendance(Object.fromEntries((r.classes ?? []).map((c) => [c.classId, c])));
      })
      .catch(() => {
        if (live) setPastAttendance({});
      })
      .finally(() => {
        if (live) setPastBusy(false);
      });
    return () => {
      live = false;
    };
  }, [attDate, todayYmd, token]);
  // Collection trend: the 7 days ending today, or an earlier week picked with ‹ ›.
  const [colEnd, setColEnd] = useState(todayYmd);
  const [pastCollection, setPastCollection] = useState<{ weekAmount: number; series: { date: string; label: string; amount: number }[] } | null>(null);
  useEffect(() => {
    if (colEnd === todayYmd) {
      setPastCollection(null);
      return;
    }
    let live = true;
    act<{ weekAmount: number; series: { date: string; label: string; amount: number }[] }>(token, "collectionWeek", { endDate: colEnd })
      .then((r) => {
        if (live) setPastCollection({ weekAmount: r.weekAmount, series: r.series ?? [] });
      })
      .catch(() => {
        if (live) setPastCollection({ weekAmount: 0, series: [] });
      });
    return () => {
      live = false;
    };
  }, [colEnd, todayYmd, token]);
  const desk = data?.desk;
  const salaryOwed = useMemo(() => {
    if (!can(user, "salary.view")) return { total: 0, people: 0 };
    const pays = data?.staffSalaryPayments ?? [];
    const owing = new Set<string>();
    let total = 0;
    for (const run of data?.staffPayroll ?? []) {
      if (run.status === "PENDING") continue;
      const { balance } = salaryPayState(run, pays.filter((p) => p.personKey === run.personKey && p.month === run.month));
      if (balance > 0) {
        total += balance;
        owing.add(run.personKey);
      }
    }
    return { total, people: owing.size };
  }, [data?.staffPayroll, data?.staffSalaryPayments, user]);
  if (!desk) return <Empty title="The desk" body="Loading the school pulse." />;
  const desktop = width >= 900;
  const canSeeFees = can(user, "fees.view");
  const overdue = desk.overdueCount ?? 0;
  const colIsNow = colEnd === todayYmd;
  const series = colIsNow
    ? desk.series ?? []
    : (pastCollection?.series ?? []).map((d) => ({ label: `${d.label} ${Number(d.date.slice(8, 10))}`, amount: d.amount, isToday: false }));
  const max = Math.max(...series.map((d) => d.amount), 1);
  const colWeekLabel = (() => {
    const end = new Date(`${colEnd}T00:00:00`);
    const start = new Date(end);
    start.setDate(start.getDate() - 6);
    const f = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    return `${f(start)} – ${f(end)}`;
  })();
  const shiftColWeek = (delta: number) => {
    const d = new Date(`${colEnd}T00:00:00`);
    d.setDate(d.getDate() + delta * 7);
    const next = ymd(d);
    setColEnd(next > todayYmd ? todayYmd : next);
  };
  const first = (user?.name || "").split(" ")[0] || "there";
  const fees = data?.fees ?? [];
  const feePaid = fees.filter((fee) => fee.status === "paid").length;
  const feeOverdue = fees.filter((fee) => fee.status === "overdue").length;
  const feeOpen = Math.max(0, fees.length - feePaid - feeOverdue);
  const feeTotal = Math.max(1, fees.length);
  const upcomingLeave = data?.upcomingLeave ?? [];
  const waitingOnMe = (data?.pendingLeave ?? []).filter(
    (row) => row.status === "WAITING" && row.who !== "student" && row.subjectName !== user?.name
  );
  const reviewRow = waitingOnMe.find((row) => row.id === reviewId) || null;
  async function decide(requestId: string, yes: boolean) {
    setDecideBusy(requestId);
    try {
      await act(token, "decideLeave", { requestId, yes });
      setReviewId("");
      toast.show(yes ? "Leave approved." : "Leave rejected.");
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setDecideBusy("");
    }
  }
  const selectedLeave = upcomingLeave.find((leave) => leave.requestId === coverageFor) || null;
  const attCalendar = calendarFrom(data?.school?.holidays, data?.timetable?.weekdays);
  const attClosed = closedReason(attDate, attCalendar);
  const attIsToday = attDate === todayYmd;
  const attDayLabel = new Date(`${attDate}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  const shiftAttDate = (delta: number) => {
    const d = new Date(`${attDate}T00:00:00`);
    d.setDate(d.getDate() + delta);
    const next = ymd(d);
    if (next <= todayYmd) setAttDate(next);
  };
  const classAttendance = (desk.classAttendance ?? []).map((klass) => {
    // A holiday / weekly off: nothing is "unmarked" that day.
    if (attIsToday) return attClosed ? { ...klass, unmarked: 0 } : klass;
    const day = pastAttendance?.[klass.classId] ?? { present: 0, absent: 0, marked: 0 };
    return {
      ...klass,
      present: day.present,
      absent: day.absent,
      unmarked: attClosed ? 0 : Math.max(0, klass.total - day.marked),
      percent: klass.total ? Math.round((day.present / klass.total) * 100) : 0,
      teacherStatus: "",
      coverTeacherId: "",
      coverName: "",
      coverPhone: "",
    };
  });
  const attendanceTotals = classAttendance.reduce(
    (sum, klass) => ({
      present: sum.present + klass.present,
      absent: sum.absent + klass.absent,
      unmarked: sum.unmarked + klass.unmarked,
      total: sum.total + klass.total,
    }),
    { present: 0, absent: 0, unmarked: 0, total: 0 }
  );
  const feeGaps = desk.feeGaps ?? [];
  const feeSetupRoute = "/fees?tab=setup&pane=class";
  // No class fee for the coming month = no bills get made. Shown first; grouped when many classes are missing.
  const feeGapRows =
    feeGaps.length > 2
      ? [
          {
            label: `${feeGaps.length} classes have no fee set`,
            hint: `${feeGaps.map((g) => g.classLabel).join(", ")} · from ${feeGaps[0].periodLabel}. Bills won't be made.`,
            route: feeSetupRoute,
            urgent: true,
          },
        ]
      : feeGaps.map((g) => ({
          label: `${g.classLabel} · no fee set for ${g.periodLabel}`,
          hint: `${g.students} students won't get a bill. Add the class fee.`,
          route: feeSetupRoute,
          urgent: true,
        }));
  const attention: { label: string; hint: string; route: string; urgent?: boolean }[] = [
    ...feeGapRows,
    ...(desk.holes ?? []).map((row) => ({ label: row.classLabel, hint: `${row.count} unassigned period${row.count === 1 ? "" : "s"}`, route: "/timetable" })),
    ...(desk.subjectShortfalls ?? []).map((row) => ({
      label: row.classLabel,
      hint: `${row.count} subject period${row.count === 1 ? "" : "s"} still not placed`,
      route: "/timetable",
    })),
  ].slice(0, 6);
  const shortMoney = (amount: number) =>
    amount >= 100000 ? `₹${(amount / 100000).toFixed(amount >= 1000000 ? 0 : 1)}L` : amount >= 1000 ? `₹${Math.round(amount / 1000)}k` : `₹${amount}`;
  const leaveRange = (from: string, to: string) => {
    const pretty = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    return from === to ? pretty(from) : `${pretty(from)}–${pretty(to)}`;
  };

  async function setCover(requestId: string, slotId: string, date: string, substituteId: string) {
    const key = `${date}:${slotId}`;
    setCoverBusy(key);
    try {
      await act(token, "assignSubstitute", { requestId, slotId, date, substituteId });
      toast.show(substituteId ? "Substitute assigned." : "Coverage cleared.");
      await reload();
    } catch (error) {
      toast.show(error instanceof Error ? error.message : "Could not assign coverage.");
    } finally {
      setCoverBusy("");
    }
  }

  return (
    <View>
      <View className="mb-5 flex-row items-end justify-between gap-3 border-b border-ink-200 pb-4">
        <View>
          <Text className="text-xs font-medium uppercase tracking-wide text-clay-600">Admin desk</Text>
          <Text className="mt-1 text-2xl font-semibold text-ink-900">Good day, {first}</Text>
          <Text className="mt-1 text-sm text-ink-700">Live school operations and collection health.</Text>
        </View>
        <Button variant="ghost" onPress={() => router.push("/timetable")}>
          Routine
        </Button>
      </View>
      <MyTeachingCard />
      <RenewalReminder />
      <TodayTodo
        fees={{ show: canSeeFees, overdue, dueNow: desk.dueNow || "₹0" }}
        leave={{
          waiting: waitingOnMe,
          upcoming: upcomingLeave,
          busy: decideBusy,
          onReview: setReviewId,
          onDecide: (id, yes) => void decide(id, yes),
        }}
      />
      <ParentUpdatesReview />

      {toast.message ? <View className="mt-4"><Toast message={toast.message} onDone={toast.clear} /></View> : null}

      {salaryOwed.total > 0 ? (
        <Pressable accessibilityRole="button" onPress={() => router.push("/staff?view=salary" as never)} className="mt-4">
          <Card className="flex-row items-center gap-3 border-red-100 px-5 py-3.5">
            <View className="h-9 w-9 items-center justify-center rounded-full bg-red-50">
              <Ionicons name="wallet-outline" size={18} color="#b91c1c" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-[15px] font-semibold text-ink-900">{`Salary unpaid ${inr(salaryOwed.total)}`}</Text>
              <Text className="text-xs text-ink-700">{`${salaryOwed.people} ${salaryOwed.people === 1 ? "person" : "people"} still owed for approved months`}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#94a3b8" />
          </Card>
        </Pressable>
      ) : null}

      <Sheet open={Boolean(reviewRow)} onClose={() => setReviewId("")}>
        {reviewRow ? (
          <View className="gap-4 px-5 pb-4">
            <View className="flex-row items-center gap-3">
              <View className="h-12 w-12 items-center justify-center rounded-full bg-[#EEF3FF]">
                <Text className="text-[15px] font-bold text-[#1F45C7]">
                  {reviewRow.subjectName.split(" ").slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("")}
                </Text>
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-[18px] font-bold text-ink-900" numberOfLines={1}>{reviewRow.subjectName}</Text>
                <Text className="text-[13px] text-ink-500">{reviewRow.who === "teacher" ? "Teacher" : "Staff"} · asks for leave</Text>
              </View>
            </View>
            <View className="overflow-hidden rounded-2xl border border-ink-100">
              {[
                ["Type", reviewRow.typeName],
                ["Dates", leaveRange(reviewRow.from, reviewRow.to)],
                [
                  "Length",
                  reviewRow.halfDay
                    ? `½ day · ${reviewRow.halfDay === "FIRST" ? "first half" : "second half"}`
                    : reviewRow.days
                      ? `${reviewRow.days} school day${reviewRow.days === 1 ? "" : "s"}`
                      : "—",
                ],
              ].map(([k, v], n) => (
                <View key={k} className={`flex-row items-center justify-between px-4 py-3 ${n ? "border-t border-ink-100" : ""}`}>
                  <Text className="text-[13px] text-ink-500">{k}</Text>
                  <Text className="text-[14px] font-medium text-ink-900">{v}</Text>
                </View>
              ))}
            </View>
            {reviewRow.reason ? (
              <View>
                <Text className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">Reason</Text>
                <Text className="text-[15px] leading-6 text-ink-800">{reviewRow.reason}</Text>
              </View>
            ) : null}
            {reviewRow.who === "teacher" ? (
              <Text className="text-xs text-ink-500">After approval, assign cover for their periods from the dashboard.</Text>
            ) : null}
            <View className="flex-row gap-2 pt-1">
              <Pressable
                disabled={Boolean(decideBusy)}
                onPress={() => void decide(reviewRow.id, false)}
                className="h-12 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border border-ink-200"
              >
                <Ionicons name="close" size={17} color="#475569" />
                <Text className="text-[15px] font-semibold text-ink-700">Reject</Text>
              </Pressable>
              <Pressable
                disabled={Boolean(decideBusy)}
                onPress={() => void decide(reviewRow.id, true)}
                className={`h-12 flex-[2] flex-row items-center justify-center gap-1.5 rounded-xl bg-[#1F45C7] ${decideBusy ? "opacity-60" : ""}`}
              >
                <Ionicons name="checkmark" size={17} color="#fff" />
                <Text className="text-[15px] font-semibold text-white">{decideBusy ? "Saving…" : "Approve"}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </Sheet>

      <View className={`mt-4 gap-4 ${desktop ? "flex-row items-stretch" : ""}`}>
        <Card className={`p-5 ${desktop ? "min-h-0 flex-[1.4]" : "w-full shrink-0"}`}>
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold text-ink-900">Collection trend</Text>
              <Text className="mt-0.5 text-xs text-ink-700">{colIsNow ? "Last seven days" : colWeekLabel}</Text>
            </View>
            <View className="items-end">
              {canSeeFees ? (
                <>
                  <Text className="text-xl font-semibold text-ink-900">{colIsNow ? desk.weekAmount || "₹0" : pastCollection ? inr(pastCollection.weekAmount) : "…"}</Text>
                  <Text className="text-xs text-ink-700">{colIsNow ? `Today ${desk.todayAmount || "₹0"}` : "That week"}</Text>
                </>
              ) : (
                <Badge tone="ink">Locked</Badge>
              )}
            </View>
          </View>
          {canSeeFees ? (
            <View className="mt-3 flex-row items-center gap-1 self-start">
              <Pressable accessibilityRole="button" accessibilityLabel="Previous week" onPress={() => shiftColWeek(-1)} className="h-8 w-8 items-center justify-center rounded-lg border border-ink-200 hover:bg-ink-50">
                <Ionicons name="chevron-back" size={15} color="#334155" />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Back to this week" disabled={colIsNow} onPress={() => setColEnd(todayYmd)} className="h-8 items-center justify-center rounded-lg border border-ink-200 px-2.5 hover:bg-ink-50">
                <Text className={`text-[12px] font-semibold ${colIsNow ? "text-ink-900" : "text-[#1F45C7]"}`}>{colIsNow ? "This week" : colWeekLabel}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Next week" disabled={colIsNow} onPress={() => shiftColWeek(1)} className={`h-8 w-8 items-center justify-center rounded-lg border border-ink-200 ${colIsNow ? "opacity-40" : "hover:bg-ink-50"}`}>
                <Ionicons name="chevron-forward" size={15} color="#334155" />
              </Pressable>
            </View>
          ) : null}
          {canSeeFees ? (
            <View className="mt-5 h-40 flex-row items-end gap-2">
              {series.map((point) => (
                <View key={`${point.label}-${point.isToday}`} className="flex-1 items-center justify-end">
                  <Text className="mb-1 text-[9px] font-medium text-ink-700">{point.amount ? shortMoney(point.amount) : ""}</Text>
                  <View className="h-28 w-full max-w-16 justify-end overflow-hidden rounded-md bg-ink-50">
                    <View
                      className={`w-full rounded-md ${point.isToday ? "bg-clay-500" : "bg-sky-400"}`}
                      style={{ height: Math.max(5, (point.amount / max) * 112) }}
                    />
                  </View>
                  <Text className={`mt-1.5 text-[10px] ${point.isToday ? "font-semibold text-clay-600" : "text-ink-700"}`}>{point.label}</Text>
                </View>
              ))}
            </View>
          ) : <LockedFeePanel kind="trend" />}
        </Card>

        <Card className={`p-5 ${desktop ? "min-h-0 flex-1" : "w-full shrink-0"}`}>
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold text-ink-900">Fee health</Text>
              <Text className="mt-0.5 text-xs text-ink-700">Recent invoice status</Text>
            </View>
            {canSeeFees ? <Pressable onPress={() => router.push("/fees")} className="shrink-0"><Text className="text-sm text-clay-600">Open fees</Text></Pressable> : <Badge tone="ink">Locked</Badge>}
          </View>
          {canSeeFees ? (
            <>
              <View className="mt-7 h-4 flex-row overflow-hidden rounded-full bg-ink-100">
                {feePaid ? <View className="h-full bg-emerald-500" style={{ width: `${(feePaid / feeTotal) * 100}%` }} /> : null}
                {feeOpen ? <View className="h-full bg-amber-400" style={{ width: `${(feeOpen / feeTotal) * 100}%` }} /> : null}
                {feeOverdue ? <View className="h-full bg-red-500" style={{ width: `${(feeOverdue / feeTotal) * 100}%` }} /> : null}
              </View>
              <View className="mt-6 gap-3">
                {[
                  ["Paid", feePaid, "bg-emerald-500"],
                  ["Pending", feeOpen, "bg-amber-400"],
                  ["Overdue", feeOverdue, "bg-red-500"],
                ].map(([label, count, color]) => (
                  <View key={String(label)} className="flex-row items-center justify-between">
                    <View className="flex-row items-center gap-2"><View className={`h-2.5 w-2.5 rounded-full ${color}`} /><Text className="text-sm text-ink-700">{label}</Text></View>
                    <Text className="text-sm font-semibold text-ink-900">{count}</Text>
                  </View>
                ))}
              </View>
              <View className="mt-6 rounded-md bg-red-50 px-3 py-2.5">
                <Text className="text-xs leading-5 text-red-700">{desk.dueNow || "₹0"} currently outstanding</Text>
              </View>
            </>
          ) : <LockedFeePanel kind="health" />}
        </Card>
      </View>

      <View className={`mt-4 gap-4 ${desktop ? "flex-row items-stretch" : ""}`}>
        <Card className={`p-5 ${desktop ? "min-h-0 flex-[1.4]" : "w-full shrink-0"}`}>
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold text-ink-900">{attIsToday ? "Today’s attendance" : `Attendance · ${attDayLabel}`}</Text>
              <Text className="mt-0.5 text-xs text-ink-700">Present, out, and still unmarked by class</Text>
            </View>
            <View className="shrink-0 flex-row items-center gap-1">
              <Pressable accessibilityRole="button" accessibilityLabel="Previous day" onPress={() => shiftAttDate(-1)} className="h-8 w-8 items-center justify-center rounded-lg border border-ink-200 hover:bg-ink-50">
                <Ionicons name="chevron-back" size={15} color="#334155" />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Back to today" disabled={attIsToday} onPress={() => setAttDate(todayYmd)} className="h-8 min-w-[64px] items-center justify-center rounded-lg border border-ink-200 px-2 hover:bg-ink-50">
                <Text className={`text-[12px] font-semibold ${attIsToday ? "text-ink-900" : "text-[#1F45C7]"}`}>{attIsToday ? "Today" : attDayLabel}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Next day" disabled={attIsToday} onPress={() => shiftAttDate(1)} className={`h-8 w-8 items-center justify-center rounded-lg border border-ink-200 ${attIsToday ? "opacity-40" : "hover:bg-ink-50"}`}>
                <Ionicons name="chevron-forward" size={15} color="#334155" />
              </Pressable>
            </View>
          </View>
          {attClosed ? (
            <View className="mt-4 flex-row items-center gap-2 rounded-lg bg-ink-50 px-3 py-2.5">
              <Ionicons name="cafe-outline" size={16} color="#475569" />
              <Text className="min-w-0 flex-1 text-[13px] text-ink-700">{`${closedCaption(attClosed)} · no attendance needed${attIsToday ? " today" : ""}.`}</Text>
            </View>
          ) : null}
          {pastBusy ? <Text className="mt-3 text-[12px] text-ink-500">Loading that day…</Text> : null}
          <View className="mt-6 h-4 flex-row overflow-hidden rounded-full bg-ink-100">
            {attendanceTotals.present ? <View className="h-full bg-emerald-500" style={{ width: `${(attendanceTotals.present / Math.max(1, attendanceTotals.total)) * 100}%` }} /> : null}
            {attendanceTotals.absent ? <View className="h-full bg-red-500" style={{ width: `${(attendanceTotals.absent / Math.max(1, attendanceTotals.total)) * 100}%` }} /> : null}
            {attendanceTotals.unmarked ? <View className="h-full bg-amber-400" style={{ width: `${(attendanceTotals.unmarked / Math.max(1, attendanceTotals.total)) * 100}%` }} /> : null}
          </View>
          <View className="mt-3 flex-row flex-wrap gap-x-5 gap-y-2">
            {[
              ["Present", attendanceTotals.present, "bg-emerald-500"],
              ["Out", attendanceTotals.absent, "bg-red-500"],
              ["Unmarked", attendanceTotals.unmarked, "bg-amber-400"],
            ].map(([label, count, color]) => (
              <View key={String(label)} className="flex-row items-center gap-2">
                <View className={`h-2.5 w-2.5 rounded-full ${color}`} />
                <Text className="text-xs text-ink-700">{label} · {count}</Text>
              </View>
            ))}
          </View>
          <View className="mt-5 overflow-hidden rounded-md border border-ink-100">
            {classAttendance.map((klass, index) => {
              const marked = klass.present + klass.absent;
              const isAway = (status: string) => status === "ABSENT" || status === "LEAVE";
              // A class can have more than one class teacher: the first one who is in today is the contact.
              const primary = klass.classTeachers.find((t) => !isAway(t.status)) || klass.classTeachers[0] || null;
              const teacherAway = Boolean(primary && isAway(primary.status));
              const teacherNames = klass.classTeachers.map((t) => t.name).join(", ") || "Not assigned";
              // Handed to another teacher today: show and remind them, not the class teacher who is out.
              const cover = attIsToday && klass.coverName ? { name: klass.coverName, phone: klass.coverPhone || "" } : null;
              const forTeacher = cover ? `for ${teacherNames}${teacherAway && primary ? ` (${primary.status.toLowerCase()})` : ""}` : "";
              const taken = klass.unmarked ? `${klass.unmarked} unmarked` : `${klass.percent}% · ${klass.absent} out`;
              const status = !marked
                ? attClosed
                  ? "School closed"
                  : cover
                    ? `Given ${forTeacher} · not taken`
                    : teacherAway && primary
                      ? `Teacher ${primary.status.toLowerCase()} · not taken`
                      : "Attendance not taken"
                : cover
                  ? `${taken} · ${forTeacher}`
                  : taken;
              const who = cover?.name || teacherNames;
              const contact = cover || primary;
              const reminder = cover
                ? `Hi ${cover.name.split(" ")[0]}, ${
                    teacherAway && primary ? `${primary.name} is ${primary.status === "LEAVE" ? "on leave" : "absent"} today, so ` : ""
                  }${klass.label}'s attendance is with you. It is still not taken. Please take it when possible.`
                : `Hi ${primary?.name || "there"}, attendance for ${klass.label} is still unmarked ${attIsToday ? "today" : `for ${attDayLabel}`}. Please update it when possible.`;
              const teacherTel = phoneHref(contact?.phone || "");
              const teacherWa = whatsappHref(contact?.phone || "", reminder);
              return (
                <View key={klass.classId} className={`flex-row items-center gap-3 px-3 py-2.5 ${index ? "border-t border-ink-100" : ""}`}>
                  <View className="w-16 shrink-0">
                    <Text className="text-xs font-semibold text-ink-900" numberOfLines={1}>{klass.label}</Text>
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-xs font-medium text-ink-900" numberOfLines={1}>{who}</Text>
                    <Text className={`text-[10px] ${!marked ? (attClosed ? "text-ink-500" : "text-amber-700") : klass.percent < 75 ? "text-red-600" : "text-ink-700"}`} numberOfLines={1}>{status}</Text>
                  </View>
                  <View className="flex-row items-center gap-4">
                    {teacherWa ? <Pressable accessibilityLabel={`WhatsApp ${contact?.name || ""}`} onPress={() => void Linking.openURL(teacherWa)}><Ionicons name="logo-whatsapp" size={20} color="#16a34a" /></Pressable> : null}
                    {teacherTel ? <Pressable accessibilityLabel={`Call ${contact?.name || ""}`} onPress={() => void Linking.openURL(teacherTel)}><Ionicons name="call-outline" size={19} color="#2454d8" /></Pressable> : null}
                    {!teacherWa && !teacherTel ? <Text className="text-[10px] text-ink-700">No phone</Text> : null}
                  </View>
                </View>
              );
            })}
          </View>
        </Card>

        <Card className={`overflow-hidden ${desktop ? "min-h-0 flex-1" : "w-full shrink-0"}`}>
          <View className="border-b border-ink-100 px-5 py-4">
            <Text className="text-base font-semibold text-ink-900">Needs attention</Text>
            <Text className="mt-0.5 text-xs text-ink-700">Live staffing and timetable issues</Text>
          </View>
          {attention.length ? attention.map((row, index) => (
            <Pressable key={`${row.label}-${index}`} onPress={() => router.push(row.route as never)} className={`flex-row items-start gap-3 px-5 py-3 ${index ? "border-t border-ink-100" : ""} ${row.urgent ? "bg-red-50/60" : ""}`}>
              {row.urgent ? (
                <View className="mt-0.5 h-7 w-7 items-center justify-center rounded-full bg-red-100">
                  <Ionicons name="wallet-outline" size={15} color="#b91c1c" />
                </View>
              ) : null}
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-medium text-ink-900" numberOfLines={1}>{row.label}</Text>
                <Text className="mt-0.5 text-xs text-red-600">{row.hint}</Text>
                {row.urgent ? <Text className="mt-1 text-xs font-semibold text-[#1F45C7]">Set up fee ›</Text> : null}
              </View>
            </Pressable>
          )) : (
            <View className="items-center px-5 py-10">
              <View className="h-10 w-10 items-center justify-center rounded-full bg-emerald-50"><Ionicons name="checkmark" size={22} color="#15803d" /></View>
              <Text className="mt-3 text-sm font-medium text-ink-900">Operations look healthy</Text>
              <Text className="mt-1 text-center text-xs text-ink-700">No staffing or timetable issues right now.</Text>
            </View>
          )}
        </Card>
      </View>

      <RnModal
        visible={Boolean(selectedLeave)}
        transparent={desktop}
        animationType={desktop ? "fade" : "slide"}
        presentationStyle={desktop ? undefined : "fullScreen"}
        onRequestClose={() => setCoverageFor("")}
      >
        <View className={desktop ? "flex-1 flex-row justify-end" : "flex-1 bg-ink-50"}>
          {desktop ? <Pressable accessibilityLabel="Close" className="absolute inset-0 bg-black/30" onPress={() => setCoverageFor("")} /> : null}
          <View className={desktop ? "h-full w-full max-w-[540px] border-l border-ink-200 bg-ink-50 shadow-xl" : "flex-1 bg-ink-50"}>
            <SafeAreaView className="flex-1" edges={["top", "bottom"]}>
              {selectedLeave ? (() => {
                const uncovered = selectedLeave.slots.filter((sl) => !sl.substituteId);
                const autoable = uncovered.filter((sl) => sl.candidates.length);
                const blocked = uncovered.filter((sl) => !sl.candidates.length).length;
                const tierTone = (t?: number) =>
                  t === 1 ? { bg: "#ECFDF5", fg: "#047857", label: "Teaches this class" } : t === 2 ? { bg: "#EEF3FF", fg: "#1F45C7", label: "Same subject" } : { bg: "#F1F5F9", fg: "#475569", label: "Free" };
                async function autoAssign() {
                  if (!selectedLeave) return;
                  setAutoBusy(true);
                  const usedAt = new Set<string>();
                  let done = 0;
                  try {
                    for (const sl of autoable) {
                      const pick = sl.candidates.find((c) => !usedAt.has(`${sl.date}:${sl.period}:${c.id}`));
                      if (!pick) continue;
                      usedAt.add(`${sl.date}:${sl.period}:${pick.id}`);
                      await act(token, "assignSubstitute", { requestId: selectedLeave.requestId, slotId: sl.slotId, date: sl.date, substituteId: pick.id });
                      done += 1;
                    }
                    toast.show(`${done} ${done === 1 ? "period" : "periods"} covered.`);
                    await reload();
                  } catch (error) {
                    toast.show(error instanceof Error ? error.message : "Could not auto-assign.");
                  } finally {
                    setAutoBusy(false);
                  }
                }
                return (
                  <>
                    <View className="flex-row items-center gap-2 border-b border-ink-100 bg-white px-3 py-2">
                      <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={() => setCoverageFor("")} className="flex-row items-center px-1 py-1">
                        <Ionicons name={desktop ? "close" : "chevron-back"} size={22} color="#1F45C7" />
                        {desktop ? null : <Text className="text-[15px] font-medium text-[#1F45C7]">Desk</Text>}
                      </Pressable>
                    </View>
                    <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 24 }}>
                      <View>
                        <Text className="text-[22px] font-bold text-ink-900">Cover {selectedLeave.teacherName}</Text>
                        <Text className="mt-0.5 text-sm text-ink-500">
                          {selectedLeave.typeName} · {leaveRange(selectedLeave.from, selectedLeave.to)} ·{" "}
                          <Text className={uncovered.length ? "font-semibold text-amber-700" : "font-semibold text-emerald-700"}>
                            {selectedLeave.covered}/{selectedLeave.total} covered
                          </Text>
                        </Text>
                      </View>
                      {blocked ? (
                        <View className="flex-row items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3">
                          <Ionicons name="people-outline" size={18} color="#b45309" style={{ marginTop: 1 }} />
                          <View className="min-w-0 flex-1">
                            <Text className="text-sm font-semibold text-amber-900">
                              {blocked === uncovered.length ? "No teacher is free for any of these periods" : `${blocked} ${blocked === 1 ? "period has" : "periods have"} no free teacher`}
                            </Text>
                            <Text className="mt-0.5 text-xs leading-4 text-amber-900/80">
                              Every other teacher has a class at that time. Combine the class with another section, or give the class a self-study period.
                            </Text>
                          </View>
                        </View>
                      ) : null}
                      {selectedLeave.slots.some((sl) => sl.candidates.length) ? (
                      <View className="flex-row flex-wrap gap-x-3 gap-y-1">
                        {[1, 2, 3].map((t) => {
                          const tone = tierTone(t);
                          return (
                            <View key={t} className="flex-row items-center gap-1.5">
                              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: tone.fg }} />
                              <Text className="text-[11px] text-ink-500">{t}. {tone.label}</Text>
                            </View>
                          );
                        })}
                      </View>
                      ) : null}
                      {selectedLeave.slots.map((slot) => {
                        const key = `${slot.date}:${slot.slotId}`;
                        const more = coverMore[key];
                        const shown = more ? slot.candidates : slot.candidates.slice(0, 3);
                        return (
                          <View key={key} className="overflow-hidden rounded-2xl border border-ink-100 bg-white">
                            <View className="flex-row items-center gap-3 px-4 py-3">
                              <View className="w-14">
                                <Text className="text-xs font-semibold text-ink-800">{slot.startsAt || slot.period}</Text>
                                <Text className="text-[11px] text-ink-400">{leaveRange(slot.date, slot.date).replace(/^\w+, /, "")}</Text>
                              </View>
                              <View className="min-w-0 flex-1">
                                <Text className="text-[15px] font-semibold text-ink-900">{slot.classLabel} · {slot.subject}</Text>
                                <Text className="text-xs text-ink-500" numberOfLines={1}>{slot.period}{slot.room ? ` · ${slot.room}` : ""}</Text>
                              </View>
                              {!slot.substituteName && !slot.candidates.length ? (
                                <Text className="text-[11px] font-medium text-ink-400">No one free</Text>
                              ) : slot.substituteName ? (
                                <View className="items-end">
                                  <Text className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Covered</Text>
                                  <Pressable hitSlop={6} disabled={coverBusy === key} onPress={() => void setCover(selectedLeave.requestId, slot.slotId, slot.date, "")}>
                                    <Text className="mt-1 text-[11px] font-medium text-red-600">Clear</Text>
                                  </Pressable>
                                </View>
                              ) : (
                                <Text className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Needs cover</Text>
                              )}
                            </View>
                            {slot.candidates.length ? (
                              <View className="border-t border-ink-100">
                                {shown.map((c, i) => {
                                  const tone = tierTone(c.tier);
                                  const on = slot.substituteId === c.id;
                                  return (
                                    <Pressable
                                      key={c.id}
                                      disabled={coverBusy === key || on}
                                      onPress={() => void setCover(selectedLeave.requestId, slot.slotId, slot.date, c.id)}
                                      className={`flex-row items-center gap-3 px-4 py-2.5 ${i ? "border-t border-ink-50" : ""} ${on ? "bg-emerald-50/60" : "active:bg-slate-50"}`}
                                    >
                                      <View className="h-2 w-2 rounded-full" style={{ backgroundColor: tone.fg }} />
                                      <View className="min-w-0 flex-1">
                                        <Text className="text-sm font-semibold text-ink-900" numberOfLines={1}>
                                          {c.name}
                                          {i === 0 && !slot.substituteId ? <Text className="text-[11px] font-semibold text-emerald-700">  · Best fit</Text> : null}
                                        </Text>
                                        <Text className="text-[11px] text-ink-500" numberOfLines={1}>
                                          {c.reason || tone.label}
                                          {c.ownSubject ? ` · teaches ${c.ownSubject} in this period` : ""}
                                          {typeof c.coverCount === "number" && c.coverCount ? ` · ${c.coverCount} cover${c.coverCount === 1 ? "" : "s"} this week` : ""}
                                        </Text>
                                      </View>
                                      {on ? (
                                        <Ionicons name="checkmark-circle" size={20} color="#047857" />
                                      ) : (
                                        <Text className="rounded-lg border border-[#1F45C7] px-2.5 py-1 text-xs font-semibold text-[#1F45C7]">{coverBusy === key ? "…" : "Assign"}</Text>
                                      )}
                                    </Pressable>
                                  );
                                })}
                                {slot.candidates.length > 3 ? (
                                  <Pressable onPress={() => setCoverMore((cur) => ({ ...cur, [key]: !cur[key] }))} className="border-t border-ink-50 px-4 py-2">
                                    <Text className="text-xs font-semibold text-[#1F45C7]">{more ? "Show fewer" : `Show ${slot.candidates.length - 3} more`}</Text>
                                  </Pressable>
                                ) : null}
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </ScrollView>
                    {autoable.length ? (
                      <View className="border-t border-ink-100 bg-white px-4 pb-2 pt-3">
                        <Pressable disabled={autoBusy} onPress={() => void autoAssign()} className={`h-12 flex-row items-center justify-center gap-2 rounded-xl ${autoBusy ? "bg-ink-300" : "bg-[#1F45C7]"}`}>
                          <Ionicons name="flash-outline" size={17} color="#fff" />
                          <Text className="text-[15px] font-semibold text-white">{autoBusy ? "Assigning…" : `Auto-assign best fit · ${autoable.length} ${autoable.length === 1 ? "period" : "periods"}`}</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </>
                );
              })() : null}
            </SafeAreaView>
          </View>
        </View>
      </RnModal>
    </View>
  );
}

const ROSTER_STATUS: Record<string, { label: string; dot: string; box: string; text: string }> = {
  present: { label: "Present", dot: "#10B981", box: "bg-emerald-50", text: "text-emerald-700" },
  late: { label: "Late", dot: "#F59E0B", box: "bg-amber-50", text: "text-amber-800" },
  absent: { label: "Absent", dot: "#EF4444", box: "bg-red-50", text: "text-red-700" },
  leave: { label: "Leave", dot: "#6366F1", box: "bg-indigo-50", text: "text-indigo-700" },
};

function rosterStatus(value?: string) {
  const key = String(value || "").trim().toLowerCase();
  if (key === "present" || key === "in") return "present";
  if (key === "absent" || key === "out") return "absent";
  if (key === "late") return "late";
  if (key === "leave" || key === "on leave") return "leave";
  return "";
}

/** Class teacher's phone roster: roll order, today's status, one-tap call to the parent. */
function TeacherRoster({
  title,
  onPick,
}: {
  title: string;
  onPick: (studentId: string) => void;
}) {
  const { data } = useRecord();
  const router = useRouter();
  const [q, setQ] = useState("");
  // Class teacher of several classes: one class at a time, like the register.
  const homerooms = data?.homerooms ?? [];
  const [classId, setClassId] = useState("");
  const homeroom = homerooms.find((h) => h.classId === classId) || homerooms[0] || null;
  const todayById = new Map((homeroom?.roster ?? []).map((row) => [row.id, rosterStatus(row.today)]));
  const students = (data?.people ?? []).filter((s) => !homeroom || s.classId === homeroom.classId).sort(
    (a, b) => (a.rollNumber ?? 9999) - (b.rollNumber ?? 9999) || a.name.localeCompare(b.name)
  );
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? students.filter((s) => [s.name, s.rollNumber ?? "", s.parent].join(" ").toLowerCase().includes(needle))
    : students;
  const counts = { present: 0, absent: 0, late: 0, leave: 0 };
  for (const s of students) {
    const status = todayById.get(s.id);
    if (status) counts[status as keyof typeof counts] += 1;
  }
  const marked = Boolean(homeroom?.markedToday);
  const attended = counts.present + counts.late;
  const pct = students.length && marked ? Math.round((attended / students.length) * 100) : null;
  const { user } = useSession();
  const teacherName = user?.name;

  return (
    <View className="flex-1">
      <View className="mb-4 flex-row items-end justify-between gap-3 px-1">
        <View className="min-w-0 flex-1">
          <Text className="text-[26px] font-bold leading-8 text-ink-900">{homeroom?.classLabel || title}</Text>
          <Text className="mt-0.5 text-sm text-ink-700" numberOfLines={1}>
            {students.length} student{students.length === 1 ? "" : "s"}
            {teacherName ? ` · Class teacher ${teacherName}` : " · Your class"}
          </Text>
        </View>
      </View>
      <ClassSwitch
        testID="teacher-roster-switch"
        options={homerooms.map((h) => ({ id: h.classId, label: h.classLabel, hint: `${h.studentCount} students` }))}
        value={homeroom?.classId || ""}
        onChange={(id) => {
          setClassId(id);
          setQ("");
        }}
      />

      <Pressable
        onPress={() => router.push("/attendance")}
        className="mb-4 rounded-3xl bg-white px-4 py-3.5 active:opacity-90"
        style={{ shadowColor: "#0f2744", shadowOpacity: 0.06, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 2 }}
      >
        {marked ? (
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
              {(["present", "absent", "late"] as const).map((key) => (
                <View key={key} className="flex-row items-center gap-1.5">
                  <View className="h-2 w-2 rounded-full" style={{ backgroundColor: ROSTER_STATUS[key].dot }} />
                  <Text className="text-sm text-ink-800">
                    <Text className="font-semibold text-ink-900">{counts[key]}</Text> {ROSTER_STATUS[key].label.toLowerCase()}
                  </Text>
                </View>
              ))}
            </View>
            {pct !== null ? <Text className="text-lg font-bold text-ink-900">{pct}%</Text> : null}
          </View>
        ) : (
          <View className="flex-row items-center gap-3">
            <View className="h-9 w-9 items-center justify-center rounded-xl bg-amber-50">
              <Ionicons name="alert-circle-outline" size={19} color="#B45309" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-semibold text-ink-900">Today's register isn't marked</Text>
              <Text className="mt-0.5 text-xs text-ink-700">Tap to mark attendance</Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color="#94A3B8" />
          </View>
        )}
      </Pressable>

      <View className="mb-3 h-12 flex-row items-center gap-2 rounded-2xl bg-white px-4" style={{ shadowColor: "#0f2744", shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 }}>
        <Ionicons name="search" size={18} color="#94A3B8" />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search name or roll number"
          placeholderTextColor="#94A3B8"
          className="min-w-0 flex-1 text-[15px] text-ink-900"
          style={{ paddingVertical: 0 }}
        />
        {q ? (
          <Pressable hitSlop={8} onPress={() => setQ("")}>
            <Ionicons name="close-circle" size={18} color="#94A3B8" />
          </Pressable>
        ) : null}
      </View>

      <View className="mb-6 overflow-hidden rounded-3xl bg-white" style={{ shadowColor: "#0f2744", shadowOpacity: 0.06, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 2 }}>
        {shown.length ? (
          shown.map((student, index) => {
            const status = todayById.get(student.id) || "";
            const look = status ? ROSTER_STATUS[status] : null;
            const tel = phoneHref(student.parentPhone);
            return (
              <Pressable
                key={student.id}
                accessibilityRole="button"
                accessibilityLabel={`${student.name}${student.rollNumber ? `, roll ${student.rollNumber}` : ""}`}
                onPress={() => onPick(student.id)}
                className={`flex-row items-center gap-3 px-4 py-3 active:bg-ink-50 ${index ? "border-t border-ink-100" : ""}`}
              >
                <View className="h-10 w-10 items-center justify-center rounded-full bg-[#EEF3FF]">
                  <Text className="text-sm font-bold text-[#1F45C7]">{student.rollNumber ?? "–"}</Text>
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-[15px] font-medium text-ink-900" numberOfLines={1}>{student.name}</Text>
                  {student.parent ? (
                    <Text className="mt-0.5 text-xs text-ink-700" numberOfLines={1}>{student.parent}</Text>
                  ) : null}
                </View>
                {look ? (
                  <View className={`rounded-full px-2.5 py-1 ${look.box}`}>
                    <Text className={`text-[11px] font-semibold ${look.text}`}>{look.label}</Text>
                  </View>
                ) : null}
                {tel ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${student.parent || "parent"}`}
                    hitSlop={6}
                    onPress={() => void Linking.openURL(tel)}
                    className="h-9 w-9 items-center justify-center rounded-full bg-emerald-50"
                  >
                    <Ionicons name="call-outline" size={17} color="#047857" />
                  </Pressable>
                ) : null}
              </Pressable>
            );
          })
        ) : (
          <Text className="px-5 py-6 text-center text-sm text-ink-700">{needle ? "No student matches that search." : "No students in this class yet."}</Text>
        )}
      </View>
    </View>
  );
}

function monthlyFeeByClass(data: ReturnType<typeof useRecord>["data"]) {
  const sessions = data?.school?.sessions ?? [];
  const current = sessions.find((row) => row.current)?.id || "";
  const out: Record<string, number> = {};
  const best: Record<string, string> = {};
  for (const tpl of data?.feeTemplates ?? []) {
    if (current && tpl.sessionId && tpl.sessionId !== current) continue;
    const start = tpl.startsPeriod || "";
    if (best[tpl.classId] !== undefined && best[tpl.classId] >= start) continue;
    best[tpl.classId] = start;
    out[tpl.classId] = (tpl.lines ?? []).filter((line) => line.scope !== "ADD_ON").reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  }
  return out;
}

export function PeopleBoard({ studentOnly = false, title = "Students" }: { studentOnly?: boolean; title?: string }) {
  const { data, reload } = useRecord();
  const { token, user, loginAs } = useSession();
  const [parentPasswordFor, setParentPasswordFor] = useState<{ parentId: string; name: string } | null>(null);
  // Result viewer lives inside the student sheet so it opens on top of it.
  const [resultDoc, setResultDocState] = useState<{ url: string; title: string } | null>(null);
  /** Opens a document in the sheet's viewer; its WhatsApp button then goes straight to this student's parent. */
  function setResultDoc(doc: { url: string; title: string } | null) {
    if (!doc || !/^https?:/.test(doc.url)) return setResultDocState(doc);
    const digits = (selected?.parentPhone || "").replace(/\D/g, "");
    const wa = digits.length === 10 ? `91${digits}` : digits.length >= 11 ? digits : "";
    setResultDocState({ ...doc, url: wa ? `${doc.url.split("#")[0]}#wa=${wa}` : doc.url });
  }
  const router = useRouter();
  const { width } = useWindowDimensions();
  const wide = width >= 768;
  const toast = useToast();
  const [kitFor, setKitFor] = useState<{ id: string; headline: string } | null>(null);
  const params = useLocalSearchParams<{ student?: string | string[]; tab?: string | string[] }>();
  const incoming = Array.isArray(params.student) ? params.student[0] : params.student;
  const incomingTab = studentTabFromParam(params.tab);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<PeopleKind>("student");
  const [classIds, setClassIds] = useState<string[]>([]);
  const [parentIds, setParentIds] = useState<string[]>([]);
  // Profile filters (real columns on the student: gender, category, blood group).
  const [profile, setProfile] = useState<{ gender: string[]; category: string[]; bloodGroup: string[] }>({
    gender: [],
    category: [],
    bloodGroup: [],
  });
  const [feeFilter, setFeeFilter] = useState<"all" | "due" | "overdue" | "clear">(incoming ? "due" : "all");
  const [photoFilter, setPhotoFilter] = useState<"" | "has" | "missing">("");
  const [studentSort, setStudentSort] = useState<StudentSort>("name");
  const [picked, setPicked] = useState<{ kind: PeopleKind; id: string } | null>(
    incoming ? { kind: "student", id: incoming } : null
  );
  const [payOpen, setPayOpen] = useState(false);
  const [adhocOpen, setAdhocOpen] = useState(false);
  const [cancellingInvoiceId, setCancellingInvoiceId] = useState("");
  const [manageFeeOpen, setManageFeeOpen] = useState(false);
  const [moveOutOpen, setMoveOutOpen] = useState(false);
  const [restoreFor, setRestoreFor] = useState<null | { id: string; name: string; classId: string }>(null);
  const [restorePending, setRestorePending] = useState(false);
  const [manageFeePending, setManageFeePending] = useState(false);
  const [manageOtherIds, setManageOtherIds] = useState<string[]>([]);
  const [manageClassAddOns, setManageClassAddOns] = useState<string[]>([]);
  const [manageDiscountType, setManageDiscountType] = useState<"FLAT" | "PERCENT">("FLAT");
  const [manageDiscountValue, setManageDiscountValue] = useState("");
  const [openCard, setOpenCard] = useState<ReportCardData | null>(null);
  const [add, setAdd] = useState<PeopleKind | null>(null);
  const phoneAdmit = width < 768;
  const [importOpen, setImportOpen] = useState(false);
  const [quickFill, setQuickFill] = useState(false);
  // Phone: the ⋯ menu (Import, Roll numbers) and the Sort picker open as bottom sheets.
  const [phoneSheet, setPhoneSheet] = useState<"" | "more" | "sort">("");
  const [fileTab, setFileTab] = useState<StudentTab>(() => incomingTab);
  const [fileEdit, setFileEdit] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<Record<string, any>>({});
  const admNoDraft = useRef<AdmissionNoDraft | null>(null);
  const [fileError, setFileError] = useState("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [idCardPending, setIdCardPending] = useState(false);
  const [documentUploadPending, setDocumentUploadPending] = useState("");
  const [docView, setDocView] = useState<"uploaded" | "issued">("uploaded");
  // Current students, "Past students" (passed out / left) or "Joining" (admitted for next year). All stay openable.
  // Which students are listed; several can be on at once (e.g. current + past). Current alone is the default.
  type ListGroup = "current" | "past" | "joining";
  const [groups, setGroups] = useState<ListGroup[]>(["current"]);
  const listMode: ListGroup = groups.length === 1 ? groups[0] : groups.includes("current") ? "current" : groups[0];
  const onlyCurrent = groups.length === 1 && groups[0] === "current";
  function setListMode(mode: ListGroup) {
    setGroups([mode]);
  }
  // Web / wide screens: the students as one sortable table across the page instead of the list + file panes.
  const [tableView, setTableViewState] = useState(() => {
    try {
      return Platform.OS === "web" && globalThis.localStorage?.getItem("anekio.students.view") === "table";
    } catch {
      return false;
    }
  });
  function setTableView(on: boolean) {
    setTableViewState(on);
    try {
      if (Platform.OS === "web") globalThis.localStorage?.setItem("anekio.students.view", on ? "table" : "list");
    } catch {}
  }
  // Table view: a student opens in a panel over the table, so the table (scroll, selection, edits) stays put.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const currentPeople = data?.people ?? [];
  const pastPeople = data?.pastPeople ?? [];
  const joiningPeople = data?.joiningPeople ?? [];
  const people: typeof currentPeople = [
    ...(groups.includes("current") ? currentPeople : []),
    ...(groups.includes("past") ? pastPeople : []),
    ...(groups.includes("joining") ? joiningPeople : []),
  ];
  const allPeople: typeof currentPeople = [...currentPeople, ...pastPeople, ...joiningPeople];
  const teachersAll = data?.peopleTeachers ?? [];
  const parentsAll = data?.peopleParents ?? [];
  const showFees = can(user, "fees.view");
  // Class teacher on their Class screen: add / edit own students when Roles → Teacher allows it. No fees.
  const classStudents = studentOnly && user?.portal === "TEACHER" ? data?.classStudents : undefined;
  const officeEdit = can(user, "people.edit");
  const canAddStudent = officeEdit || Boolean(classStudents?.canAdd);
  const canEditStudent = officeEdit || Boolean(classStudents?.canEdit);
  // Class teacher: the classes they are class teacher of (one roll-number sheet each).
  const ownClasses = classStudents ? (data?.homerooms ?? []).map((h) => ({ id: h.classId, label: h.classLabel })) : [];
  const rollClasses = classStudents?.canRolls ? ownClasses : [];
  const canSetRolls = rollClasses.length > 0;
  const [rollsClassId, setRollsClassId] = useState("");
  const rollsClass = rollClasses.find((c) => c.id === rollsClassId) || null;
  const rollsLabel = (c: { label: string }) => (rollClasses.length > 1 ? `Roll numbers · ${c.label}` : "Roll numbers");
  const admitClasses = classStudents ? ownClasses : data?.classes ?? [];
  const admitParents = classStudents ? [] : data?.peopleParents ?? [];
  const admitForm = classStudents ? classStudents.admissionForm : data?.school?.admissionForm ?? [];
  const admitFeeLines = classStudents ? [] : data?.admissionFeeLines ?? [];
  const needle = q.trim().toLowerCase();
  const showStudents = studentOnly || kind === "student";
  const showTeachers = !studentOnly && kind === "teacher";
  const showParents = false;
  const filtered = people.filter((s) => {
    if (classIds.length && !classIds.includes(s.classId || "")) return false;
    if (showFees && feeFilter === "due" && !(s.dueAmount && s.dueAmount > 0)) return false;
    if (showFees && feeFilter === "overdue" && !(s.overdueCount && s.overdueCount > 0)) return false;
    if (showFees && feeFilter === "clear" && (s.dueAmount || 0) > 0) return false;
    if (parentIds.length && !parentIds.includes(s.parentId || "")) return false;
    if (profile.gender.length && !profile.gender.includes(s.gender || "")) return false;
    if (profile.category.length && !profile.category.includes(s.category || "")) return false;
    if (profile.bloodGroup.length && !profile.bloodGroup.includes(s.bloodGroup || "")) return false;
    if (photoFilter && Boolean(s.admissionData?.studentPhoto) !== (photoFilter === "has")) return false;
    if (!needle) return true;
    return [s.name, s.rollNumber, s.admissionNo, s.parent, s.classLabel, s.parentEmail, s.parentPhone].join(" ").toLowerCase().includes(needle);
  });
  const sortedStudents = [...filtered].sort((a, b) => {
    if (studentSort === "class") {
      return a.classLabel.localeCompare(b.classLabel) || a.name.localeCompare(b.name);
    }
    if (studentSort === "due") {
      return (b.dueAmount || 0) - (a.dueAmount || 0) || a.name.localeCompare(b.name);
    }
    if (studentSort === "roll") {
      // Class first (so several classes don't interleave), then roll; students without a roll go last.
      const roll = (value: unknown) => (Number(value) > 0 ? Number(value) : 99999);
      return (
        a.classLabel.localeCompare(b.classLabel, undefined, { numeric: true }) ||
        roll(a.rollNumber) - roll(b.rollNumber) ||
        a.name.localeCompare(b.name)
      );
    }
    return a.name.localeCompare(b.name);
  });
  const filteredTeachers = teachersAll.filter((t) => {
    if (!needle) return true;
    return [t.name, t.email, t.employeeId, t.qualification, (t.classLabels ?? []).join(" "), t.role, t.managerName]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
  const filteredParents = parentsAll.filter((p) => {
    if (!needle) return true;
    return [p.name, p.email, p.phone, childText(p.children), p.address].join(" ").toLowerCase().includes(needle);
  });
  const selectedStudent =
    picked?.kind === "student"
      ? allPeople.find((s) => s.id === picked.id) || (wide ? sortedStudents[0] || null : null)
      : wide && showStudents && !showTeachers && !showParents
        ? sortedStudents[0] || null
        : null;
  const selectedTeacher =
    picked?.kind === "teacher"
      ? teachersAll.find((t) => t.id === picked.id) || (wide ? filteredTeachers[0] || null : null)
      : null;
  const selectedParent =
    picked?.kind === "parent"
      ? filteredParents.find((p) => p.id === picked.id) || (wide ? filteredParents[0] || null : null)
      : null;
  const selected = selectedStudent;
  // Edit student: the typed mobile is another parent's here, so offer to link the student to them (sibling).
  const editPhoneDigits = String(edit.parentPhone ?? "").replace(/\D/g, "").slice(-10);
  // A parent picked with Link in this edit (not the one the student already has).
  const linkedParent = edit.parentId && edit.parentId !== selected?.parentId ? admitParents.find((p) => p.id === edit.parentId) : undefined;
  const currentParent = selected?.parentId ? admitParents.find((p) => p.id === selected.parentId) : undefined;
  /** After Unlink the parent fields start empty; otherwise they show the current parent's details. */
  const parentValue = (key: string, fallback?: string | null) => String(edit.parentUnlinked ? edit[key] ?? "" : edit[key] ?? fallback ?? "");
  const siblingParent =
    !linkedParent && editPhoneDigits.length === 10
      ? admitParents.find((p) => p.id !== selected?.parentId && (p.phone || "").replace(/\D/g, "").slice(-10) === editPhoneDigits)
      : undefined;

  function selectStudent(studentId: string, tab: StudentTab = "overview") {
    setKind("student");
    setPicked({ kind: "student", id: studentId });
    setFileTab(tab);
    if (studentOnly) return;
    router.setParams({ student: studentId, tab } as never);
  }

  function selectStudentTab(tab: StudentTab) {
    if (tab !== fileTab) setFileEdit(false);
    setFileTab(tab);
    // setParams keeps this screen mounted; router.replace re-mounted it and dropped local state (e.g. Edit mode).
    if (selected && !studentOnly) router.setParams({ student: selected.id, tab } as never);
  }

  const appliedIncoming = useRef("");
  useEffect(() => {
    if (!incoming || !people.length) return;
    // Apply a deep link once. Our own clicks also update the URL (setParams) — those already picked the
    // student, so don't re-apply the link's filters then, or on every data reload.
    if (appliedIncoming.current === incoming) return;
    appliedIncoming.current = incoming;
    if (picked?.kind === "student" && picked.id === incoming) return;
    const requested = allPeople.find((student) => student.id === incoming);
    if (requested && pastPeople.some((p) => p.id === requested.id)) setListMode("past");
    if (requested && joiningPeople.some((p) => p.id === requested.id)) setListMode("joining");
    const fallback = requested || people[0];
    setFeeFilter("due");
    setClassIds([]);
    setKind("student");
    setPicked({ kind: "student", id: fallback.id });
    setFileTab(incomingTab);
    if (!requested) router.replace({ pathname: "/people", params: { student: fallback.id, tab: incomingTab } } as never);
  }, [incoming, incomingTab, people, router]);
  useEffect(() => {
    setFileEdit(false);
  }, [picked?.id]);
  useEffect(() => {
    setManageFeeOpen(false);
  }, [picked?.id]);
  const examPack = data?.examPack;
  const classSittings = (examPack?.series ?? []).filter((s) => s.classId === selected?.classId);
  const yearSession =
    classSittings.find((s) => s.sessionCurrent)?.sessionId ?? classSittings[0]?.sessionId ?? "";
  const yearPlan = yearSession ? examPack?.planBySession[yearSession] ?? [] : [];
  const yearSittings = classSittings.filter((s) => s.sessionId === yearSession);
  const year =
    selected && yearPlan.length
      ? studentYearScore(selected.id, yearPlan, yearSittings, examPack?.policy ?? { bands: [], passPercent: 33, showRank: false, reportCardPaidMonths: 0 })
      : null;
  const classmates = people.filter((s) => s.classId === selected?.classId);
  const feeAddOnOptions = (data?.feeTemplates ?? []).flatMap((template) =>
    template.lines
      .filter((line) => line.scope === "ADD_ON")
      .map((line) => ({
        id: `${template.id}:${line.label}`,
        classId: template.classId,
        label: line.label,
        kind: "CHARGE",
        amount: line.amount,
        startsPeriod: template.startsPeriod || "",
        endsPeriod: template.endsPeriod || "",
      }))
  );
  const parentOptions = useMemo(() => {
    const byId = new Map<string, { id: string; label: string }>();
    for (const s of people) {
      if (!s.parentId || byId.has(s.parentId)) continue;
      const name = (s.parent || "").trim() || "Parent";
      byId.set(s.parentId, { id: s.parentId, label: s.parentPhone ? `${name} · ${s.parentPhone}` : name });
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [people]);
  /** Standard choices plus any other value a school typed, each with how many students have it. */
  function profileOptions(key: "gender" | "category" | "bloodGroup", standard: string[]) {
    const counts = new Map<string, number>();
    for (const s of people) {
      const v = (s[key] || "").trim();
      if (v) counts.set(v, (counts.get(v) || 0) + 1);
    }
    const extra = [...counts.keys()].filter((v) => !standard.some((x) => x.toLowerCase() === v.toLowerCase())).sort();
    return [...standard, ...extra].map((v) => ({ id: v, label: counts.get(v) ? `${v} · ${counts.get(v)}` : v }));
  }
  const studentFilters = useMemo<FilterConfig[]>(() => {
    const filters: FilterConfig[] = [
      // Which students: this year's (default, no chip), past (left / passed out) or joining next year.
      {
        key: "group",
        label: "Students",
        type: "multi-select",
        defaultValue: ["current"],
        options: [
          { id: "current", label: `Current · ${currentPeople.length}` },
          { id: "past", label: `Past (left) · ${pastPeople.length}` },
          ...(joiningPeople.length || groups.includes("joining") ? [{ id: "joining", label: `Joining next year · ${joiningPeople.length}` }] : []),
        ],
      },
      {
        key: "classIds",
        label: "Class",
        type: "multi-select",
        options: (data?.classes ?? []).map((c) => ({ id: c.id, label: c.label })),
      },
      {
        key: "parentIds",
        label: "Parent",
        type: "multi-select",
        options: parentOptions,
      },
      { key: "gender", label: "Gender", type: "multi-select", options: profileOptions("gender", ["Boy", "Girl", "Other"]) },
      { key: "category", label: "Category", type: "multi-select", options: profileOptions("category", ["General", "OBC", "SC", "ST", "EWS"]) },
      { key: "bloodGroup", label: "Blood group", type: "multi-select", options: profileOptions("bloodGroup", ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"]) },
      {
        key: "photo",
        label: "Photo",
        type: "single-select",
        options: [
          { id: "has", label: `Has photo · ${people.filter((s) => s.admissionData?.studentPhoto).length}` },
          { id: "missing", label: `No photo · ${people.filter((s) => !s.admissionData?.studentPhoto).length}` },
        ],
      },
    ];
    if (showFees) {
      filters.push({
        key: "feeStatus",
        label: "Fee status",
        type: "single-select",
        options: [
          { id: "due", label: "Due" },
          { id: "overdue", label: "Overdue" },
          { id: "clear", label: "Paid up" },
        ],
      });
    }
    return filters;
  }, [data?.classes, showFees, currentPeople.length, pastPeople.length, joiningPeople.length, groups, parentOptions, people]);
  const studentFilterValues = useMemo<FilterValues>(
    () => ({
      group: groups,
      classIds,
      parentIds,
      gender: profile.gender,
      category: profile.category,
      bloodGroup: profile.bloodGroup,
      photo: photoFilter,
      feeStatus: feeFilter === "all" ? "" : feeFilter,
    }),
    [classIds, parentIds, feeFilter, groups, profile, photoFilter]
  );

  function applyStudentFilters(values: FilterValues) {
    const picked = (Array.isArray(values.group) ? values.group : []).filter((g): g is ListGroup => g === "current" || g === "past" || g === "joining");
    const nextGroups: ListGroup[] = picked.length ? (["current", "past", "joining"] as const).filter((g) => picked.includes(g)) : ["current"];
    if (nextGroups.join() !== groups.join()) {
      setGroups(nextGroups);
      setPicked(null);
      if (!(nextGroups.length === 1 && nextGroups[0] === "current") && studentSort === "roll") setStudentSort("name");
    }
    const nextClassIds = values.classIds;
    const nextParentIds = values.parentIds;
    const nextFeeStatus = values.feeStatus;
    setClassIds(Array.isArray(nextClassIds) ? nextClassIds : []);
    setParentIds(Array.isArray(nextParentIds) ? nextParentIds : []);
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    setProfile({ gender: list(values.gender), category: list(values.category), bloodGroup: list(values.bloodGroup) });
    setPhotoFilter(values.photo === "has" || values.photo === "missing" ? values.photo : "");
    setFeeFilter(nextFeeStatus === "due" || nextFeeStatus === "overdue" || nextFeeStatus === "clear" ? nextFeeStatus : "all");
  }

  function pickKind(next: PeopleKind) {
    setKind(next);
    setFileTab("overview");
    if (!wide) {
      setPicked(null);
      return;
    }
    if (next === "student") {
      if (sortedStudents[0]) selectStudent(sortedStudents[0].id);
      else setPicked(null);
    }
    if (next === "teacher") setPicked(filteredTeachers[0] ? { kind: "teacher", id: filteredTeachers[0].id } : null);
    if (next === "parent") setPicked(filteredParents[0] ? { kind: "parent", id: filteredParents[0].id } : null);
  }

  const listTools = (
    <View className={wide ? "gap-3 p-3" : "gap-3 px-5 pb-2 pt-3"}>
      {showStudents ? (
        <FilterBar
          searchPlaceholder="Search students"
          searchValue={q}
          onSearchChange={setQ}
          filters={studentFilters}
          values={studentFilterValues}
          onApply={applyStudentFilters}
        />
      ) : (
        <Input placeholder="Search" value={q} onChangeText={setQ} className="border-ink-100 bg-ink-50" />
      )}
      {showStudents && !wide && can(user, "people.edit") ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setQuickFill(true)}
          className="flex-row items-center gap-3 rounded-2xl border border-ink-100 bg-[#F8FAFF] px-3 py-2.5 active:bg-[#EEF3FF]"
        >
          <View className="h-9 w-9 items-center justify-center rounded-xl bg-[#1F45C7]">
            <Ionicons name="create-outline" size={17} color="#fff" />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-[14px] font-semibold text-ink-900">Fill a field</Text>
            <Text numberOfLines={1} className="text-[11px] text-ink-500">Photo, Aadhaar, blood group… class-wise</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
        </Pressable>
      ) : null}
      {showStudents && !wide ? (
        <View className="flex-row items-center justify-between">
          <Text className="text-[13px] text-ink-500">{`${sortedStudents.length} student${sortedStudents.length === 1 ? "" : "s"}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Sort students" onPress={() => setPhoneSheet("sort")} hitSlop={8} className="flex-row items-center gap-1">
            <Ionicons name="swap-vertical" size={14} color="#64748b" />
            <Text className="text-[13px] text-ink-700">
              Sort: <Text className="font-semibold text-ink-900">{studentSort === "name" ? "Name" : studentSort === "roll" ? "Roll no." : studentSort === "class" ? "Class" : "Due"}</Text>
            </Text>
            <Ionicons name="chevron-down" size={14} color="#64748b" />
          </Pressable>
        </View>
      ) : showStudents ? (
        <View className="flex-row flex-wrap items-center gap-1.5">
          <Text className="mr-0.5 text-xs text-ink-500">Sort</Text>
          {((!onlyCurrent ? ["name", "class", "due"] : ["name", "roll", "class", "due"]) as StudentSort[]).map((id) => (
            <Pressable
              key={id}
              onPress={() => setStudentSort(id)}
              className={`rounded-full px-2.5 py-1 ${studentSort === id ? "bg-ink-900" : "bg-ink-50"}`}
            >
              <Text className={`text-xs font-medium ${studentSort === id ? "text-white" : "text-ink-700"}`}>
                {id === "name" ? "Name" : id === "roll" ? "Roll no." : id === "class" ? "Class" : "Due"}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );

  async function saveAdd() {
    try {
      if (add === "parent") {
        await act(token, "createParent", form);
      } else if (add === "teacher") {
        await act(token, "createTeacher", form);
      } else {
        return;
      }
      setAdd(null);
      setForm({});
      toast.show("Saved.");
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not save.");
    }
  }

  // Errors go back to the form, which shows them (a toast would sit behind the full-screen form).
  async function addStudent(values: StudentAdmitPayload, files: StudentAdmitFiles) {
    const { result, failedUploads } = await createStudentWithFiles(token, values, files);
    setAdd(null);
    setForm({});
    if (result.studentId) setKitFor({ id: result.studentId, headline: studentAddedMessage(result, failedUploads) });
    else toast.show(studentAddedMessage(result, failedUploads));
    await reload();
  }

  async function saveFile() {
    setFileError("");
    try {
      if (kind === "student" && selected) {
        const draft = admNoDraft.current;
        if (draft?.problem) {
          setFileError(draft.problem);
          return;
        }
        if (draft) {
          await act(token, "changeAdmissionNumber", { studentId: selected.id, admissionNo: draft.admissionNo, reason: draft.reason });
          admNoDraft.current = null;
        }
        await act(token, "updateStudent", {
          studentId: selected.id,
          name: edit.name || selected.name,
          admissionNo: selected.admissionNo,
          classId: edit.classId || selected.classId,
          ...(edit.parentUnlinked && !linkedParent
            ? {
                // Unlink: only what was typed after unlinking; nothing of the old parent carries over.
                parentId: "",
                unlinkParent: true,
                parentName: edit.parentName || "",
                parentEmail: edit.parentEmail || "",
                parentPhone: edit.parentPhone || "",
                address: edit.address || "",
                city: "",
                state: "",
                pincode: "",
              }
            : {
                parentId: edit.parentId || selected.parentId,
                parentName: edit.parentName || selected.parent,
                parentEmail: edit.parentEmail || selected.parentEmail,
                parentPhone: edit.parentPhone || selected.parentPhone,
                address: edit.address || selected.parentStreet || selected.parentAddress,
                city: edit.city || selected.parentCity,
                state: edit.state || selected.parentState,
                pincode: edit.pincode || selected.parentPincode,
              }),
          dateOfBirth: edit.dateOfBirth || selected.dateOfBirth,
          tags: editTags,
          feeAddOns: edit.feeAddOns ?? selected.feeAddOns ?? [],
        });
      } else if (kind === "parent" && selectedParent) {
        await act(token, "updateParent", {
          parentId: selectedParent.id,
          name: edit.name || selectedParent.name,
          email: edit.email || selectedParent.email,
          phone: edit.phone || selectedParent.phone,
          address: edit.address || selectedParent.street || selectedParent.address,
          city: edit.city || selectedParent.city,
          state: edit.state || selectedParent.state,
          pincode: edit.pincode || selectedParent.pincode,
        });
      } else if (kind === "teacher" && selectedTeacher) {
        await act(token, "updateTeacher", {
          teacherId: selectedTeacher.id,
          name: edit.name || selectedTeacher.name,
          email: edit.email || selectedTeacher.email,
          phone: edit.phone || selectedTeacher.phone,
          employeeId: selectedTeacher.employeeId,
          qualification: edit.qualification || selectedTeacher.qualification,
          ...(canChangeManager(user, selectedTeacher.managerId) && edit.managerId !== undefined
            ? { managerId: edit.managerId || null }
            : {}),
        });
      } else {
        return;
      }
      setFileEdit(false);
      toast.show("Saved.");
      await reload();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not save.";
      if (fileEdit) setFileError(message);
      else toast.show(message);
    }
  }

  async function issueStudentIdCard() {
    if (!data || !selected) return;
    const template = (data.documentStudio?.templates || []).find((row) => row.status === "ACTIVE" && row.type === "STUDENT_ID");
    if (!template) {
      toast.show("Publish the Student ID card template in Settings first.");
      return;
    }
    setIdCardPending(true);
    try {
      const result = await act<{ ok: true; documentUrl: string }>(token, "issueDocument", {
        templateId: template.id,
        subjectType: "STUDENT",
        subjectId: selected.id,
        subjectLabel: selected.name,
        data: {
          school: data.school,
          student: selected,
          document: {},
        },
      });
      await reload();
      await Linking.openURL(result.documentUrl);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not issue ID card.");
    } finally {
      setIdCardPending(false);
    }
  }

  function loginAsParent(studentId: string, name: string) {
    confirmLoginAs(name, () => {
      void (async () => {
        try {
          await loginAs({ studentId });
          router.replace("/(app)" as never);
        } catch (e) {
          toast.show(e instanceof Error ? e.message : "Could not log in as the parent.");
        }
      })();
    });
  }

  async function uploadAdmissionDocument(field: AdmissionFormField) {
    if (!selected) return;
    const file = await pickFile(admissionFileAccept(field)).catch(() => null);
    if (!file) return;
    setDocumentUploadPending(field.id);
    try {
      const uploaded = await uploadFile(token, file, { kind: "studentDocument", studentId: selected.id, type: "CUSTOM_LETTER" });
      await act(token, "setStudentAdmissionFile", { studentId: selected.id, fieldId: field.id, path: uploaded.path });
      toast.show(`${field.label} uploaded.`);
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not upload document.");
    } finally {
      setDocumentUploadPending("");
    }
  }

  function cancelAdhocInvoice(invoiceId: string, title: string) {
    const run = async () => {
      setCancellingInvoiceId(invoiceId);
      try {
        await act(token, "cancelAdhocInvoice", { invoiceId });
        toast.show(`"${title}" cancelled.`);
        await reload();
      } catch (e) {
        toast.show(e instanceof Error ? e.message : "Could not cancel the invoice.");
      } finally {
        setCancellingInvoiceId("");
      }
    };
    const message = `Cancel "${title}"? It will be removed from this student's dues.`;
    if (Platform.OS === "web") {
      if ((globalThis as { confirm?: (text: string) => boolean }).confirm?.(message)) void run();
      return;
    }
    Alert.alert("Cancel invoice", message, [
      { text: "Keep", style: "cancel" },
      { text: "Cancel invoice", style: "destructive", onPress: () => void run() },
    ]);
  }

  async function openFeeDocument(inv: { id: string; invoiceUrl?: string; receiptUrl?: string }, paid: boolean) {
    const title = `${paid ? "Receipt" : "Invoice"}${selected ? ` · ${selected.name}` : ""}`;
    const directUrl = paid ? inv.receiptUrl : inv.invoiceUrl;
    if (directUrl) {
      setResultDoc({ url: receiptPageUrl(directUrl), title });
      return;
    }
    try {
      const result = await act<{ ok: true; token: string }>(token, "ensurePayToken", { invoiceId: inv.id });
      const shareToken = encodeURIComponent(result.token);
      const url = paid ? `${webOrigin()}/pay/${shareToken}?paid=1` : `${webOrigin()}/i/${shareToken}`;
      setResultDoc({ url, title });
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not open fee document.");
    }
  }

  function StudentPane({ bare }: { bare?: boolean }) {
    if (!selected) {
      return <Empty title="Pick a student" body="Family details and report cards show here." />;
    }
    // A class can have more than one class teacher.
    const classTeachers = teachersAll.filter((teacher) => teacher.classIds?.includes(selected.classId || ""));
    const latestIdCard = (data?.documentStudio?.issued || [])
      .filter((row) => row.type === "STUDENT_ID" && row.subjectType === "STUDENT" && row.subjectId === selected.id)
      .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime())[0];
    const activeIdTemplate = (data?.documentStudio?.templates || []).some((row) => row.status === "ACTIVE" && row.type === "STUDENT_ID");
    const studentDocs = (data?.documentStudio?.issued || [])
      .filter((row) => row.subjectType === "STUDENT" && row.subjectId === selected.id)
      .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());
    const docTypeLabel = (type: string) =>
      data?.documentStudio?.types?.find((row) => row.id === type)?.label || type.replace(/_/g, " ").toLowerCase();
    const parentTel = phoneHref(selected.parentPhone);
    const canManageFee = can(user, "people.edit") && showFees;
    function startEdit() {
      if (!selected) return;
      setEdit({
        name: selected.name,
        admissionNo: selected.admissionNo,
        dateOfBirth: selected.dateOfBirth || "",
        classId: selected.classId || "",
        parentId: selected.parentId || "",
        parentName: selected.parent,
        parentEmail: selected.parentEmail || "",
        parentPhone: selected.parentPhone || "",
        address: selected.parentStreet || selected.parentAddress || "",
        city: selected.parentCity || "",
        state: selected.parentState || "",
        pincode: selected.parentPincode || "",
        feeAddOns: (selected.feeAddOns ?? []).map((addOn) => ({ ...addOn, amount: String(addOn.amount) })),
      });
      setEditTags(pathIds(selected.path));
      selectStudentTab("overview");
      setFileEdit(true);
    }
    function startManageFee() {
      if (!selected) return;
      const next = feeAssignmentFromStudent(selected.feeAddOns);
      setManageOtherIds(next.otherIds);
      setManageClassAddOns(next.classAddOnLabels);
      setManageDiscountType(next.discount?.type || "FLAT");
      setManageDiscountValue(next.discount?.value ? String(next.discount.value) : "");
      setManageFeeOpen(true);
    }
    const header = (
      <>
        <DocViewer url={resultDoc?.url ?? null} title={resultDoc?.title ?? ""} onClose={() => setResultDoc(null)} />
        <View className={wide ? "flex-row flex-wrap items-start justify-between gap-4" : "gap-3"}>
          <View className={`flex-row items-start gap-3 ${wide ? "min-w-0 flex-1" : "pr-8"}`}>
            <View className={`${wide ? "h-14 w-14" : "h-12 w-12"} items-center justify-center rounded-2xl bg-[#1F45C7]`}>
              <Text className="text-lg font-bold text-white">{initials(selected.name)}</Text>
            </View>
            <View className="min-w-0 flex-1">
              <View className="flex-row flex-wrap items-center gap-2">
                <Text className={`${wide ? "text-2xl" : "text-xl"} font-semibold text-ink-900`} numberOfLines={wide ? 1 : 2}>{selected.name}</Text>
                {showFees && wide ? <FeeText label={selected.feeLabel} tone={selected.feeTone} /> : null}
              </View>
              <Text className="mt-1 text-sm text-ink-800">{studentMetaLine(selected)}</Text>
              {(() => {
                const joining = joiningPeople.find((p) => p.id === selected.id);
                if (joining) {
                  return (
                    <View className="mt-1.5 flex-row flex-wrap items-center gap-1.5 self-start rounded-md bg-[#EEF3FF] px-2 py-1">
                      <Ionicons name="calendar-outline" size={13} color="#1F45C7" />
                      <Text className="text-xs font-medium text-[#1F45C7]">Admitted for next year · {joining.classLabel}</Text>
                    </View>
                  );
                }
                const former = pastPeople.find((p) => p.id === selected.id);
                if (!former) return null;
                // Pre-pick the class they left from ("2-A · 2027-28" → 2-A) when it still exists.
                const lastLabel = String(former.classLabel || "").split(" · ")[0].trim();
                const lastClass = (data?.classes ?? []).find((c) => c.label === lastLabel);
                return (
                  <View className="mt-1.5 flex-row flex-wrap items-center gap-2 self-start">
                    <View className="flex-row items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1">
                      <Ionicons name="archive-outline" size={13} color="#92400e" />
                      <Text className="text-xs font-medium text-amber-900">
                        {[former.leftReason || "Left school", former.leftOn ? `on ${former.leftOn.split("-").reverse().join("/")}` : ""].filter(Boolean).join(" ")}
                      </Text>
                    </View>
                    {can(user, "school.edit") ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Bring ${selected.name} back to school`}
                        onPress={() => setRestoreFor({ id: selected.id, name: selected.name, classId: lastClass?.id || "" })}
                        className="flex-row items-center gap-1 rounded-md border border-[#C7D5FF] bg-[#EEF3FF] px-2 py-1"
                      >
                        <Ionicons name="arrow-undo-outline" size={13} color="#1F45C7" />
                        <Text className="text-xs font-semibold text-[#1F45C7]">Restore</Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })()}
              {selected.born ? <Text className="mt-0.5 text-xs text-ink-500">Born {selected.born}</Text> : null}
              {bare && (selected.path ?? []).length ? (
                <View className="mt-1.5 flex-row flex-wrap gap-1">
                  {selected.path!.map((p) => (
                    <Badge key={p} tone="clay">{p}</Badge>
                  ))}
                </View>
              ) : null}
            </View>
          </View>
          <View className={wide ? "flex-row flex-wrap justify-end gap-2" : "hidden"}>
            {canEditStudent ? (
              <Button
                className={wide ? undefined : "flex-1"}
                variant="ghost"
                onPress={startEdit}
              >
                Edit
              </Button>
            ) : null}
            {can(user, "people.edit") && showFees ? (
              <Button
                className={wide ? undefined : "flex-1"}
                variant="ghost"
                accessibilityLabel="Manage fee"
                onPress={startManageFee}
              >
                Manage fee
              </Button>
            ) : null}
            {bare ? null : <Button variant="ghost" onPress={() => selectStudentTab("documents")}>Documents</Button>}
            {!bare && can(user, "school.edit") ? (
              <Button variant="ghost" accessibilityLabel="Move out of school" onPress={() => setMoveOutOpen(true)}>
                Move out
              </Button>
            ) : null}
            {bare ? null : (
            <Pressable
              disabled={!parentTel}
              onPress={() => parentTel ? void Linking.openURL(parentTel) : undefined}
              className={`h-[42px] w-[42px] items-center justify-center rounded-md border border-ink-200 bg-white ${parentTel ? "" : "opacity-50"}`}
            >
              <Ionicons name="call-outline" size={18} color="#3d4f66" />
            </Pressable>
            )}
          </View>
        </View>
        <View className="mt-5">
          <UnderlineTabs
            tabs={[
              { id: "overview", label: "Overview" },
              ...(showFees ? [{ id: "fees", label: "Fees" }] : []),
              { id: "attendance", label: "Attendance" },
              { id: "reports", label: wide ? "Exams & Reports" : "Results" },
              { id: "documents", label: "Documents" },
            ]}
            value={fileTab}
            onChange={(id) => selectStudentTab(id as StudentTab)}
          />
        </View>
      </>
    );
    // Edit opens as a popup like Add student, so the whole form scrolls on its own.
    // Same look as Add student: numbered section cards, two fields per row on wide screens.
    const half = "w-full sm:w-[48.5%]";
    const editForm = (
      <View className="gap-4">
        <SectionCard step={1} title="Student details" subtitle="Name, date of birth and class.">
          <Field label="Student name *">
            <Input value={edit.name ?? selected.name} onChangeText={(v) => setEdit((p) => ({ ...p, name: v }))} placeholder="Full name as on birth certificate" />
          </Field>
          <View className="flex-row flex-wrap justify-between gap-y-3">
            <View className={half}>
              <Field label="Date of birth">
                <DateField value={edit.dateOfBirth ?? selected.dateOfBirth ?? ""} onChange={(v) => setEdit((p) => ({ ...p, dateOfBirth: v }))} />
              </Field>
            </View>
            {officeEdit ? (
              <>
                <View className={half}>
                  <Select
                    label="Class *"
                    value={edit.classId || selected.classId || ""}
                    options={(data?.classes ?? []).map((c) => ({ id: c.id, label: c.label }))}
                    onChange={(classId) => setEdit((p) => ({ ...p, classId }))}
                  />
                </View>
                <View className={half}>
                  <AdmissionNoField studentId={selected.id} admissionNo={selected.admissionNo} canChange={can(user, "school.edit")} onDraft={(d) => { admNoDraft.current = d; }} />
                </View>
              </>
            ) : (
              <View className="w-full rounded-lg bg-ink-50 px-3 py-2.5">
                <Text className="text-sm text-ink-800">
                  {selected.classLabel || "Class"} · {selected.admissionNo}
                </Text>
                <Text className="mt-0.5 text-xs text-ink-600">Ask the office to change the class. Admission numbers are set automatically.</Text>
              </View>
            )}
          </View>
        </SectionCard>

        <SectionCard
          step={2}
          title="Parent"
          subtitle={
            linkedParent
              ? "Links on Save."
              : edit.parentUnlinked
                ? "Unlinked on Save. Add a mobile for a new parent, or leave empty."
                : selected.parentId
                  ? "Linked parent login."
                  : "Add a mobile to create the parent login."
          }
        >
          {linkedParent ? (
            <ParentCard
              name={linkedParent.name}
              phone={linkedParent.phone || ""}
              children={otherChildren(linkedParent.children, selected.id)}
              note="Existing parent · links on Save"
              actions={[{ label: "Unlink", onPress: () => setEdit((p) => ({ ...p, parentId: undefined, parentPhone: undefined })) }]}
            />
          ) : selected.parentId && !edit.parentUnlinked && !edit.parentEditing ? (
            <ParentCard
              name={currentParent?.name || selected.parent || "Parent"}
              phone={currentParent?.phone || selected.parentPhone || ""}
              children={otherChildren(currentParent?.children, selected.id)}
              actions={[
                { label: "Edit details", onPress: () => setEdit((p) => ({ ...p, parentEditing: true })) },
                {
                  label: "Unlink",
                  danger: true,
                  onPress: () =>
                    setEdit((p) => ({ ...p, parentId: undefined, parentUnlinked: true, parentEditing: false, parentName: "", parentPhone: "", parentEmail: "", address: "" })),
                },
              ]}
            />
          ) : (
          <>
          {edit.parentEditing && selected.parentId ? (
            <View className="flex-row items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
              <Ionicons name="information-circle-outline" size={16} color="#b45309" />
              <Text className="min-w-0 flex-1 text-xs text-amber-900">
                {`This changes ${currentParent?.name || selected.parent || "this parent"}'s login and details${
                  (currentParent?.childCount || 0) > 1 ? ` for all ${currentParent?.childCount} children` : ""
                }. To give only this student a different parent, use Unlink.`}
              </Text>
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() =>
                  setEdit((p) => ({ ...p, parentEditing: false, parentName: undefined, parentPhone: undefined, parentEmail: undefined, address: undefined }))
                }
              >
                <Text className="text-xs font-semibold text-amber-900">Cancel</Text>
              </Pressable>
            </View>
          ) : null}
          {edit.parentUnlinked ? (
            <View className="flex-row items-center gap-2 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2.5">
              <Ionicons name="unlink-outline" size={16} color="#3d4f66" />
              <Text className="min-w-0 flex-1 text-xs text-ink-700">{`${currentParent?.name || selected.parent || "The parent"} will be unlinked from ${selected.name}.`}</Text>
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() =>
                  setEdit((p) => ({ ...p, parentUnlinked: false, parentName: undefined, parentPhone: undefined, parentEmail: undefined, address: undefined }))
                }
              >
                <Text className="text-xs font-semibold text-blue-700">{`Keep ${currentParent?.name || selected.parent || "parent"}`}</Text>
              </Pressable>
            </View>
          ) : null}
          <Field label="Parent name">
            <Input value={parentValue("parentName", selected.parent)} onChangeText={(v) => setEdit((p) => ({ ...p, parentName: v }))} placeholder="Parent or guardian" />
          </Field>
          <View className="flex-row flex-wrap justify-between gap-y-3">
            <View className={half}>
              <Field label="Parent mobile">
                <Input keyboardType="phone-pad" value={parentValue("parentPhone", selected.parentPhone)} onChangeText={(v) => setEdit((p) => ({ ...p, parentPhone: v }))} placeholder="10-digit number" />
              </Field>
            </View>
            <View className={half}>
              <Field label="Parent email">
                <Input autoCapitalize="none" value={parentValue("parentEmail", selected.parentEmail)} onChangeText={(v) => setEdit((p) => ({ ...p, parentEmail: v }))} placeholder="Optional" />
              </Field>
            </View>
          </View>
          {siblingParent ? (
            <ParentCard
              name={siblingParent.name}
              phone={siblingParent.phone || ""}
              children={otherChildren(siblingParent.children, selected.id)}
              note="Already a parent here · link as sibling"
              actions={[{ label: "Link", onPress: () => setEdit((p) => ({ ...p, parentId: siblingParent.id })) }]}
            />
          ) : null}
          <Field label="Address">
            <Input value={parentValue("address", selected.parentStreet ?? selected.parentAddress)} onChangeText={(v) => setEdit((p) => ({ ...p, address: v }))} placeholder="House, street, area" />
          </Field>
          </>
          )}
        </SectionCard>

        <SectionCard step={3} title={showFees && officeEdit ? "Path & fee add-ons" : "Path"} subtitle="Optional.">
        <Field label="Path">
          <View className="flex-row flex-wrap gap-1.5">
            {PATH_OPTIONS.map((p) => (
              <Chip
                key={p.id}
                label={p.label}
                active={editTags.includes(p.id)}
                onPress={() =>
                  setEditTags((tags) => (tags.includes(p.id) ? tags.filter((id) => id !== p.id) : [...tags, p.id]))
                }
              />
            ))}
          </View>
        </Field>
        {showFees && officeEdit ? (
          <Field label="Student add-ons">
            <View className="gap-2">
              {feeAddOnOptions.length ? (
                <View className="flex-row flex-wrap gap-1.5">
                  {feeAddOnOptions
                    .filter((option) => !option.classId || option.classId === (edit.classId || selected.classId))
                    .map((option) => {
                      const rows = (edit.feeAddOns ?? selected.feeAddOns ?? []) as NonNullable<typeof selected.feeAddOns>;
                      const active = rows.some((row) => row.label.toLowerCase() === option.label.toLowerCase());
                      return (
                        <Chip
                          key={`${option.classId}-${option.label}`}
                          label={option.label}
                          active={active}
                          onPress={() =>
                            setEdit((prev) => {
                              const current = (prev.feeAddOns ?? selected.feeAddOns ?? []) as NonNullable<typeof selected.feeAddOns>;
                              return {
                                ...prev,
                                feeAddOns: active
                                  ? current.filter((row) => row.label.toLowerCase() !== option.label.toLowerCase())
                                  : [
                                      ...current,
                                      {
                                        label: option.label,
                                        kind: option.kind,
                                        amount: option.amount,
                                        cadence: "MONTHLY",
                                        startsPeriod: option.startsPeriod,
                                        endsPeriod: option.endsPeriod,
                                      },
                                    ],
                              };
                            })
                          }
                        />
                      );
                    })}
                </View>
              ) : (
                <Text className="text-xs text-ink-700">No add-ons configured for this class yet.</Text>
              )}
              {((edit.feeAddOns ?? selected.feeAddOns ?? []) as NonNullable<typeof selected.feeAddOns>).length ? (
                <View className="gap-2 rounded-md border border-ink-100 bg-ink-50 p-2">
                  {((edit.feeAddOns ?? selected.feeAddOns ?? []) as NonNullable<typeof selected.feeAddOns>).map((addOn) => (
                    <View key={addOn.label} className="flex-row items-end gap-2">
                      <View className="min-w-0 flex-1">
                        <Text className="text-xs font-medium text-ink-800">{addOn.label}</Text>
                        <Text className="text-[11px] text-ink-600">{addOn.kind === "DISCOUNT" ? "Monthly discount" : "Monthly add-on"}</Text>
                      </View>
                      <View className="w-32">
                        <Input
                          keyboardType="number-pad"
                          value={String(addOn.amount)}
                          onChangeText={(amount) =>
                            setEdit((prev) => {
                              const current = (prev.feeAddOns ?? selected.feeAddOns ?? []) as NonNullable<typeof selected.feeAddOns>;
                              return {
                                ...prev,
                                feeAddOns: current.map((row) => (row.label === addOn.label ? { ...row, amount: Number(amount) || 0 } : row)),
                              };
                            })
                          }
                        />
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          </Field>
        ) : null}
        </SectionCard>
      </View>
    );
    const overviewBody = (() => {
      const att = (selected.attendance ?? []).reduce(
        (acc, row) => {
          if (row.status === "PRESENT") acc.p += 1;
          else if (row.status === "ABSENT") acc.a += 1;
          else if (row.status === "LATE") acc.l += 1;
          return acc;
        },
        { p: 0, a: 0, l: 0 }
      );
      const attTotal = att.p + att.a + att.l;
      const attPct = attTotal ? Math.round((att.p / attTotal) * 100) : null;
      const owed = (selected.dueAmount || 0) > 0;
      const wa = whatsappHref(selected.parentPhone);
      const dob = selected.dateOfBirth ? new Date(selected.dateOfBirth) : null;
      const age = dob && !Number.isNaN(dob.getTime()) ? Math.floor((Date.now() - dob.getTime()) / (365.25 * 86400000)) : null;
      const teacherName = classTeachers.map((t) => t.name).join(", ") || (studentOnly && user?.portal === "TEACHER" ? user.name : "");
      const initials = (selected.parent || "P").split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("");
      const row = (label: string, value?: string | null) =>
        value ? (
          <View className="flex-row items-center justify-between gap-3 py-2.5">
            <Text className="text-[13px] text-ink-500">{label}</Text>
            {value === "Not added" && canEditStudent ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Add ${label.toLowerCase()}`} onPress={startEdit} hitSlop={8}>
                <Text className="text-[13px] font-semibold text-[#1F45C7]">+ Add</Text>
              </Pressable>
            ) : (
              <Text className={`min-w-0 flex-shrink text-right text-[13px] ${/^Not (added|assigned)$/.test(value) ? "text-ink-400" : "font-medium text-ink-900"}`} numberOfLines={1}>{value}</Text>
            )}
          </View>
        ) : null;
      const selfTeacher = studentOnly && user?.portal === "TEACHER" && (!classTeachers.length || classTeachers.some((t) => t.name === user.name));
      const low = attPct !== null && attPct < 75;
      const actions: { icon: keyof typeof Ionicons.glyphMap; label: string; bg: string; fg: string; onPress?: () => void }[] = [
        { icon: "call", label: "Call", bg: "#EEF3FF", fg: "#1F45C7", onPress: parentTel ? () => void Linking.openURL(parentTel) : undefined },
        { icon: "logo-whatsapp", label: "WhatsApp", bg: "#ECFDF5", fg: "#16a34a", onPress: wa ? () => void Linking.openURL(wa) : undefined },
        ...(!wide && canManageFee ? [{ icon: "wallet" as const, label: "Fees", bg: "#FEF3C7", fg: "#b45309", onPress: startManageFee }] : []),
        { icon: "document-text", label: "Results", bg: "#F3E8FF", fg: "#7e22ce", onPress: () => selectStudentTab("reports") },
        ...(!wide && canEditStudent
          ? [{ icon: "create" as const, label: "Edit", bg: "#F1F5F9", fg: "#334155", onPress: startEdit }]
          : [{ icon: "folder-open" as const, label: "Documents", bg: "#FFF7ED", fg: "#c2410c", onPress: () => selectStudentTab("documents") }]),
      ];
      const wideOverview = wide && !bare;
      if (wideOverview) {
        return (
          <View className="mt-5 gap-5">
        <View className="flex-row overflow-hidden rounded-xl border border-ink-100 bg-white">
          {(
            [
              ["Attendance", attPct === null ? "—" : `${attPct}%`, attPct === null ? "text-ink-400" : low ? "text-amber-700" : "text-emerald-700", attTotal ? `${attTotal} days marked` : "Not marked yet", "attendance"],
              ["Absent", `${att.a} ${att.a === 1 ? "day" : "days"}`, att.a ? "text-red-700" : "text-ink-900", att.l ? `${att.l} late` : "", "attendance"],
              ...(showFees
                ? [["Fees", owed ? `${selected.dueNow || "₹0"} due` : "Paid up", owed ? "text-red-700" : "text-emerald-700", owed && selected.overdueCount ? `${selected.overdueCount} overdue` : "", "fees"] as const]
                : []),
            ] as const
          ).map(([label, value, tone, hint, tab], n) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              onPress={() => selectStudentTab(tab as StudentTab)}
              className={`min-w-0 flex-1 px-4 py-3 hover:bg-slate-50 ${n ? "border-l border-ink-100" : ""}`}
            >
              <Text className="text-[11px] text-ink-500">{label}</Text>
              <Text className={`mt-0.5 text-lg font-semibold ${tone}`} numberOfLines={1}>{value}</Text>
              {hint ? <Text className="text-[11px] text-ink-500" numberOfLines={1}>{hint}</Text> : null}
            </Pressable>
          ))}
        </View>
            <View className="flex-row flex-wrap gap-5">
              <View className="min-w-[280px] flex-1 gap-5">
        <View className="gap-2">
          <Text className="text-[13px] font-semibold text-ink-900">Family</Text>
          <View className="overflow-hidden rounded-2xl border border-ink-100 bg-white">
            <View className="flex-row items-center gap-3 p-3.5">
              <View className="h-10 w-10 items-center justify-center rounded-full bg-[#EEF3FF]">
                <Text className="text-[13px] font-bold text-[#1F45C7]">{initials}</Text>
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] font-semibold text-ink-900" numberOfLines={1}>{selected.parentId ? selected.parent || "Parent" : "No parent added"}</Text>
                <Text className="text-[13px] text-ink-500" numberOfLines={1}>
                  {selected.parentId ? `Parent · ${selected.parentPhone || "no phone"}` : "Edit the student and add a parent mobile to create a parent login."}
                </Text>
              </View>
              {wideOverview && parentTel ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Call parent" onPress={() => void Linking.openURL(parentTel)} className="h-9 w-9 items-center justify-center rounded-lg border border-ink-200">
                  <Ionicons name="call-outline" size={15} color="#1F45C7" />
                </Pressable>
              ) : null}
              {wideOverview && wa ? (
                <Pressable accessibilityRole="button" accessibilityLabel="WhatsApp parent" onPress={() => void Linking.openURL(wa)} className="h-9 w-9 items-center justify-center rounded-lg border border-ink-200">
                  <Ionicons name="logo-whatsapp" size={15} color="#16a34a" />
                </Pressable>
              ) : null}
              {selected.parentId && can(user, "users.loginAs") ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Log in as parent"
                  onPress={() => loginAsParent(selected.id, selected.parent || "the parent")}
                  className="h-9 flex-row items-center gap-1.5 rounded-lg border border-ink-200 px-2.5"
                >
                  <Ionicons name="log-in-outline" size={14} color="#334155" />
                  <Text className="text-[12px] font-medium text-ink-800">Log in as</Text>
                </Pressable>
              ) : null}
              {selected.parentId && can(user, "roles.manage") ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Change parent password"
                  onPress={() => setParentPasswordFor({ parentId: selected.parentId as string, name: selected.parent || "Parent" })}
                  className="h-9 flex-row items-center gap-1.5 rounded-lg border border-ink-200 px-2.5"
                >
                  <Ionicons name="key-outline" size={14} color="#334155" />
                  <Text className="text-[12px] font-medium text-ink-800">Password</Text>
                </Pressable>
              ) : null}
            </View>
            <SetPasswordModal
              open={Boolean(parentPasswordFor)}
              name={parentPasswordFor?.name || "Parent"}
              target={{ parentId: parentPasswordFor?.parentId }}
              onClose={() => setParentPasswordFor(null)}
              onDone={(message) => toast.show(message)}
            />
            {selected.parentEmail && !/\.invalid$/i.test(selected.parentEmail) ? (
              <View className="flex-row items-center gap-2.5 border-t border-ink-100 px-3.5 py-2.5">
                <Ionicons name="mail-outline" size={14} color="#94a3b8" />
                <Text className="min-w-0 flex-1 text-[13px] text-ink-700" numberOfLines={1}>{selected.parentEmail}</Text>
              </View>
            ) : null}
            {selected.parentAddress ? (
              <View className="flex-row items-center gap-2.5 border-t border-ink-100 px-3.5 py-2.5">
                <Ionicons name="location-outline" size={14} color="#94a3b8" />
                <Text className="min-w-0 flex-1 text-[13px] text-ink-700" numberOfLines={2}>{selected.parentAddress}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {(data?.school?.admissionForm ?? []).some((field) => !field.builtin && (field.visible || selected.admissionData?.[field.id])) ? (
          <View className="gap-2">
            <Text className="text-[13px] font-semibold text-ink-900">Admission details</Text>
            <View className="rounded-2xl border border-ink-100 bg-white px-3.5 py-1.5">
              <AdmissionDetails fields={data?.school?.admissionForm ?? []} values={selected.admissionData} />
            </View>
          </View>
        ) : null}

              </View>
              <View className="min-w-[280px] flex-1 gap-5">
        {!bare || !selfTeacher ? (
          <View className="gap-2">
            <Text className="text-[13px] font-semibold text-ink-900">School record</Text>
            <View className="rounded-2xl border border-ink-100 bg-white px-3.5">
              {!bare ? (
                <>
                  {row("Class · Roll", `${selected.classLabel}${selected.rollNumber ? ` · ${selected.rollNumber}` : ""}`)}
                  <View className="h-px bg-ink-100" />
                  {row("Admission no.", selected.admissionNo)}
                  <View className="h-px bg-ink-100" />
                </>
              ) : null}
              {!selfTeacher ? (
                <>
                  {row("Class teacher", teacherName || "Not assigned")}
                  <View className="h-px bg-ink-100" />
                </>
              ) : null}
              {row("Date of birth", dob ? `${dob.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}${age !== null ? ` · ${age} yrs` : ""}` : "Not added")}
              {!bare && (selected.path ?? []).length ? (
                <>
                  <View className="h-px bg-ink-100" />
                  <View className="flex-row items-center justify-between gap-3 py-2.5">
                    <Text className="text-[13px] text-ink-500">Stream</Text>
                    <View className="flex-row flex-wrap justify-end gap-1">
                      {selected.path!.map((p) => (
                        <Badge key={p} tone="clay">{p}</Badge>
                      ))}
                    </View>
                  </View>
                </>
              ) : null}
            </View>
          </View>
        ) : null}

        {latestIdCard || activeIdTemplate || can(user, "documents.manage") || can(user, "people.edit") ? (
        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Text className="text-[13px] font-semibold text-ink-900">ID card</Text>
            <Pressable onPress={() => selectStudentTab("documents")} hitSlop={8}>
              <Text className="text-xs font-medium text-clay-600">All documents</Text>
            </Pressable>
          </View>
          <View className="flex-row items-center gap-3 rounded-xl border border-ink-100 bg-white p-3.5">
            <View className="h-10 w-10 items-center justify-center rounded-lg bg-[#EEF3FF]">
              <Ionicons name="id-card-outline" size={19} color="#1F45C7" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-semibold text-ink-900">
                {latestIdCard ? "Issued" : activeIdTemplate ? "Not issued yet" : "Template not set up"}
              </Text>
              <Text className="text-xs text-ink-500" numberOfLines={1}>
                {latestIdCard
                  ? `${latestIdCard.documentNumber} · ${new Date(latestIdCard.issuedAt).toLocaleDateString("en-IN")}`
                  : activeIdTemplate
                    ? "Ready to issue"
                    : "Approve the ID card template once"}
              </Text>
            </View>
            {latestIdCard ? (
              <Pressable onPress={() => void Linking.openURL(latestIdCard.documentUrl)} className="h-9 justify-center rounded-lg border border-ink-200 px-3">
                <Text className="text-[13px] font-semibold text-ink-800">Open</Text>
              </Pressable>
            ) : activeIdTemplate ? (
              <Pressable disabled={idCardPending} onPress={() => void issueStudentIdCard()} className={`h-9 justify-center rounded-lg bg-[#1F45C7] px-3 ${idCardPending ? "opacity-50" : ""}`}>
                <Text className="text-[13px] font-semibold text-white">{idCardPending ? "Issuing…" : "Issue"}</Text>
              </Pressable>
            ) : can(user, "documents.manage") || can(user, "people.edit") ? (
              <Pressable onPress={() => router.push("/letter" as never)} className="h-9 justify-center rounded-lg border border-ink-200 px-3">
                <Text className="text-[13px] font-semibold text-ink-800">Set up</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        ) : null}
              </View>
            </View>
          </View>
        );
      }
      return (
      <View className="mt-4 gap-5">
        {attTotal ? (
        <Pressable
          onPress={() => selectStudentTab("attendance")}
          accessibilityRole="button"
          accessibilityLabel="Open attendance"
          className="overflow-hidden rounded-2xl border border-ink-200 bg-white p-4"
        >
          <View className="flex-row gap-2">
            <View className="min-w-0 flex-1 rounded-xl bg-ink-50 px-3 py-2.5">
              <Text className="text-[11px] font-medium uppercase tracking-wide text-ink-500">Attendance</Text>
              <Text className={`mt-0.5 text-[20px] font-bold ${attPct === null ? "text-ink-400" : low ? "text-amber-700" : "text-emerald-700"}`}>
                {attPct === null ? "—" : `${attPct}%`}
              </Text>
            </View>
            <View className="min-w-0 flex-1 rounded-xl bg-ink-50 px-3 py-2.5">
              <Text className="text-[11px] font-medium uppercase tracking-wide text-ink-500">Absent</Text>
              <Text className={`mt-0.5 text-[20px] font-bold ${att.a ? "text-red-700" : "text-ink-900"}`}>
                {att.a}
                <Text className="text-[12px] font-medium text-ink-500"> {att.a === 1 ? "day" : "days"}</Text>
              </Text>
            </View>
            <View className="min-w-0 flex-1 rounded-xl bg-ink-50 px-3 py-2.5">
              <Text className="text-[11px] font-medium uppercase tracking-wide text-ink-500">{showFees ? "Fees" : "Present"}</Text>
              <Text
                className={`mt-0.5 text-[20px] font-bold ${showFees ? (owed ? "text-red-700" : "text-emerald-700") : "text-ink-900"}`}
                numberOfLines={1}
              >
                {showFees ? (owed ? selected.dueNow : "Paid up") : `${att.p}`}
                {!showFees ? <Text className="text-[12px] font-medium text-ink-500"> {att.p === 1 ? "day" : "days"}</Text> : null}
              </Text>
            </View>
          </View>
          {attPct !== null ? (
            <View className="mt-3.5">
              <View className="h-1.5 overflow-hidden rounded-full bg-ink-100">
                <View className={`h-full rounded-full ${low ? "bg-amber-400" : "bg-emerald-500"}`} style={{ width: `${attPct}%` }} />
              </View>
              <View className="mt-1.5 flex-row items-center justify-between">
                <Text className={`text-[12px] font-medium ${low ? "text-amber-700" : "text-ink-600"}`}>
                  {low ? `Below 75% · ${attTotal} days marked` : `On track · ${attTotal} days marked this session`}
                </Text>
                <Ionicons name="chevron-forward" size={14} color="#94a3b8" />
              </View>
            </View>
          ) : (
            <Text className="mt-2 text-[12px] text-ink-500">No attendance marked yet this session</Text>
          )}
        </Pressable>
        ) : (
          <View className="flex-row overflow-hidden rounded-2xl border border-ink-200 bg-white">
            {showFees ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Open fees" onPress={() => selectStudentTab("fees")} className="min-w-0 flex-1 px-4 py-3.5">
                <Text className="text-[12px] font-medium text-ink-500">Fees</Text>
                <Text className={`mt-0.5 text-[18px] font-bold ${owed ? "text-red-700" : "text-emerald-700"}`} numberOfLines={1}>
                  {owed ? `${selected.dueNow} due` : "Paid up"}
                </Text>
                {owed && selected.overdueCount ? <Text className="text-[12px] text-red-700">{`${selected.overdueCount} overdue`}</Text> : null}
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open attendance"
              onPress={() => selectStudentTab("attendance")}
              className={`min-w-0 flex-1 px-4 py-3.5 ${showFees ? "border-l border-ink-100" : ""}`}
            >
              <Text className="text-[12px] font-medium text-ink-500">Attendance</Text>
              <Text className="mt-0.5 text-[15px] font-semibold text-ink-400" numberOfLines={1}>Not marked yet</Text>
            </Pressable>
          </View>
        )}

        <View className="flex-row justify-between">
          {actions.map((a) => (
            <Pressable
              key={a.label}
              disabled={!a.onPress}
              onPress={a.onPress}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              className={`flex-1 items-center gap-1.5 ${a.onPress ? "" : "opacity-40"}`}
            >
              <View className="h-[52px] w-[52px] items-center justify-center rounded-2xl" style={{ backgroundColor: a.bg }}>
                <Ionicons name={a.icon} size={22} color={a.fg} />
              </View>
              <Text className="text-[12px] font-semibold text-ink-800">{a.label}</Text>
            </Pressable>
          ))}
        </View>

        <View className="gap-2">
          <Text className="text-[13px] font-semibold text-ink-900">Family</Text>
          <View className="overflow-hidden rounded-2xl border border-ink-100 bg-white">
            <View className="flex-row items-center gap-3 p-3.5">
              <View className="h-10 w-10 items-center justify-center rounded-full bg-[#EEF3FF]">
                <Text className="text-[13px] font-bold text-[#1F45C7]">{initials}</Text>
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] font-semibold text-ink-900" numberOfLines={1}>{selected.parentId ? selected.parent || "Parent" : "No parent added"}</Text>
                <Text className="text-[13px] text-ink-500" numberOfLines={1}>
                  {selected.parentId ? `Parent · ${selected.parentPhone || "no phone"}` : "Edit the student and add a parent mobile to create a parent login."}
                </Text>
              </View>
              {selected.parentId && can(user, "users.loginAs") ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Log in as parent"
                  onPress={() => loginAsParent(selected.id, selected.parent || "the parent")}
                  className="h-9 flex-row items-center gap-1.5 rounded-lg border border-ink-200 px-2.5"
                >
                  <Ionicons name="log-in-outline" size={14} color="#334155" />
                  <Text className="text-[12px] font-medium text-ink-800">Log in as</Text>
                </Pressable>
              ) : null}
              {selected.parentId && can(user, "roles.manage") ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Change parent password"
                  onPress={() => setParentPasswordFor({ parentId: selected.parentId as string, name: selected.parent || "Parent" })}
                  className="h-9 flex-row items-center gap-1.5 rounded-lg border border-ink-200 px-2.5"
                >
                  <Ionicons name="key-outline" size={14} color="#334155" />
                  <Text className="text-[12px] font-medium text-ink-800">Password</Text>
                </Pressable>
              ) : null}
            </View>
            <SetPasswordModal
              open={Boolean(parentPasswordFor)}
              name={parentPasswordFor?.name || "Parent"}
              target={{ parentId: parentPasswordFor?.parentId }}
              onClose={() => setParentPasswordFor(null)}
              onDone={(message) => toast.show(message)}
            />
            {selected.parentEmail && !/\.invalid$/i.test(selected.parentEmail) ? (
              <View className="flex-row items-center gap-2.5 border-t border-ink-100 px-3.5 py-2.5">
                <Ionicons name="mail-outline" size={14} color="#94a3b8" />
                <Text className="min-w-0 flex-1 text-[13px] text-ink-700" numberOfLines={1}>{selected.parentEmail}</Text>
              </View>
            ) : null}
            {selected.parentAddress ? (
              <View className="flex-row items-center gap-2.5 border-t border-ink-100 px-3.5 py-2.5">
                <Ionicons name="location-outline" size={14} color="#94a3b8" />
                <Text className="min-w-0 flex-1 text-[13px] text-ink-700" numberOfLines={2}>{selected.parentAddress}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {!bare || !selfTeacher ? (
          <View className="gap-2">
            <Text className="text-[13px] font-semibold text-ink-900">School record</Text>
            <View className="rounded-2xl border border-ink-100 bg-white px-3.5">
              {!bare ? (
                <>
                  {row("Class · Roll", `${selected.classLabel}${selected.rollNumber ? ` · ${selected.rollNumber}` : ""}`)}
                  <View className="h-px bg-ink-100" />
                  {row("Admission no.", selected.admissionNo)}
                  <View className="h-px bg-ink-100" />
                </>
              ) : null}
              {!selfTeacher ? (
                <>
                  {row("Class teacher", teacherName || "Not assigned")}
                  <View className="h-px bg-ink-100" />
                </>
              ) : null}
              {row("Date of birth", dob ? `${dob.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}${age !== null ? ` · ${age} yrs` : ""}` : "Not added")}
              {!bare && (selected.path ?? []).length ? (
                <>
                  <View className="h-px bg-ink-100" />
                  <View className="flex-row items-center justify-between gap-3 py-2.5">
                    <Text className="text-[13px] text-ink-500">Stream</Text>
                    <View className="flex-row flex-wrap justify-end gap-1">
                      {selected.path!.map((p) => (
                        <Badge key={p} tone="clay">{p}</Badge>
                      ))}
                    </View>
                  </View>
                </>
              ) : null}
            </View>
          </View>
        ) : null}

        {(data?.school?.admissionForm ?? []).some((field) => !field.builtin && (field.visible || selected.admissionData?.[field.id])) ? (
          <DetailSection title="Admission details">
            <AdmissionDetails fields={data?.school?.admissionForm ?? []} values={selected.admissionData} />
          </DetailSection>
        ) : null}

        {latestIdCard || activeIdTemplate || can(user, "documents.manage") || can(user, "people.edit") ? (
        <View className="gap-2">
          <View className="flex-row items-center justify-between">
            <Text className="text-[13px] font-semibold text-ink-900">ID card</Text>
            <Pressable onPress={() => selectStudentTab("documents")} hitSlop={8}>
              <Text className="text-xs font-medium text-clay-600">All documents</Text>
            </Pressable>
          </View>
          <View className="flex-row items-center gap-3 rounded-xl border border-ink-100 bg-white p-3.5">
            <View className="h-10 w-10 items-center justify-center rounded-lg bg-[#EEF3FF]">
              <Ionicons name="id-card-outline" size={19} color="#1F45C7" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-semibold text-ink-900">
                {latestIdCard ? "Issued" : activeIdTemplate ? "Not issued yet" : "Template not set up"}
              </Text>
              <Text className="text-xs text-ink-500" numberOfLines={1}>
                {latestIdCard
                  ? `${latestIdCard.documentNumber} · ${new Date(latestIdCard.issuedAt).toLocaleDateString("en-IN")}`
                  : activeIdTemplate
                    ? "Ready to issue"
                    : "Approve the ID card template once"}
              </Text>
            </View>
            {latestIdCard ? (
              <Pressable onPress={() => void Linking.openURL(latestIdCard.documentUrl)} className="h-9 justify-center rounded-lg border border-ink-200 px-3">
                <Text className="text-[13px] font-semibold text-ink-800">Open</Text>
              </Pressable>
            ) : activeIdTemplate ? (
              <Pressable disabled={idCardPending} onPress={() => void issueStudentIdCard()} className={`h-9 justify-center rounded-lg bg-[#1F45C7] px-3 ${idCardPending ? "opacity-50" : ""}`}>
                <Text className="text-[13px] font-semibold text-white">{idCardPending ? "Issuing…" : "Issue"}</Text>
              </Pressable>
            ) : can(user, "documents.manage") || can(user, "people.edit") ? (
              <Pressable onPress={() => router.push("/letter" as never)} className="h-9 justify-center rounded-lg border border-ink-200 px-3">
                <Text className="text-[13px] font-semibold text-ink-800">Set up</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        ) : null}
        {!wide && can(user, "school.edit") ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Move out of school"
            onPress={() => setMoveOutOpen(true)}
            className="flex-row items-center gap-3 rounded-2xl border border-ink-100 bg-white px-4 py-3.5"
          >
            <Ionicons name="exit-outline" size={18} color="#B45309" />
            <View className="min-w-0 flex-1">
              <Text className="text-[15px] font-semibold text-ink-900">Move out of school</Text>
              <Text className="text-[13px] text-ink-500">Issue TC if needed · stops fees · can undo</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
          </Pressable>
        ) : null}
      </View>
      );
    })();
    const fileBody = (
      <>
        {overviewBody}
        <Modal
          open={fileEdit}
          title={`Edit ${selected.name}`}
          onClose={() => { setFileEdit(false); setFileError(""); }}
          wide
          sheetOnPhone
          footer={
            <View className="gap-2">
            {fileError ? (
              <View className="flex-row items-start gap-2 rounded-lg bg-red-50 px-3 py-2">
                <Ionicons name="alert-circle" size={15} color="#b91c1c" style={{ marginTop: 1 }} />
                <Text className="min-w-0 flex-1 text-xs leading-4 text-red-800">{fileError}</Text>
              </View>
            ) : null}
            {wide ? (
              <View className="flex-row justify-end gap-2">
                <Button variant="ghost" onPress={() => setFileEdit(false)}>
                  Cancel
                </Button>
                <Button onPress={saveFile}>Save changes</Button>
              </View>
            ) : (
              <Button onPress={saveFile} className="h-12 justify-center">
                Save changes
              </Button>
            )}
            </View>
          }
        >
          {editForm}
        </Modal>
      </>
    );
    const nextDue = selected.invoices?.find((inv) => inv.status !== "paid")?.due || "";
    const feesBody = (
      <View className="mt-5 gap-5">
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <View className={`flex-row items-stretch overflow-hidden rounded-xl border border-ink-100 bg-white ${wide ? "flex-wrap" : "w-full flex-wrap"}`}>
            {(
              [
                ["Outstanding", selected.dueNow || "₹0", (selected.dueAmount || 0) > 0 ? (selected.overdueCount ? "text-red-700" : "text-amber-800") : "text-green-700", selected.overdueCount ? `${selected.overdueCount} overdue` : ""],
                ["Next due", (selected.dueAmount || 0) > 0 ? nextDue || "—" : "—", "text-ink-900", ""],
                ["Paid", selected.paid || "₹0", "text-ink-900", ""],
                ["Billed", selected.billed || "₹0", "text-ink-900", ""],
              ] as const
            ).map(([label, value, tone, hint], n) => (
              <View
                key={label}
                className={
                  wide
                    ? `min-w-[104px] px-4 py-2.5 ${n ? "border-l border-ink-100" : ""}`
                    : `w-1/2 px-4 py-3 ${n % 2 ? "border-l border-ink-100" : ""} ${n > 1 ? "border-t border-ink-100" : ""}`
                }
              >
                <Text className="text-xs text-ink-500">{label}</Text>
                <Text className={`mt-0.5 text-base font-semibold ${tone}`}>{value}</Text>
                {hint ? <Text className="text-[11px] text-red-700">{hint}</Text> : null}
              </View>
            ))}
          </View>
          <View className={wide ? "flex-row flex-wrap justify-end gap-2" : "w-full flex-row gap-2"}>
            {can(user, "fees.collect") ? (
              <Button className={wide ? undefined : "flex-1"} variant="ghost" accessibilityLabel="New invoice" onPress={() => setAdhocOpen(true)}>
                New invoice
              </Button>
            ) : null}
            {can(user, "fees.collect") || can(user, "people.edit") ? (
              <Button className={wide ? undefined : "flex-1"} onPress={() => setPayOpen(true)}>Record payment</Button>
            ) : null}
          </View>
        </View>
        {selected.invoices?.length ? (
          <View>
            <View className="overflow-hidden rounded-xl border border-ink-100 bg-white">
              <View className="flex-row items-center justify-between border-b border-ink-100 px-3 py-2.5">
                <Text className="text-sm font-semibold text-ink-900">Invoices</Text>
                <Text className="text-xs text-ink-500">{selected.invoices.length}</Text>
              </View>
              {selected.invoices.map((inv, i) => {
                const paid = inv.status === "paid";
                const adhoc = inv.kind === "ADHOC";
                const lineCount = inv.lines?.length ?? 0;
                const showItems = adhoc && (lineCount > 1 || (lineCount === 1 && inv.lines![0].label !== inv.title));
                const partPaid = !paid && (inv.payments?.length ?? 0) > 0;
                const statusText = paid
                  ? "Paid"
                  : partPaid
                    ? inv.status === "overdue" ? "Part paid · Overdue" : "Part paid"
                    : inv.status === "overdue" ? "Overdue" : inv.status === "partial" ? "Partly paid" : "Due";
                return (
                  <View
                    key={inv.id}
                    className={`${wide ? "flex-row items-start justify-between gap-4" : "gap-3"} px-3 py-4 ${i ? "border-t border-ink-100" : ""}`}
                  >
                    <View className="min-w-0 flex-1">
                      <View className="flex-row items-center gap-2">
                        <Text className="shrink text-[15px] font-semibold text-ink-900" numberOfLines={wide ? 1 : 2}>{inv.title}</Text>
                        {adhoc ? (
                          <View className="rounded bg-ink-100 px-1.5 py-0.5">
                            <Text className="text-[10px] font-semibold uppercase tracking-wide text-ink-700">One-off</Text>
                          </View>
                        ) : null}
                        {!wide ? <Text className="ml-auto pl-2 text-[15px] font-semibold text-ink-900">{inv.amount}</Text> : null}
                      </View>
                      <View className="mt-1 flex-row items-center justify-between gap-2">
                        <Text className="min-w-0 flex-1 text-xs text-ink-600">
                          {paid ? `Paid ${inv.paid}` : partPaid ? `Paid ${inv.paid} · ${inv.remaining} left · Due ${inv.due}` : `Due ${inv.due}`}
                          {!paid && !partPaid && inv.remaining && inv.remaining !== inv.amount ? ` · ${inv.remaining} left` : ""}
                          {!paid && inv.lateLabel ? ` · ${inv.lateLabel}` : ""}
                        </Text>
                        {!wide ? (
                          <Badge tone={paid ? "leaf" : inv.status === "overdue" ? "danger" : "warn"}>{statusText}</Badge>
                        ) : null}
                      </View>
                      <InvoiceReceipts
                        payments={inv.payments}
                        onOpen={(url, label) => setResultDoc({ url, title: `${label} · ${selected.name}` })}
                        canCancel={can(user, "fees.collect")}
                        className="mt-2"
                        onChanged={async (message) => {
                          toast.show(message);
                          await reload();
                        }}
                      />
                      {showItems || inv.note || inv.attachments?.length ? (
                        <View className="mt-2.5 gap-2 rounded-lg bg-ink-50 px-3 py-2.5">
                          {showItems
                            ? (inv.lines ?? []).map((line, n) => (
                                <View key={`${line.label}-${n}`} className="flex-row justify-between gap-3">
                                  <Text className="min-w-0 flex-1 text-xs text-ink-700" numberOfLines={1}>{line.label}</Text>
                                  <Text className="text-xs text-ink-700">{inr(line.amount)}</Text>
                                </View>
                              ))
                            : null}
                          {inv.note ? (
                            <View className="flex-row gap-1.5">
                              <Ionicons name="chatbubble-ellipses-outline" size={13} color="#64748B" style={{ marginTop: 1 }} />
                              <Text className="min-w-0 flex-1 text-xs text-ink-700" numberOfLines={3}>{inv.note}</Text>
                            </View>
                          ) : null}
                          {inv.attachments?.length ? (
                            <View className="flex-row flex-wrap gap-1.5">
                              {inv.attachments.map((file) => (
                                <Pressable
                                  key={file.path}
                                  accessibilityRole="link"
                                  accessibilityLabel={`Open ${file.name}`}
                                  onPress={() => void openSalaryProof(token, file.path).catch((e) => toast.show(e instanceof Error ? e.message : "Could not open the file."))}
                                  className="flex-row items-center gap-1.5 rounded-full border border-ink-200 bg-white px-2.5 py-1"
                                  style={Platform.OS === "web" ? ({ outlineStyle: "none" } as unknown as ViewStyle) : undefined}
                                >
                                  <Ionicons name={/\.pdf$/i.test(file.name) ? "document-text-outline" : "image-outline"} size={13} color="#1F45C7" />
                                  <Text className="max-w-[160px] text-xs font-medium text-ink-800" numberOfLines={1}>{file.name}</Text>
                                </Pressable>
                              ))}
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                    <View className={wide ? "items-end gap-2" : "flex-row-reverse items-center justify-between gap-3"}>
                      {wide ? (
                        <View className="flex-row items-center gap-2">
                          <Text className="text-[15px] font-semibold text-ink-900">{inv.amount}</Text>
                          <Badge tone={paid ? "leaf" : inv.status === "overdue" ? "danger" : "warn"}>
                            {statusText}
                          </Badge>
                        </View>
                      ) : null}
                      <View className="flex-row flex-wrap justify-end gap-1.5">
                        {Platform.OS === "web" ? (
                          createElement(
                            "button",
                            {
                              type: "button",
                              onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
                                event.preventDefault();
                                event.stopPropagation();
                                void openFeeDocument(inv, false);
                              },
                              style: {
                                alignItems: "center",
                                background: "#fff",
                                border: "1px solid #CBD5E1",
                                borderRadius: 6,
                                color: "#2563eb",
                                cursor: "pointer",
                                display: "flex",
                                flexDirection: "row",
                                font: "inherit",
                                fontSize: 12,
                                fontWeight: 600,
                                gap: 4,
                                padding: "4px 8px",
                                position: "relative",
                                userSelect: "none",
                                zIndex: 1,
                              },
                            },
                            createElement(Ionicons, { name: "document-text-outline", size: 14, color: "#1d4ed8" }),
                            "Invoice"
                          )
                        ) : (
                          <Pressable
                            onPress={() => {
                              void openFeeDocument(inv, false);
                            }}
                            className="flex-row items-center gap-1 rounded-md border border-ink-200 px-2 py-1"
                          >
                            <Ionicons name="document-text-outline" size={14} color="#1d4ed8" />
                            <Text className="text-xs font-medium text-clay-600">Invoice</Text>
                          </Pressable>
                        )}
                        {paid ? (
                          Platform.OS === "web" ? (
                            createElement(
                              "button",
                              {
                                type: "button",
                                onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  void openFeeDocument(inv, true);
                                },
                                style: {
                                  alignItems: "center",
                                  background: "#fff",
                                  border: "1px solid #CBD5E1",
                                  borderRadius: 6,
                                  color: "#15803d",
                                  cursor: "pointer",
                                  display: "flex",
                                  flexDirection: "row",
                                  font: "inherit",
                                  fontSize: 12,
                                  fontWeight: 600,
                                  gap: 4,
                                  padding: "4px 8px",
                                  position: "relative",
                                  userSelect: "none",
                                  zIndex: 1,
                                },
                              },
                              createElement(Ionicons, { name: "receipt-outline", size: 14, color: "#15803d" }),
                              "Receipt"
                            )
                          ) : (
                            <Pressable
                              onPress={() => void openFeeDocument(inv, true)}
                              className="flex-row items-center gap-1 rounded-md border border-ink-200 px-2 py-1"
                            >
                              <Ionicons name="receipt-outline" size={14} color="#15803d" />
                              <Text className="text-xs font-medium text-green-700">Receipt</Text>
                            </Pressable>
                          )
                        ) : null}
                      </View>
                      {inv.canCancel && can(user, "fees.collect") ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={cancellingInvoiceId === inv.id}
                          onPress={() => cancelAdhocInvoice(inv.id, inv.title)}
                          hitSlop={6}
                        >
                          <Text className="text-xs text-ink-500">{cancellingInvoiceId === inv.id ? "Cancelling..." : "Cancel invoice"}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        ) : (
          <Text className="mt-3 text-sm text-ink-700">
            No bills yet. Generate payment, then run fees for {selected.classLabel}.
          </Text>
        )}
      </View>
    );
    const attendanceCounts = (selected.attendance ?? []).reduce(
      (acc, row) => {
        if (row.status === "PRESENT") acc.present += 1;
        else if (row.status === "ABSENT") acc.absent += 1;
        else if (row.status === "LATE") acc.late += 1;
        return acc;
      },
      { present: 0, absent: 0, late: 0 }
    );
    const attendanceMarked = attendanceCounts.present + attendanceCounts.absent + attendanceCounts.late;
    const attendancePctValue = attendanceMarked
      ? `${Math.round((attendanceCounts.present / attendanceMarked) * 100)}%`
      : "Not marked";
    const attendanceBody = (
      <View className="mt-5 gap-4">
        <View className="flex-row flex-wrap gap-3">
          <MetricTile label="Attendance" value={attendancePctValue} />
          <MetricTile label="Present" value={String(attendanceCounts.present)} tone="leaf" />
          <MetricTile label="Absent" value={String(attendanceCounts.absent)} tone={attendanceCounts.absent ? "warn" : "ink"} />
        </View>
        {attendanceMarked ? (
          <View className="gap-2 rounded-xl border border-ink-100 bg-white p-4">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-semibold text-ink-900">This session</Text>
              <Text className="text-xs text-ink-500">{attendanceMarked} days marked</Text>
            </View>
            <View className="h-2 flex-row overflow-hidden rounded-full bg-ink-100">
              <View className="bg-emerald-500" style={{ flex: attendanceCounts.present }} />
              <View className="bg-amber-400" style={{ flex: attendanceCounts.late }} />
              <View className="bg-red-400" style={{ flex: attendanceCounts.absent }} />
            </View>
            <View className="flex-row flex-wrap gap-x-4 gap-y-1">
              <Text className="text-xs text-ink-600">● Present {attendanceCounts.present}</Text>
              {attendanceCounts.late ? <Text className="text-xs text-ink-600">● Late {attendanceCounts.late}</Text> : null}
              <Text className="text-xs text-ink-600">● Absent {attendanceCounts.absent}</Text>
            </View>
            {attendanceCounts.present / attendanceMarked < 0.75 ? (
              <View className="mt-1 flex-row items-start gap-2 rounded-lg bg-red-50 px-3 py-2">
                <Ionicons name="alert-circle-outline" size={15} color="#b91c1c" style={{ marginTop: 1 }} />
                <Text className="min-w-0 flex-1 text-xs leading-5 text-red-800">Below the 75% needed. Consider calling the parent.</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View className="rounded-xl bg-ink-50 p-4">
            <Text className="text-sm text-ink-700">No attendance marked yet this session.</Text>
          </View>
        )}
      </View>
    );
    /** Published result: open the same link the parent gets. With fees on hold that link shows the fee notice, so open the office copy instead. */
    async function openResultLink(seriesId: string, seriesName: string) {
      if (!selected) return;
      const title = `${seriesName} · ${selected.name}`;
      try {
        const res = await act<{ url: string; feeHold?: boolean }>(token, "resultShareLink", { studentId: selected.id, seriesId });
        if (!res.feeHold) {
          setResultDoc({ url: res.url, title });
          return;
        }
        // Fees on hold: the parent link shows a fee notice, so show the office copy.
        toast.show("Fees are pending, so the parent link shows a fee notice. Showing the office copy.");
        if (Platform.OS === "web" && typeof URL !== "undefined") {
          const html = await fetchMarksheetHtml(token, { seriesId, studentId: selected.id });
          setResultDoc({ url: URL.createObjectURL(new Blob([html], { type: "text/html" })), title });
        } else {
          await openMarksheetPdf(token, { seriesId, studentId: selected.id });
        }
      } catch (error) {
        toast.show(error instanceof Error ? error.message : "Could not open the result.");
      }
    }
    async function shareResultOnWhatsApp(seriesId: string, seriesName: string) {
      if (!selected) return;
      // Open the window first: browsers block pop-ups that open after an await.
      const tab = Platform.OS === "web" && typeof window !== "undefined" ? window.open("", "_blank") : null;
      try {
        const res = await act<{ url: string }>(token, "resultShareLink", { studentId: selected.id, seriesId });
        const school = data?.school?.name || "School";
        const text = `Dear Parent, ${selected.name}'s ${seriesName} result (${selected.classLabel}) is ready.\n\nView or download the result: ${res.url}\n\n— ${school}`;
        const href = whatsappHref(selected.parentPhone, text) || `https://wa.me/?text=${encodeURIComponent(text)}`;
        if (tab) tab.location.href = href;
        else await Linking.openURL(href);
      } catch (error) {
        tab?.close();
        toast.show(error instanceof Error ? error.message : "Could not create the result link.");
      }
    }
    const reportsBody = (
      <View className="mt-5 gap-4">
        <View>
          <Text className="text-sm font-semibold text-ink-900">Exams & reports</Text>
          <Text className="mt-1 text-xs text-ink-700">{selected.classLabel} · {classSittings.find((s) => s.sessionId === yearSession)?.sessionLabel || "Current session"}</Text>
        </View>
        {year?.entered ? (
          <Text className="text-sm text-ink-800">
            Year {year.pct}%
            {year.grade ? ` · ${year.grade}` : ""} · {year.entered} sitting{year.entered === 1 ? "" : "s"}
          </Text>
        ) : null}
        {classSittings.length ? (
          <View className="overflow-hidden rounded-md bg-white">
            {classSittings.map((series, i) => {
              const resultsOut = series.exams.filter((e) => e.workflowStatus === "PUBLISHED" || e.resultsPublishedAt).length;
              const allOut = series.exams.length > 0 && resultsOut === series.exams.length;
              const score = studentSeriesScore(
                selected.id,
                series.exams,
                series.marks,
                examPack?.policy ?? { bands: [], passPercent: 33, showRank: false, reportCardPaidMonths: 0 }
              );
              return (
                <Pressable
                  key={series.id}
                  onPress={() => {
                    if (allOut) {
                      void openResultLink(series.id, series.name);
                      return;
                    }
                    setOpenCard({
                      school: examPack?.school ?? data?.school ?? {},
                      seriesName: series.name,
                      sessionLabel: series.sessionLabel,
                      classLabel: selected.classLabel,
                      student: {
                        id: selected.id,
                        name: selected.name,
                        rollNumber: selected.rollNumber,
                        admissionNo: selected.admissionNo,
                        parentName: selected.parent,
                        attendance: selected.attendance ?? [],
                      },
                      classmates: classmates.map((s) => ({ id: s.id, name: s.name })),
                      exams: series.exams,
                      marks: series.marks,
                      policy: examPack?.policy ?? { bands: [], passPercent: 33, showRank: false, reportCardPaidMonths: 0 },
                    });
                  }}
                  className={`flex-row items-center justify-between gap-3 px-3 py-3 ${i ? "border-t border-ink-100" : ""}`}
                >
                  <View className="flex-1">
                    <Text className="text-sm font-medium text-ink-900">{series.name}</Text>
                    <Text className="mt-1 text-xs text-ink-700">
                      {series.sessionLabel}
                      {score.entered ? ` · ${score.pct}%${score.grade ? ` · ${score.grade}` : ""}` : " · no marks"}
                    </Text>
                  </View>
                  {allOut ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Send ${series.name} result on WhatsApp`}
                      hitSlop={6}
                      onPress={() => void shareResultOnWhatsApp(series.id, series.name)}
                      className="h-8 flex-row items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3"
                    >
                      <Ionicons name="logo-whatsapp" size={14} color="#16a34a" />
                      <Text className="text-xs font-semibold text-emerald-700">Send</Text>
                    </Pressable>
                  ) : null}
                  {allOut ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`View ${series.name} result`}
                      hitSlop={6}
                      onPress={() => void openResultLink(series.id, series.name)}
                      className="h-8 flex-row items-center gap-1.5 rounded-full bg-[#1F45C7] px-3"
                    >
                      <Ionicons name="eye-outline" size={14} color="#FFFFFF" />
                      <Text className="text-xs font-semibold text-white">View</Text>
                    </Pressable>
                  ) : (
                    <Badge tone="ink">{resultsOut ? `${resultsOut}/${series.exams.length} published` : "not published"}</Badge>
                  )}
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Text className="mt-2 text-sm text-ink-700">No sitting for {selected.classLabel} yet. Add one on Exams.</Text>
        )}
      </View>
    );
    const canUploadDocuments = can(user, "documents.issue") || can(user, "people.edit") || can(user, "school.edit");
    const admissionValues = selected.admissionData || {};
    // Driven by the school's admission form; nothing hard-coded here.
    const admissionDocFields = (data?.school?.admissionForm ?? []).filter(
      (field) => field.type === "file" && !field.builtin && (field.visible || admissionValues[field.id])
    );
    const uploadedCount = admissionDocFields.filter((field) => admissionValues[field.id]).length;
    const issueButton =
      data && canUploadDocuments ? (
        <QuickDocumentButton
          data={data}
          subjectType="STUDENT"
          subjectId={selected.id}
          subjectLabel={selected.name}
          allowedTypes={["STUDENT_ID", "BONAFIDE", "STUDY_CERTIFICATE", "DOB_CERTIFICATE", "CHARACTER_CERTIFICATE", "ATTENDANCE_CERTIFICATE", "PROMOTION_CERTIFICATE", "TRANSFER_CERTIFICATE", "NO_DUES", "GATE_PASS", "LIBRARY_CARD", "TRANSPORT_CARD", "BUS_PASS", "CUSTOM_LETTER"]}
        />
      ) : null;
    const bonafideButton = canUploadDocuments ? (
      <BonafideButton
        student={{ id: selected.id, name: selected.name }}
        documentData={{ school: data?.school, student: selected }}
        former={pastPeople.some((row) => row.id === selected.id)}
        onIssued={reload}
      />
    ) : null;
    const documentsBody = (
      <View className="mt-5 gap-6">
        {admissionDocFields.length ? (
          <View className="gap-2">
            <View className="flex-row items-end justify-between gap-3">
              <Text className="text-[13px] font-semibold text-ink-900">From admission</Text>
              <Text className={`text-xs ${uploadedCount < admissionDocFields.length ? "font-semibold text-amber-700" : "text-ink-500"}`}>
                {uploadedCount}/{admissionDocFields.length} uploaded
              </Text>
            </View>
            <View className="overflow-hidden rounded-xl border border-ink-100 bg-white">
              {admissionDocFields.map((field, index) => (
                <AdmissionDocumentRow
                  key={field.id}
                  field={field}
                  path={admissionValues[field.id]}
                  first={index === 0}
                  pending={documentUploadPending === field.id}
                  canUpload={can(user, "people.edit")}
                  onUpload={() => void uploadAdmissionDocument(field)}
                />
              ))}
            </View>
          </View>
        ) : null}

        <View className="gap-2">
          <View className="flex-row items-center justify-between gap-3">
            <Text className="text-[13px] font-semibold text-ink-900">Issued by school</Text>
            <View className="flex-row items-center gap-2">
              {bonafideButton}
              {studentDocs.length ? issueButton : null}
            </View>
          </View>
          {studentDocs.length ? (
            <View className="overflow-hidden rounded-xl border border-ink-100 bg-white">
              {studentDocs.map((doc, index) => (
                <Pressable
                  key={doc.id}
                  onPress={() => openInNewTab(doc.documentUrl)}
                  className={`flex-row items-center gap-3 px-3.5 py-3 active:bg-ink-50 ${index ? "border-t border-ink-100" : ""}`}
                >
                  <View className="h-9 w-9 items-center justify-center rounded-lg bg-[#EEF3FF]">
                    <Ionicons name="document-text-outline" size={17} color="#1F45C7" />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm font-medium text-ink-900" numberOfLines={1}>{doc.uploadLabel || docTypeLabel(doc.type)}</Text>
                    <Text className="mt-0.5 text-xs text-ink-500" numberOfLines={1}>
                      {`${new Date(doc.issuedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · ${doc.documentNumber}`}
                    </Text>
                  </View>
                  <Ionicons name="open-outline" size={15} color="#94a3b8" />
                </Pressable>
              ))}
            </View>
          ) : (
            <View className="items-center gap-2 rounded-2xl border border-dashed border-ink-200 px-5 py-8">
              <View className="h-12 w-12 items-center justify-center rounded-full bg-[#EEF3FF]">
                <Ionicons name="ribbon-outline" size={22} color="#1F45C7" />
              </View>
              <Text className="text-[15px] font-semibold text-ink-900">Nothing issued yet</Text>
              <Text className="text-center text-xs leading-5 text-ink-500">
                ID card, bonafide, transfer certificate and more. Made from {selected.name.split(" ")[0]}'s record in one tap.
              </Text>
              {issueButton ? <View className="mt-2">{issueButton}</View> : null}
            </View>
          )}
        </View>

        {!admissionDocFields.length ? (
          <Text className="text-[11px] leading-4 text-ink-400">
            Want parents to upload birth certificates or photos? Add file fields to the admission form in Settings.
          </Text>
        ) : null}
      </View>
    );
    const tabBody =
      showFees && fileTab === "fees"
        ? feesBody
        : fileTab === "attendance"
          ? attendanceBody
          : fileTab === "reports"
            ? reportsBody
            : fileTab === "documents"
              ? documentsBody
              : fileBody;
    if (bare) {
      return (
        <View className="px-5 pb-6">
          {header}
          {tabBody}
        </View>
      );
    }
    const paneBody =
      (
        <ScrollView
          className="min-h-0 flex-1"
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="pb-10"
          style={Platform.OS === "web" ? ({ overflow: "auto" } as unknown as ViewStyle) : undefined}
        >
          {tabBody}
        </ScrollView>
      );
    return (
      <Card className="min-h-0 flex-1 overflow-hidden border-transparent p-6 shadow-sm">
        {header}
        {paneBody}
      </Card>
    );
  }

  function TeacherPane({ bare }: { bare?: boolean }) {
    if (!selectedTeacher) {
      return <Empty title="Pick a teacher" body="Contact and class details show here." />;
    }
    const body = fileEdit ? (
      <View className="mt-4 gap-3">
        <Field label="Name">
          <Input value={edit.name ?? selectedTeacher.name} onChangeText={(v) => setEdit((p) => ({ ...p, name: v }))} />
        </Field>
        <Field label="Email">
          <Input autoCapitalize="none" value={edit.email ?? selectedTeacher.email} onChangeText={(v) => setEdit((p) => ({ ...p, email: v }))} />
        </Field>
        <Field label="Mobile">
          <Input keyboardType="phone-pad" value={edit.phone ?? selectedTeacher.phone ?? ""} onChangeText={(v) => setEdit((p) => ({ ...p, phone: v }))} />
        </Field>
        <Field label="Qualification">
          <Input value={edit.qualification ?? selectedTeacher.qualification ?? ""} onChangeText={(v) => setEdit((p) => ({ ...p, qualification: v }))} />
        </Field>
        {canChangeManager(user, selectedTeacher.managerId) ? (
          <Field label="Reports to">
            <ManagerPicker
              user={user}
              managers={data?.managers ?? []}
              value={edit.managerId ?? selectedTeacher.managerId ?? ""}
              onPick={(id) => setEdit((p) => ({ ...p, managerId: id }))}
            />
          </Field>
        ) : null}
        <View className="flex-row justify-end gap-2">
          <Button variant="ghost" onPress={() => setFileEdit(false)}>
            Cancel
          </Button>
          <Button onPress={saveFile}>Save</Button>
        </View>
      </View>
    ) : (
      <>
        <View className="flex-row items-start justify-between gap-2">
          <View className="min-w-0 flex-1">
            <Text className="text-2xl font-semibold text-ink-900">{selectedTeacher.name}</Text>
            <Text className="mt-1 text-sm text-ink-700">
              {selectedTeacher.employeeId}
              {selectedTeacher.classLabels?.length ? ` · ${selectedTeacher.classLabels.join(", ")}` : ""}
            </Text>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {data ? <QuickDocumentButton data={data} subjectType="EMPLOYEE" subjectId={selectedTeacher.id} subjectLabel={selectedTeacher.name} allowedTypes={["EMPLOYEE_ID", "SALARY_SLIP", "OFFER_LETTER", "APPOINTMENT_LETTER", "CONFIRMATION_LETTER", "EXPERIENCE_CERTIFICATE", "RELIEVING_LETTER", "SERVICE_CERTIFICATE", "LEAVE_APPROVAL", "DISCIPLINARY_LETTER", "CUSTOM_LETTER"]} /> : null}
            {can(user, "people.edit") || can(user, "staff.edit") ? (
              <Pencil
                onPress={() => {
                  setEdit({
                    name: selectedTeacher.name,
                    email: selectedTeacher.email,
                    phone: selectedTeacher.phone || "",
                    qualification: selectedTeacher.qualification || "",
                    managerId: selectedTeacher.managerId || "",
                  });
                  setFileEdit(true);
                }}
              />
            ) : null}
          </View>
        </View>
        <View className="mt-4">
          <FactRow label="Email" value={selectedTeacher.email} />
          <FactRow label="Mobile" value={selectedTeacher.phone || "—"} />
          <FactRow label="Role" value={selectedTeacher.role || "Teacher"} />
          <FactRow label="Qualification" value={selectedTeacher.qualification || "—"} />
          <FactRow label="Reports to" value={selectedTeacher.managerName || "—"} />
        </View>
      </>
    );
    if (bare) return <View className="px-5 pb-6">{body}</View>;
    return <Card className="min-h-0 flex-1 overflow-hidden border-transparent p-6 shadow-sm">{body}</Card>;
  }

  function ParentPane({ bare }: { bare?: boolean }) {
    if (!selectedParent) {
      return <Empty title="Pick a parent" body="Contact and children show here." />;
    }
    const kids = Array.isArray(selectedParent.children) ? selectedParent.children : [];
    const childRecords = people.filter((student) => student.parentId === selectedParent.id);
    const childCards = childRecords.length
      ? childRecords
      : kids.map((kid) => people.find((student) => student.id === kid.id)).filter((student): student is (typeof people)[number] => Boolean(student));
    const totalDue = childCards.reduce((sum, child) => sum + (child.dueAmount || 0), 0);
    const body = fileEdit ? (
      <View className="mt-4 gap-3">
        <Field label="Name">
          <Input value={edit.name ?? selectedParent.name} onChangeText={(v) => setEdit((p) => ({ ...p, name: v }))} />
        </Field>
        <Field label="Email">
          <Input autoCapitalize="none" value={edit.email ?? selectedParent.email} onChangeText={(v) => setEdit((p) => ({ ...p, email: v }))} />
        </Field>
        <Field label="Phone">
          <Input keyboardType="phone-pad" value={edit.phone ?? selectedParent.phone} onChangeText={(v) => setEdit((p) => ({ ...p, phone: v }))} />
        </Field>
        <Field label="Address">
          <Input value={edit.address ?? selectedParent.street ?? selectedParent.address ?? ""} onChangeText={(v) => setEdit((p) => ({ ...p, address: v }))} />
        </Field>
        <View className="flex-row justify-end gap-2">
          <Button variant="ghost" onPress={() => setFileEdit(false)}>
            Cancel
          </Button>
          <Button onPress={saveFile}>Save</Button>
        </View>
      </View>
    ) : (
      <>
        <View className="flex-row items-start justify-between gap-2">
          <Text className="min-w-0 flex-1 text-2xl font-semibold text-ink-900">{selectedParent.name}</Text>
          {can(user, "people.edit") ? (
            <Pencil
              onPress={() => {
                setEdit({
                  name: selectedParent.name,
                  email: selectedParent.email,
                  phone: selectedParent.phone,
                  address: selectedParent.street || selectedParent.address || "",
                  city: selectedParent.city || "",
                  state: selectedParent.state || "",
                  pincode: selectedParent.pincode || "",
                });
                setFileEdit(true);
              }}
            />
          ) : null}
        </View>
        <View className="mt-4">
          <FactRow label="Email" value={selectedParent.email} />
          <FactRow label="Phone" value={selectedParent.phone || "—"} />
          <FactRow label="Address" value={selectedParent.address || "—"} />
        </View>
        <View className="mt-4 flex-row items-center justify-between">
          <View>
            <Text className="text-xs font-medium uppercase tracking-wide text-ink-700">Children</Text>
            <Text className="mt-0.5 text-xs text-ink-700">
              {childCards.length || kids.length} {(childCards.length || kids.length) === 1 ? "student" : "students"}
              {showFees ? ` · ${totalDue > 0 ? `₹${Math.round(totalDue).toLocaleString("en-IN")} due` : "no dues"}` : ""}
            </Text>
          </View>
          {can(user, "fees.collect") ? (
            <Pressable onPress={() => setPayOpen(true)} className="py-1">
              <Text className="text-sm font-medium text-clay-600">Collect all dues</Text>
            </Pressable>
          ) : null}
        </View>
        {childCards.length ? (
          <View className="mt-3 gap-2">
            {childCards.map((child) => {
              const classTeacherNames = teachersAll
                .filter((teacher) => teacher.classIds?.includes(child.classId || ""))
                .map((teacher) => teacher.name)
                .join(", ");
              const openBills = (child.invoices || []).filter((invoice) => invoice.status !== "paid" && (invoice.dueNow || 0) > 0);
              return (
                <Pressable
                  key={child.id}
                  onPress={() => {
                    selectStudent(child.id);
                  }}
                  className="rounded-md border border-ink-100 bg-ink-50 px-3 py-3"
                >
                  <View className="flex-row items-start justify-between gap-3">
                    <View className="min-w-0 flex-1">
                      <View className="flex-row flex-wrap items-center gap-2">
                        <Text className="text-base font-semibold text-ink-900" numberOfLines={1}>{child.name}</Text>
                        {showFees ? <FeeText label={child.feeLabel} tone={child.feeTone} /> : null}
                      </View>
                      <Text className="mt-1 text-sm text-ink-800">{studentMetaLine(child)}</Text>
                      {child.born ? <Text className="mt-0.5 text-xs text-ink-700">Born {child.born}</Text> : null}
                    </View>
                    {showFees ? <MoneyText amount={child.dueAmount || 0} /> : null}
                  </View>
                  <View className="mt-3 flex-row flex-wrap gap-x-6 gap-y-2 border-t border-ink-100 pt-3">
                    <View className="min-w-[42%] flex-1">
                      <Text className="text-xs text-ink-700">Class teacher</Text>
                      <Text className="mt-0.5 text-sm font-medium text-ink-900">{classTeacherNames || "Not assigned"}</Text>
                    </View>
                    <View className="min-w-[42%] flex-1">
                      <Text className="text-xs text-ink-700">Open bills</Text>
                      <Text className="mt-0.5 text-sm font-medium text-ink-900">
                        {showFees ? `${openBills.length} ${openBills.length === 1 ? "month" : "months"}` : "Fees hidden"}
                      </Text>
                    </View>
                    <View className="min-w-[42%] flex-1">
                      <Text className="text-xs text-ink-700">Parent phone</Text>
                      <Text className="mt-0.5 text-sm font-medium text-ink-900">{child.parentPhone || selectedParent.phone || "Not provided"}</Text>
                    </View>
                    <View className="min-w-[42%] flex-1">
                      <Text className="text-xs text-ink-700">Parent email</Text>
                      <Text className="mt-0.5 text-sm font-medium text-ink-900" numberOfLines={1}>
                        {child.parentEmail || selectedParent.email || "Not provided"}
                      </Text>
                    </View>
                  </View>
                  <View className="mt-3 flex-row justify-end">
                    <Text className="text-sm font-medium text-clay-600">Open student record</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : kids.length ? (
          kids.map((c) => (
            <Pressable
              key={c.id}
              onPress={() => {
                selectStudent(c.id);
              }}
              className="flex-row items-center justify-between border-b border-ink-100 py-2.5"
            >
              <Text className="text-sm text-ink-900">{c.name}</Text>
              <Text className="text-xs text-ink-700">{c.classLabel}</Text>
            </Pressable>
          ))
        ) : (
          <Text className="mt-2 text-sm text-ink-700">{childText(selectedParent.children) || "—"}</Text>
        )}
      </>
    );
    if (bare) return <View className="px-5 pb-6">{body}</View>;
    return <Card className="min-h-0 flex-1 overflow-hidden border-transparent p-6 shadow-sm">{body}</Card>;
  }

  // Render helpers are called as functions, not used as JSX components: as components they get a new identity on
  // every render of this board, so React remounted them and the Edit modal slid in again on each change ("jumping").
  function FilePane({ bare }: { bare?: boolean }) {
    if (kind === "teacher") return TeacherPane({ bare });
    if (kind === "parent") return ParentPane({ bare });
    return StudentPane({ bare });
  }

  const listEmpty =
    (!showStudents || !filtered.length) &&
    (!showTeachers || !filteredTeachers.length) &&
    (!showParents || !filteredParents.length);
  const visibleCount = showStudents ? filtered.length : showParents ? filteredParents.length : filteredTeachers.length;
  const visibleNoun = showStudents ? "student" : showParents ? "parent" : "employee";

  // One virtualized list: only the rows on screen are built, so opening People doesn't freeze the UI thread.
  type PeopleListRow =
    | { kind: "student"; item: (typeof sortedStudents)[number] }
    | { kind: "teacher"; item: (typeof filteredTeachers)[number] }
    | { kind: "parent"; item: (typeof filteredParents)[number] };
  const peopleRows: PeopleListRow[] = [
    ...(showStudents ? sortedStudents.map((item) => ({ kind: "student" as const, item })) : []),
    ...(showTeachers ? filteredTeachers.map((item) => ({ kind: "teacher" as const, item })) : []),
    ...(showParents ? filteredParents.map((item) => ({ kind: "parent" as const, item })) : []),
  ];
  const peopleList = (
    <Card
      className={wide ? "min-h-0 overflow-hidden border-transparent shadow-sm" : "-mx-6 min-h-0 flex-1 overflow-hidden rounded-none border-x-0 border-b-0 border-t-ink-100 shadow-none"}
      style={wide ? { width: 372 } : undefined}
    >
      {listTools}
      {listEmpty ? (
        <Text className="px-4 py-10 text-center text-sm text-ink-700">No people match that filter.</Text>
      ) : (
        <FlatList<PeopleListRow>
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1 }}
          contentContainerStyle={wide ? undefined : { paddingBottom: 96 }}
          data={peopleRows}
          extraData={picked}
          keyExtractor={(row) => `${row.kind}-${row.item.id}`}
          initialNumToRender={14}
          maxToRenderPerBatch={14}
          windowSize={7}
          renderItem={({ item: row }) => {
            if (row.kind === "student") {
              const s = row.item;
              const on = picked?.kind === "student" && picked.id === s.id;
              return (
                <Pressable
                  key={`student-${s.id}`}
                  onPress={() => selectStudent(s.id)}
                  className={
                    wide
                      ? `mx-2 mb-1 flex-row items-center gap-3 rounded-md px-3 py-2.5 ${on ? "bg-blue-50" : "bg-white"}`
                      : `flex-row items-center gap-3 border-b border-ink-50 px-5 py-3 active:bg-ink-50 ${on ? "bg-blue-50" : "bg-white"}`
                  }
                >
                  <StudentAvatar name={s.name} photo={s.admissionData?.studentPhoto} size={wide ? 36 : 42} on={on} />
                  <View className="min-w-0 flex-1">
                    <Text className={`font-medium text-ink-900 ${wide ? "" : "text-[15px]"}`} numberOfLines={1}>{s.name}</Text>
                    <Text className={`mt-0.5 ${wide ? "text-xs text-ink-700" : "text-[13px] text-ink-500"}`} numberOfLines={1}>
                      {studentMetaLine(s)}
                    </Text>
                  </View>
                  {showFees ? <FeeText label={s.feeLabel} tone={s.feeTone} /> : null}
                </Pressable>
              );
            }
            if (row.kind === "teacher") {
              const t = row.item;
              const on = picked?.kind === "teacher" && picked.id === t.id;
              return (
                <Pressable
                  key={`teacher-${t.id}`}
                  onPress={() => setPicked({ kind: "teacher", id: t.id })}
                  className={`border-l-2 px-4 py-3 ${on ? "border-l-clay-500 bg-blue-50" : "border-l-transparent"}`}
                >
                  <Text className="font-medium text-ink-900">{t.name}</Text>
                  <Text className="mt-0.5 text-xs text-ink-700">
                    {t.employeeId}
                    {t.managerName ? ` · Reports to ${t.managerName}` : ""}
                  </Text>
                </Pressable>
              );
            }
            const p = row.item;
            const on = picked?.kind === "parent" && picked.id === p.id;
            return (
              <Pressable
                key={`parent-${p.id}`}
                onPress={() => setPicked({ kind: "parent", id: p.id })}
                className={`border-l-2 px-4 py-3 ${on ? "border-l-clay-500 bg-blue-50" : "border-l-transparent"}`}
              >
                <Text className="font-medium text-ink-900">{p.name}</Text>
                <Text className="mt-0.5 text-xs text-ink-700">
                  {p.childCount ?? 0} {(p.childCount ?? 0) === 1 ? "child" : "children"}
                </Text>
              </Pressable>
            );
          }}
        />
      )}
    </Card>
  );

  // Table view: one compact line (search + filter, then which students) — sorting lives in the column headers.
  const tableTools = (
    <FilterBar
      hideSearch
      searchValue={q}
      onSearchChange={setQ}
      filters={studentFilters}
      values={studentFilterValues}
      onApply={applyStudentFilters}
    />
  );

  const studentTable = (
    <StudentSheet
      students={sortedStudents}
      admissionForm={admitForm}
      showFees={showFees}
      canEdit={canEditStudent && onlyCurrent}
      token={token}
      tools={tableTools}
      search={<SearchBox value={q} onChange={setQ} placeholder="Search name, adm. no., parent, mobile" />}
      onOpen={(id) => {
        // Not through the URL: a ?student= link also turns on the "fees due" filter when the page reloads.
        setKind("student");
        setPicked({ kind: "student", id });
        setFileTab("overview");
        setDrawerOpen(true);
      }}
      onSaved={async (message) => {
        toast.show(message);
        await reload();
      }}
    />
  );

  const addModals = (
    <>
      {canSetRolls ? (
        <ClassRollNumbers
          open={Boolean(rollsClass)}
          onClose={() => setRollsClassId("")}
          classId={rollsClass?.id || ""}
          classLabel={rollsClass?.label}
          students={currentPeople
            .filter((p) => p.classId === rollsClass?.id)
            .map((p) => ({ id: p.id, name: p.name, admissionNo: p.admissionNo, rollNumber: p.rollNumber ?? null }))}
          onSaved={async (message) => {
            toast.show(message);
            await reload();
          }}
        />
      ) : null}
      {phoneAdmit ? (
        <RnModal visible={add === "student"} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setAdd(null)}>
          <SafeAreaView className="flex-1 bg-white" edges={["top", "bottom"]}>
            <View className="flex-row items-center px-2 py-2">
              <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={() => setAdd(null)} className="flex-row items-center px-1 py-1">
                <Ionicons name="chevron-back" size={22} color="#1F45C7" />
                <Text className="text-[15px] font-medium text-[#1F45C7]">Students</Text>
              </Pressable>
            </View>
            <Text className="px-4 pb-2 text-[22px] font-bold text-ink-900">Add student</Text>
            <StudentAdmitForm
              wizard
              classOnly={Boolean(classStudents)}
              classes={admitClasses}
              parents={admitParents}
              admissionFeeLines={admitFeeLines}
              admissionForm={admitForm}
              monthlyFees={classStudents ? undefined : monthlyFeeByClass(data)}
              onSubmit={addStudent}
            />
          </SafeAreaView>
        </RnModal>
      ) : null}
      {kitFor ? <AdmissionKitModal token={token} studentId={kitFor.id} headline={kitFor.headline} onClose={() => setKitFor(null)} /> : null}
      <Modal
        open={Boolean(add) && !(phoneAdmit && add === "student")}
        title={add === "parent" ? "Add parent" : "Add student"}
        onClose={() => setAdd(null)}
        wide={add === "student"}
      >
        <View className="gap-3">
          {add === "student" ? (
            <StudentAdmitForm
              classOnly={Boolean(classStudents)}
              classes={admitClasses}
              parents={admitParents}
              admissionFeeLines={admitFeeLines}
              admissionForm={admitForm}
              onSubmit={addStudent}
            />
          ) : null}
          {add === "parent" ? (
            <>
              <Field label="Name">
                <Input value={form.name || ""} onChangeText={(v) => setForm({ ...form, name: v })} />
              </Field>
              <Field label="Email">
                <Input autoCapitalize="none" value={form.email || ""} onChangeText={(v) => setForm({ ...form, email: v })} />
              </Field>
              <Field label="Mobile">
                <Input keyboardType="phone-pad" value={form.phone || ""} onChangeText={(v) => setForm({ ...form, phone: v })} placeholder="10-digit number" />
              </Field>
              <Button onPress={saveAdd}>Save</Button>
            </>
          ) : null}
        </View>
      </Modal>
    </>
  );

  // Class teacher on a phone: roll-order roster with today's status; the student file opens in the sheet below.
  if (studentOnly && !wide) {
    return (
      <View className="flex-1">
        {canAddStudent || canSetRolls ? (
          <View className="mb-3 flex-row justify-end gap-2">
            {rollClasses.map((c) => (
              <Button key={c.id} variant="ghost" onPress={() => setRollsClassId(c.id)}>
                {rollsLabel(c)}
              </Button>
            ))}
            {canAddStudent ? <Button onPress={() => setAdd("student")}>Add student</Button> : null}
          </View>
        ) : null}
        <TeacherRoster title={title} onPick={(id) => selectStudent(id)} />
        <Sheet fixed={0.74} open={Boolean(picked)} onClose={() => setPicked(null)}>
          {FilePane({ bare: true })}
        </Sheet>
        {addModals}
        {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
      </View>
    );
  }

  return (
    <View className="flex-1">
      <View className="mb-4 flex-row items-center justify-between gap-2">
        <View>
          <Text className="text-2xl font-semibold text-ink-900">{title}</Text>
          {wide || !showStudents ? <Text className="mt-1 text-xs text-ink-700">{visibleCount} {visibleNoun}{visibleCount === 1 ? "" : "s"} in view</Text> : null}
        </View>
        <View className="flex-row flex-wrap items-center gap-2">
          {wide && showStudents ? (
            <View accessibilityRole="radiogroup" className="h-9 flex-row items-center rounded-lg bg-ink-100 p-0.5">
              {([["list", "List", "list-outline"], ["table", "Table", "grid-outline"]] as const).map(([id, label, icon]) => {
                const on = (id === "table") === tableView;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`${label} view`}
                    onPress={() => setTableView(id === "table")}
                    className={`h-8 flex-row items-center gap-1.5 rounded-md px-3 ${on ? "bg-white shadow-sm" : ""}`}
                  >
                    <Ionicons name={icon} size={14} color={on ? "#0f172a" : "#64748b"} />
                    <Text className={`text-[13px] font-semibold ${on ? "text-ink-900" : "text-ink-500"}`}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {wide && (can(user, "people.import") || can(user, "people.edit")) ? (
            <HeaderButton icon="cloud-upload-outline" label="Import" onPress={() => setImportOpen(true)} />
          ) : null}
          {wide ? rollClasses.map((c) => <HeaderButton key={c.id} icon="list-outline" label={rollsLabel(c)} onPress={() => setRollsClassId(c.id)} />) : null}
          {canAddStudent ? <HeaderButton primary icon="add" label="Add student" onPress={() => setAdd("student")} /> : null}
          {!wide && (can(user, "people.import") || can(user, "people.edit") || canSetRolls) ? (
            <Pressable accessibilityRole="button" accessibilityLabel="More actions" onPress={() => setPhoneSheet("more")} className="h-9 w-9 items-center justify-center rounded-lg border border-ink-200 bg-white">
              <Ionicons name="ellipsis-horizontal" size={18} color="#334155" />
            </Pressable>
          ) : null}
        </View>
      </View>
      {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}

      {wide && showStudents && tableView ? (
        studentTable
      ) : wide ? (
        <View className="min-h-0 flex-1 flex-row gap-5">
          {peopleList}
          <View className="min-h-0 flex-1">
            {FilePane({})}
          </View>
        </View>
      ) : (
        <View className="min-h-0 flex-1">{peopleList}</View>
      )}

      <Sheet fixed={0.74} open={!wide && Boolean(picked)} onClose={() => setPicked(null)}>
        {FilePane({ bare: true })}
      </Sheet>
      <RnModal visible={!wide && Boolean(phoneSheet)} transparent animationType="slide" onRequestClose={() => setPhoneSheet("")}>
        <View className="flex-1 justify-end">
          <Pressable accessibilityLabel="Close" className="absolute inset-0 bg-black/40" onPress={() => setPhoneSheet("")} />
          <View className="rounded-t-3xl bg-white px-3 pb-8 pt-2">
            <View className="mb-2 items-center">
              <View className="h-1 w-10 rounded-full bg-ink-200" />
            </View>
            {phoneSheet === "sort" ? (
              <>
                <Text className="px-3 pb-2 text-[13px] font-semibold text-ink-500">Sort students by</Text>
                {((!onlyCurrent ? ["name", "class", "due"] : ["name", "roll", "class", "due"]) as StudentSort[]).map((id) => {
                  const on = studentSort === id;
                  return (
                    <Pressable
                      key={id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      onPress={() => {
                        setStudentSort(id);
                        setPhoneSheet("");
                      }}
                      className="h-12 flex-row items-center justify-between rounded-xl px-3 active:bg-ink-50"
                    >
                      <Text className={`text-[15px] ${on ? "font-semibold text-[#1F45C7]" : "text-ink-900"}`}>
                        {id === "name" ? "Name" : id === "roll" ? "Roll no." : id === "class" ? "Class" : "Fees due"}
                      </Text>
                      {on ? <Ionicons name="checkmark" size={18} color="#1F45C7" /> : null}
                    </Pressable>
                  );
                })}
              </>
            ) : (
              ([
                ...(can(user, "people.import") || can(user, "people.edit") ? [["cloud-upload-outline", "Import students", "From an Excel or CSV file", () => setImportOpen(true)] as const] : []),
                ...rollClasses.map((c) => ["list-outline", rollsLabel(c), `Set ${c.label}'s roll numbers`, () => setRollsClassId(c.id)] as const),
              ]).map(([icon, label, hint, fn]) => (
                <Pressable
                  key={label}
                  onPress={() => {
                    setPhoneSheet("");
                    setTimeout(fn, Platform.OS === "ios" ? 400 : 0);
                  }}
                  className="flex-row items-center gap-3 rounded-xl px-3 py-3 active:bg-ink-50"
                >
                  <View className="h-10 w-10 items-center justify-center rounded-xl bg-[#EEF3FF]">
                    <Ionicons name={icon} size={18} color="#1F45C7" />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text className="text-[15px] font-medium text-ink-900">{label}</Text>
                    <Text className="text-[12px] text-ink-500">{hint}</Text>
                  </View>
                </Pressable>
              ))
            )}
          </View>
        </View>
      </RnModal>
      <FillFieldScreen
        open={quickFill}
        students={currentPeople}
        classes={(data?.classes ?? []).map((c) => ({ id: c.id, label: c.label }))}
        form={data?.school?.admissionForm ?? []}
        token={token}
        onClose={(changed) => {
          setQuickFill(false);
          if (changed) void reload();
        }}
      />

      <RnModal visible={wide && tableView && drawerOpen && Boolean(picked)} transparent animationType="fade" onRequestClose={() => setDrawerOpen(false)}>
        <View className="flex-1 flex-row justify-end">
          <Pressable accessibilityRole="button" accessibilityLabel="Close student" onPress={() => setDrawerOpen(false)} className="absolute inset-0 bg-black/30" />
          <View className="h-full bg-white shadow-xl" style={{ width: Math.min(760, Math.round(width * 0.9)) }}>
            <View className="flex-row justify-end px-3 pt-3">
              <CloseButton onPress={() => setDrawerOpen(false)} />
            </View>
            <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
              {FilePane({ bare: true })}
            </ScrollView>
          </View>
        </View>
      </RnModal>

      <Modal
        open={Boolean(openCard)}
        title={openCard ? `${openCard.seriesName} · ${openCard.student.name}` : "Progress report"}
        onClose={() => setOpenCard(null)}
        wide
      >
        {openCard ? <ReportCardSheet data={openCard} /> : null}
      </Modal>

      {showFees ? <GeneratePayment
        open={payOpen}
        student={selected}
        students={
          kind === "parent" && selectedParent
            ? people.filter((s) => s.parentId === selectedParent.id)
            : undefined
        }
        siblings={kind === "student" ? siblingsOf(selected, people) : undefined}
        title={kind === "parent" && selectedParent ? `Payment · ${selectedParent.name}` : undefined}
        onClose={() => setPayOpen(false)}
        onDone={async (message) => {
          setPayOpen(false);
          toast.show(message);
          await reload();
        }}
      /> : null}

      <AdhocInvoiceModal
        open={adhocOpen}
        token={token}
        student={selected ? { id: selected.id, name: selected.name, classLabel: selected.classLabel } : null}
        catalog={data?.feeCatalog?.items}
        onClose={() => setAdhocOpen(false)}
        onDone={async (message) => {
          setAdhocOpen(false);
          toast.show(message);
          await reload();
        }}
      />

      <Modal
        open={manageFeeOpen && Boolean(selected)}
        title={selected ? `Monthly fee · ${selected.name}` : "Monthly fee"}
        sheetOnPhone
        onClose={() => {
          if (!manageFeePending) setManageFeeOpen(false);
        }}
        footer={
          <View className="gap-3">
            {selected ? <MonthlyFeeBillSummary student={selected} templates={data?.feeTemplates} catalog={data?.feeCatalog ?? { items: [], late: { enabled: false, amount: 0, graceDays: 0 }, dueDay: 10 }} session={data?.school?.sessions?.find((row) => row.current) ?? data?.school?.sessions?.[0]} otherIds={manageOtherIds} classAddOnLabels={manageClassAddOns} discountType={manageDiscountType} discountValue={manageDiscountValue} /> : null}
          <View className="flex-row gap-2">
            <Button variant="ghost" disabled={manageFeePending} onPress={() => setManageFeeOpen(false)}>
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={manageFeePending || !selected}
              onPress={async () => {
                if (!selected) return;
                setManageFeePending(true);
                try {
                  await act(token, "assignStudentFees", {
                    studentId: selected.id,
                    otherItemIds: manageOtherIds,
                    classAddOnLabels: manageClassAddOns,
                    discount: manageDiscountValue.trim() ? { type: manageDiscountType, value: Number(manageDiscountValue) } : null,
                  });
                  setManageFeeOpen(false);
                  toast.show("Fee assignment saved.");
                  await reload();
                } catch (e) {
                  toast.show(e instanceof Error ? e.message : "Could not save fees.");
                } finally {
                  setManageFeePending(false);
                }
              }}
            >
              {manageFeePending ? "Saving..." : "Save"}
            </Button>
          </View>
          </View>
        }
      >
        {selected ? (
          <ManageFeeBody
            student={selected}
            templates={data?.feeTemplates}
            catalog={data?.feeCatalog ?? { items: [], late: { enabled: false, amount: 0, graceDays: 0 }, dueDay: 10 }}
            session={data?.school?.sessions?.find((row) => row.current) ?? data?.school?.sessions?.[0]}
            sessionLabel={(data?.school?.sessions?.find((row) => row.current) ?? data?.school?.sessions?.[0])?.label}
            otherIds={manageOtherIds}
            classAddOnLabels={manageClassAddOns}
            discountType={manageDiscountType}
            discountValue={manageDiscountValue}
            onToggleOther={(id) =>
              setManageOtherIds((cur) => (cur.includes(id) ? cur.filter((row) => row !== id) : [...cur, id]))
            }
            onToggleClassAddOn={(label) =>
              setManageClassAddOns((cur) =>
                cur.some((row) => row.toLowerCase() === label.toLowerCase())
                  ? cur.filter((row) => row.toLowerCase() !== label.toLowerCase())
                  : [...cur, label]
              )
            }
            onDiscountTypeChange={setManageDiscountType}
            onDiscountValueChange={setManageDiscountValue}
          />
        ) : null}
      </Modal>

      <Modal
        open={Boolean(restoreFor)}
        title={restoreFor ? `Restore ${restoreFor.name}` : "Restore"}
        sheetOnPhone
        onClose={() => !restorePending && setRestoreFor(null)}
        footer={
          <View className="flex-row gap-2">
            <Button variant="ghost" disabled={restorePending} onPress={() => setRestoreFor(null)}>
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={restorePending || !restoreFor?.classId}
              onPress={async () => {
                if (!restoreFor?.classId) return;
                setRestorePending(true);
                try {
                  await act(token, "restoreStudent", { studentId: restoreFor.id, classId: restoreFor.classId });
                  const label = (data?.classes ?? []).find((c) => c.id === restoreFor.classId)?.label || "their class";
                  toast.show(`${restoreFor.name} is back in ${label}. Fees, attendance and exams start again.`);
                  setRestoreFor(null);
                  setListMode("current");
                  await reload();
                } catch (e) {
                  toast.show(e instanceof Error ? e.message : "Could not restore the student.");
                } finally {
                  setRestorePending(false);
                }
              }}
            >
              {restorePending ? "Restoring…" : "Restore"}
            </Button>
          </View>
        }
      >
        <View className="gap-4">
          <Text className="text-[14px] leading-5 text-ink-600">
            Brings the student back from Past students. Monthly fees, attendance and exams start again from this class. Old invoices and documents stay as they are.
          </Text>
          <Select
            label="Class"
            value={restoreFor?.classId || ""}
            placeholder="Pick the class"
            options={(data?.classes ?? []).map((c) => ({ id: c.id, label: c.label }))}
            onChange={(classId) => setRestoreFor((cur) => (cur ? { ...cur, classId } : cur))}
          />
        </View>
      </Modal>

      <MoveOutModal
        open={moveOutOpen && Boolean(selected)}
        student={selected ? { id: selected.id, name: selected.name, classId: selected.classId, classLabel: selected.classLabel, dueAmount: selected.dueAmount, dueNow: selected.dueNow } : null}
        documentData={{ school: data?.school, student: selected }}
        onClose={() => setMoveOutOpen(false)}
        onDone={async (message) => {
          setMoveOutOpen(false);
          toast.show(message);
          await reload();
        }}
      />

      <Modal open={importOpen} title="Import students and parents" onClose={() => setImportOpen(false)} wide>
        <OnboardingBoard compact focusKinds={["students"]} />
      </Modal>

      {addModals}
    </View>
  );
}

const LEAD_STATUSES = [
  { id: "ALL", label: "All" },
  { id: "NEW", label: "New" },
  { id: "CONTACTED", label: "Contacted" },
  { id: "FOLLOW_UP", label: "Follow-up" },
  { id: "TEST", label: "Entrance test" },
  { id: "SELECTED", label: "Selected" },
  { id: "ADMITTED", label: "Admitted" },
  { id: "REJECTED", label: "Rejected" },
  { id: "DISPOSED", label: "Disposed" },
];

function leadStatusLabel(status: string) {
  return LEAD_STATUSES.find((row) => row.id === status)?.label || status.replaceAll("_", " ");
}

function leadStatusColor(status: string) {
  if (status === "ADMITTED") return "#15803d";
  if (["REJECTED", "DISPOSED"].includes(status)) return "#dc2626";
  if (status === "NEW") return "#2563eb";
  if (status === "FOLLOW_UP") return "#d97706";
  return "#64748b";
}

function leadSourceLabel(source?: string) {
  if (!source || source === "school_website") return "School website";
  return source.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function AdmissionTimelineBody({ body }: { body: string }) {
  const sections = body.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  if (!sections.length) return null;
  return (
    <View className="mt-3 gap-2">
      {sections.map((section, index) => {
        const [label, ...lines] = section.split("\n");
        const value = lines.join("\n").trim();
        const [before, after] = value.includes(" -> ") ? value.split(" -> ", 2) : [];
        return (
          <View key={`${label}-${index}`} className="rounded-md bg-ink-50 px-3 py-2.5">
            <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-600">{label}</Text>
            {before !== undefined && after !== undefined ? (
              <View className="mt-1.5 flex-row flex-wrap items-center gap-2">
                <View className="min-w-[120px] flex-1 rounded border border-ink-100 bg-white px-2 py-1.5">
                  <Text className="text-[10px] font-semibold uppercase tracking-wide text-ink-500">Before</Text>
                  <Text className="mt-0.5 text-sm font-medium text-ink-800">{before || "-"}</Text>
                </View>
                <Ionicons name="arrow-forward" size={15} color="#64748b" />
                <View className="min-w-[120px] flex-1 rounded border border-blue-100 bg-blue-50 px-2 py-1.5">
                  <Text className="text-[10px] font-semibold uppercase tracking-wide text-blue-600">After</Text>
                  <Text className="mt-0.5 text-sm font-semibold text-blue-900">{after || "-"}</Text>
                </View>
              </View>
            ) : value ? (
              <>
                <Text className="mt-1 text-sm leading-5 text-ink-800">{value}</Text>
              </>
            ) : (
              null
            )}
          </View>
        );
      })}
    </View>
  );
}

type AdmissionTimelineEvent = {
  id: string;
  kind: string;
  title: string;
  body: string;
  actorName: string;
  createdAt: string;
};

function titleToTimelineLabel(title: string) {
  const clean = title.trim();
  if (/^student name changed$/i.test(clean)) return "Student name";
  if (/^guardian name changed$/i.test(clean)) return "Guardian name";
  if (/^phone number changed$/i.test(clean)) return "Phone number";
  if (/^email changed$/i.test(clean)) return "Email";
  if (/^class interested changed$/i.test(clean)) return "Class interested";
  if (/^enquiry message changed$/i.test(clean)) return "Enquiry message";
  if (/^stage changed/i.test(clean)) return "Lead stage";
  if (/^follow-up/i.test(clean)) return "Follow-up";
  if (/^remark added$/i.test(clean)) return "Remark";
  return clean.replace(/\s+changed$/i, "");
}

function legacyBodyToTimelineSection(event: AdmissionTimelineEvent) {
  const label = titleToTimelineLabel(event.title);
  const body = String(event.body || "").trim();
  const from = body.match(/^From:\s*(.*)$/im)?.[1]?.trim();
  const to = body.match(/^To:\s*(.*)$/im)?.[1]?.trim();
  const added = body.match(/^Added:\s*(.*)$/im)?.[1]?.trim();
  const previous = body.match(/^Previous value:\s*(.*)$/im)?.[1]?.trim();
  if (from !== undefined && to !== undefined) return `${label}\n${from || "-"} -> ${to || "-"}`;
  if (added !== undefined) return `${label}\n- -> ${added || "-"}`;
  if (/^Cleared/im.test(body)) return `${label}\n${previous || "-"} -> -`;
  return body ? `${label}\n${body}` : label;
}

function groupAdmissionTimelineEvents(events: AdmissionTimelineEvent[]) {
  const grouped: AdmissionTimelineEvent[] = [];
  const canGroup = (event: AdmissionTimelineEvent) => ["EDIT", "STATUS", "FOLLOW_UP", "NOTE", "UPDATE"].includes(event.kind);
  const mergeable = (left: AdmissionTimelineEvent, right: AdmissionTimelineEvent) =>
    canGroup(left) &&
    canGroup(right) &&
    left.actorName === right.actorName &&
    left.createdAt === right.createdAt;

  for (const event of events) {
    const previous = grouped[grouped.length - 1];
    if (!previous || !mergeable(previous, event)) {
      grouped.push({ ...event, body: canGroup(event) && event.kind !== "UPDATE" ? legacyBodyToTimelineSection(event) : event.body });
      continue;
    }
    const existingSections = previous.body ? previous.body.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean) : [];
    grouped[grouped.length - 1] = {
      ...previous,
      kind: "UPDATE",
      title: "Lead updated",
      body: [...existingSections, legacyBodyToTimelineSection(event)].join("\n\n"),
    };
  }

  return grouped;
}

function admissionTimelineIcon(kind: string) {
  if (kind === "CALL") return "call-outline";
  if (kind === "WHATSAPP") return "logo-whatsapp";
  if (kind === "EMAIL") return "mail-outline";
  if (kind === "FOLLOW_UP") return "calendar-outline";
  if (kind === "STATUS") return "swap-horizontal-outline";
  if (kind === "NEW") return "sparkles-outline";
  return "create-outline";
}

function admissionTimelineTone(kind: string) {
  if (kind === "NEW") return { bg: "bg-emerald-50", border: "border-emerald-100", icon: "#15803d" };
  if (kind === "CALL") return { bg: "bg-blue-50", border: "border-blue-100", icon: "#1d4ed8" };
  if (kind === "WHATSAPP") return { bg: "bg-green-50", border: "border-green-100", icon: "#16a34a" };
  if (kind === "EMAIL") return { bg: "bg-sky-50", border: "border-sky-100", icon: "#0369a1" };
  if (kind === "FOLLOW_UP") return { bg: "bg-amber-50", border: "border-amber-100", icon: "#d97706" };
  return { bg: "bg-blue-50", border: "border-blue-100", icon: "#1d4ed8" };
}

function LeadDetailTile({ label, value }: { label: string; value: string }) {
  return (
    <View className="min-w-[210px] flex-1 rounded-md border border-ink-100 bg-ink-50 px-3 py-2.5">
      <Text className="text-[11px] font-medium uppercase tracking-wide text-ink-600">{label}</Text>
      <Text className="mt-1 text-sm font-semibold text-ink-900" numberOfLines={1}>{value || "—"}</Text>
    </View>
  );
}

type CreatedStudent = {
  studentId?: string;
  admissionNo: string;
  admissionCharge?: number;
  admissionCollected?: boolean;
  joinsYear?: string;
  openingDue?: number;
};

/** Creates the student, then uploads any files picked for custom admission-form fields. Returns the names of files that failed. */
async function createStudentWithFiles(token: string | null, values: StudentAdmitPayload & { leadId?: string }, files: StudentAdmitFiles) {
  const roll = Number(values.rollNumber);
  const result = await act<CreatedStudent>(token, "createStudent", {
    ...values,
    rollNumber: Number.isInteger(roll) && roll > 0 ? roll : null,
  });
  const failedUploads: string[] = [];
  for (const [fieldId, file] of Object.entries(files)) {
    try {
      if (!result.studentId) throw new Error("Missing student");
      const uploaded = await uploadFile(token, file, { kind: "studentDocument", studentId: result.studentId, type: "CUSTOM_LETTER" });
      await act(token, "setStudentAdmissionFile", { studentId: result.studentId, fieldId, path: uploaded.path });
    } catch {
      failedUploads.push(file.name);
    }
  }
  return { result, failedUploads };
}

function studentAddedMessage(result: CreatedStudent, failedUploads: string[], verb = "Student added") {
  const oldDue = result.openingDue ? ` · Old due ₹${result.openingDue.toLocaleString("en-IN")} invoiced` : "";
  if (result.joinsYear && !failedUploads.length) return `${verb} for ${result.joinsYear} · ${result.admissionNo} · joins their class when ${result.joinsYear} starts${oldDue}`;
  if (failedUploads.length) return `${verb} · ${result.admissionNo} · Could not upload ${failedUploads.join(", ")}. Add it from the student's Documents.`;
  if (result.admissionCharge) return `${verb} · ${result.admissionNo} · Admission fee ${result.admissionCollected ? "collected" : "invoiced"}${oldDue}`;
  return `${verb} · ${result.admissionNo}${oldDue}`;
}

function phoneKey(value?: string) {
  return String(value || "").replace(/\D/g, "").slice(-10);
}

function LeadCompactAction({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="h-10 flex-row items-center gap-2 rounded-md border border-blue-100 bg-blue-50 px-3"
    >
      <Ionicons name={icon} size={17} color="#1d4ed8" />
      <Text className="text-xs font-semibold text-blue-700">{label}</Text>
    </Pressable>
  );
}

function LeadPencilButton({ editing, onPress }: { editing: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={editing ? "Cancel editing lead details" : "Edit lead details"}
      onPress={onPress}
      className="h-8 w-8 items-center justify-center rounded-md border border-blue-100 bg-blue-50"
    >
      <Ionicons name={editing ? "close-outline" : "pencil-outline"} size={16} color="#1d4ed8" />
    </Pressable>
  );
}

function AdmissionMetric({
  icon,
  label,
  value,
  color,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  color: string;
}) {
  return (
    <View className="min-w-[180px] flex-1 flex-row items-center gap-3 rounded-lg border border-ink-200 bg-white p-4">
      <View className="h-11 w-11 items-center justify-center rounded-full bg-ink-50">
        <Ionicons name={icon} size={19} color={color} />
      </View>
      <View>
        <Text className="text-xl font-semibold text-ink-900">{value}</Text>
        <Text className="text-xs text-ink-700">{label}</Text>
      </View>
    </View>
  );
}

function LeadDateTimeInput({
  value,
  onChangeText,
  placeholder,
}: {
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
}) {
  const inputValue = value.trim().replace(" ", "T").slice(0, 16);

  function fromNativeDateTime(next: string) {
    onChangeText(next ? next.replace("T", " ") : "");
  }

  if (Platform.OS === "web") {
    return (
      <View className="h-[46px] justify-center rounded-md border border-ink-200 bg-white px-3">
        {createElement("input", {
          "aria-label": placeholder || "Pick follow-up date and time",
          type: "datetime-local",
          value: inputValue,
          onChange: (event: { currentTarget: { value: string } }) => fromNativeDateTime(event.currentTarget.value),
          style: {
            width: "100%",
            border: 0,
            outline: "none",
            background: "transparent",
            color: "#12233d",
            font: "inherit",
            fontSize: 16,
          },
        })}
      </View>
    );
  }

  return <Input value={value} placeholder={placeholder || "Pick date and time"} onChangeText={onChangeText} />;
}

function AdmissionFieldControl({
  field,
  value,
  onChange,
}: {
  field: AdmissionFormField;
  value: string;
  onChange: (value: string) => void;
}) {
  const label = `${field.label}${field.required ? " *" : ""}`;
  if (field.type === "select") {
    return <Dropdown label={label} value={value} options={field.options.map((option) => ({ id: option, label: option }))} onChange={onChange} />;
  }
  if (field.type === "month") return <Field label={label}><MonthField value={value} onChange={onChange} /></Field>;
  const keyboardType = field.type === "email" ? "email-address" : field.type === "phone" ? "phone-pad" : field.type === "number" ? "numeric" : "default";
  return (
    <Field label={label}>
      <Input
        value={value}
        multiline={field.type === "textarea"}
        keyboardType={keyboardType}
        placeholder={field.type === "date" ? "YYYY-MM-DD" : undefined}
        onChangeText={onChange}
      />
    </Field>
  );
}

export function AdmissionsBoard() {
  const { data, reload } = useRecord();
  const { token, user } = useSession();
  const toast = useToast();
  const [kitFor, setKitFor] = useState<{ id: string; headline: string } | null>(null);
  const router = useRouter();
  const leads = data?.school?.admissionLeads || [];
  // Enquiries (website and walk-in) use the website enquiry form.
  const admissionFields = (data?.school?.websiteForm || []).filter((field) => field.visible);
  const classOptions = (data?.classes || [])
    .map((klass) => {
      const label = klass.label || [klass.name, klass.section].filter(Boolean).join("-") || klass.id;
      return { id: label, label };
    })
    .filter((option) => option.id);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("OPEN");
  const [selectedId, setSelectedId] = useState(leads[0]?.id || "");
  const [leadOpen, setLeadOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [admitOpen, setAdmitOpen] = useState(false);
  const [websiteFormDraft, setWebsiteFormDraft] = useState<AdmissionFormField[] | null>(null);
  const [walkInValues, setWalkInValues] = useState<Record<string, string>>({});
  const [walkInFollowUp, setWalkInFollowUp] = useState("");
  const [walkInMenu, setWalkInMenu] = useState(false);
  const [walkInPickDate, setWalkInPickDate] = useState(false);
  const { width: admissionsWidth } = useWindowDimensions();
  const admissionsWide = admissionsWidth >= 768;
  const [draft, setDraft] = useState({
    studentName: "",
    guardianName: "",
    phone: "",
    email: "",
    classWanted: "",
    message: "",
  });
  const [activityDraft, setActivityDraft] = useState({ status: "FOLLOW_UP", followUpAt: "", remark: "" });
  const selected = leads.find((lead) => lead.id === selectedId) || leads[0] || null;
  const filtered = leads.filter((lead) => {
    const needle = query.trim().toLowerCase();
    const matchText = [lead.studentName, lead.guardianName, lead.phone, lead.email, lead.classWanted, lead.message].join(" ").toLowerCase();
    const isOpen = lead.status !== "ADMITTED" && lead.status !== "REJECTED";
    return (!needle || matchText.includes(needle)) && (status === "ALL" || (status === "OPEN" ? isOpen : lead.status === status));
  });
  const counts = [
    { id: "OPEN", label: "Open", n: leads.filter((lead) => lead.status !== "ADMITTED" && lead.status !== "REJECTED").length },
    ...LEAD_STATUSES.map((row) => ({
      ...row,
      n: row.id === "ALL" ? leads.length : leads.filter((lead) => lead.status === row.id).length,
    })),
  ];

  useEffect(() => {
    if (!selected) return;
    setDraft({
      studentName: selected.studentName,
      guardianName: selected.guardianName,
      phone: selected.phone,
      email: selected.email,
      classWanted: selected.classWanted,
      message: selected.message,
    });
    setActivityDraft((old) => ({ ...old, status: selected.status, followUpAt: selected.followUpAt || "" }));
  }, [selected?.id]);

  function resetLeadDraft() {
    if (!selected) return;
    setDraft({
      studentName: selected.studentName,
      guardianName: selected.guardianName,
      phone: selected.phone,
      email: selected.email,
      classWanted: selected.classWanted,
      message: selected.message,
    });
    setActivityDraft((old) => ({ ...old, status: selected.status, followUpAt: selected.followUpAt || "", remark: "" }));
  }

  async function updateLead(body: Record<string, unknown>, message = "Lead updated.", leadId = selected?.id) {
    if (!leadId) return;
    try {
      await act(token, "updateAdmissionLead", { id: leadId, ...body });
      toast.show(message);
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not update lead.");
    }
  }

  async function createWalkInLead() {
    const requiredMissing = admissionFields.find((field) => field.required && !String(walkInValues[field.id] || "").trim());
    if (requiredMissing) {
      toast.show(`${requiredMissing.label} is required.`);
      return;
    }
    if (String(walkInValues.phone || "").replace(/\D/g, "").length !== 10) {
      toast.show("Enter a 10-digit mobile number.");
      return;
    }
    try {
      const result = await act<{ ok: true; leadId: string }>(token, "createAdmissionLead", { ...walkInValues, followUpAt: walkInFollowUp || undefined });
      toast.show(walkInFollowUp ? "Walk-in lead added with a follow-up." : "Walk-in lead added.");
      setWalkInOpen(false);
      setWalkInValues({});
      setWalkInFollowUp("");
      setWalkInPickDate(false);
      setSelectedId(result.leadId);
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not add walk-in lead.");
    }
  }

  /** Add student form pre-filled from the enquiry: matched class, matched parent by phone, and the enquiry's answers. */
  function admitInitial(lead: NonNullable<typeof selected>): StudentAdmitInitial {
    const wanted = lead.classWanted.trim().toLowerCase();
    const klass = wanted
      ? (data?.classes || []).find((row) => {
          const label = (row.label || [row.name, row.section].filter(Boolean).join("-")).toLowerCase();
          return label === wanted || row.id === lead.classWanted;
        })
      : undefined;
    const key = phoneKey(lead.phone);
    const parent = key.length === 10 ? (data?.peopleParents || []).find((row) => phoneKey(row.phone) === key) : undefined;
    const customValues: Record<string, string> = {};
    const enquiryFiles: Record<string, string> = {};
    for (const [fieldId, value] of Object.entries(lead.customFields || {})) {
      if (!value) continue;
      if (value.startsWith("private/")) enquiryFiles[fieldId] = value;
      else customValues[fieldId] = value;
    }
    return {
      name: lead.studentName,
      classId: klass?.id,
      billingStartPeriod: lead.billingStartPeriod || undefined,
      parentId: parent ? parent.id : "__new__",
      parentName: lead.guardianName,
      parentPhone: lead.phone,
      parentEmail: lead.email,
      customValues,
      enquiryFiles,
    };
  }

  async function admitLead(values: StudentAdmitPayload, files: StudentAdmitFiles) {
    if (!selected) return;
    // Errors go back to the form, which shows them.
    const { result, failedUploads } = await createStudentWithFiles(token, { ...values, leadId: selected.id }, files);
    setAdmitOpen(false);
    setLeadOpen(false);
    if (result.studentId) setKitFor({ id: result.studentId, headline: studentAddedMessage(result, failedUploads, "Student admitted") });
    else toast.show(studentAddedMessage(result, failedUploads, "Student admitted"));
    await reload();
  }

  /** Edit the website enquiry form right here; the walk-in form reopens with the new fields once saved. */
  function openAdmissionFormSettings() {
    setWalkInOpen(false);
    setWebsiteFormDraft(cloneFields(data?.school?.websiteForm || []));
  }

  function closeWebsiteForm() {
    setWebsiteFormDraft(null);
    setWalkInOpen(true);
  }

  async function saveWebsiteForm() {
    if (!websiteFormDraft) return;
    try {
      await act(token, "saveWebsiteForm", { fields: websiteFormDraft });
      toast.show("Website enquiry form saved.");
      await reload();
      closeWebsiteForm();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not save the form.");
    }
  }

  const timelineEvents = groupAdmissionTimelineEvents(selected
    ? selected.events?.length
      ? selected.events
      : [{ id: "created", kind: "NEW", title: "Lead created", body: "", actorName: "School website", createdAt: selected.createdAt }]
    : []);
  const leadDataTable = (
    <View className="min-w-[1384px]">
      <View className="min-h-[48px] flex-row items-center border-b border-ink-200 bg-ink-50 px-2 py-3">
        <Text className="w-10 text-xs font-semibold text-ink-700">No.</Text>
        <Text className="w-40 text-xs font-semibold text-ink-700">Name</Text>
        <Text className="w-40 text-xs font-semibold text-ink-700">Guardian</Text>
        <Text className="w-32 text-xs font-semibold text-ink-700">Number</Text>
        <Text className="w-48 text-xs font-semibold text-ink-700">Email</Text>
        <Text className="w-24 text-xs font-semibold text-ink-700">Class</Text>
        <Text className="w-28 text-xs font-semibold text-ink-700">Source</Text>
        <Text className="w-24 text-xs font-semibold text-ink-700">Created</Text>
        <Text className="w-36 text-xs font-semibold text-ink-700">Updated at</Text>
        <Text className="w-28 text-xs font-semibold text-ink-700">Status</Text>
        <Text className="w-36 text-xs font-semibold text-ink-700">Follow-up</Text>
      </View>
      {filtered.map((lead, index) => (
        <Pressable
          key={lead.id}
          accessibilityRole="button"
          accessibilityLabel={`Open ${lead.studentName} timeline`}
          onPress={() => { setSelectedId(lead.id); setTimelineOpen(true); }}
          className="min-h-[64px] flex-row items-center border-b border-ink-100 bg-white px-2 py-3.5"
        >
          <Text className="w-10 text-sm text-ink-700">{index + 1}</Text>
          <Text className="w-40 pr-3 text-sm font-semibold text-ink-900" numberOfLines={1}>{lead.studentName || "—"}</Text>
          <Text className="w-40 pr-3 text-sm text-ink-800" numberOfLines={1}>{lead.guardianName || "—"}</Text>
          <Text className="w-32 pr-3 text-sm text-ink-800" numberOfLines={1}>{lead.phone || "—"}</Text>
          <Text className="w-48 pr-3 text-sm text-ink-700" numberOfLines={1}>{lead.email || "—"}</Text>
          <Text className="w-24 pr-3 text-sm text-ink-800" numberOfLines={1}>{lead.classWanted || "—"}</Text>
          <Text className="w-28 pr-3 text-xs text-ink-700" numberOfLines={1}>{leadSourceLabel(lead.source)}</Text>
          <Text className="w-24 pr-3 text-xs text-ink-700" numberOfLines={1}>{lead.createdAt}</Text>
          <Text className="w-36 pr-3 text-xs text-ink-700" numberOfLines={1}>{lead.updatedAt || lead.createdAt}</Text>
          <View className="w-28 flex-row items-center gap-1.5 pr-3">
            <View className="h-2 w-2 rounded-full" style={{ backgroundColor: leadStatusColor(lead.status) }} />
            <Text className="text-xs font-medium text-ink-800" numberOfLines={1}>{leadStatusLabel(lead.status)}</Text>
          </View>
          <Text className={`w-36 pr-3 text-xs ${lead.followUpAt ? "font-semibold text-amber-800" : "text-ink-500"}`} numberOfLines={1}>{lead.followUpAt || "—"}</Text>
        </Pressable>
      ))}
    </View>
  );
  const leadActionColumn = (
    <View className="w-36 shrink-0 border-l border-ink-200 bg-white">
      <View className="min-h-[48px] justify-center border-b border-ink-200 bg-ink-50 px-4 py-3">
        <Text className="text-xs font-semibold text-ink-700">Action</Text>
      </View>
      {filtered.map((lead) => (
        <View key={lead.id} className="min-h-[64px] justify-center border-b border-ink-100 px-4 py-3.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${lead.studentName} lead`}
              onPress={() => { setSelectedId(lead.id); setEditOpen(false); setLeadOpen(true); }}
              className="items-center rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5"
            >
              <Text className="text-xs font-semibold text-blue-700">View lead</Text>
            </Pressable>
        </View>
      ))}
    </View>
  );

  const ago = (raw: string) => {
    let t = new Date(raw).getTime();
    if (Number.isNaN(t)) t = new Date(String(raw || "").split(",")[0]).getTime();
    if (Number.isNaN(t)) return "";
    const days = Math.floor((Date.now() - t) / 86400000);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  };
  const leadModals = (
    <>
      <RnModal
        visible={leadOpen && Boolean(selected)}
        transparent={admissionsWide}
        animationType={admissionsWide ? "fade" : "slide"}
        presentationStyle={admissionsWide ? undefined : "fullScreen"}
        onRequestClose={() => { setEditOpen(false); setLeadOpen(false); }}
      >
        <View className={admissionsWide ? "flex-1 flex-row justify-end" : "flex-1 bg-white"}>
          {admissionsWide ? <Pressable accessibilityLabel="Close" className="absolute inset-0 bg-black/30" onPress={() => { setEditOpen(false); setLeadOpen(false); }} /> : null}
          <View className={admissionsWide ? "h-full w-full max-w-[520px] border-l border-ink-200 bg-ink-50 shadow-xl" : "flex-1 bg-ink-50"}>
            <SafeAreaView className="flex-1" edges={["top", "bottom"]}>
              {selected ? (() => {
                const digits = String(selected.phone || "").replace(/\D/g, "").slice(-10);
                const name = selected.studentName || selected.guardianName || "Admission lead";
                const custom = Object.entries(selected.customFields || {}).filter(([, v]) => v);
                const rows: [string, string][] = [
                  ["Parent", selected.guardianName],
                  ["Phone", selected.phone ? `+91 ${digits || selected.phone}` : ""],
                  ["Email", selected.email],
                  ["Follow-up", selected.followUpAt ? String(selected.followUpAt).replace("T", " ") : ""],
                  ...custom.map(([id, v]): [string, string] => [admissionFields.find((r) => r.id === id)?.label || id.replace(/^custom_/, "").replaceAll("_", " "), String(v)]),
                ].filter(([, v]) => Boolean(v)) as [string, string][];
                const quick = (days: number) => {
                  const d = new Date();
                  d.setDate(d.getDate() + days);
                  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} 10:00`;
                };
                const action = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, disabled = false, color = "#1F45C7") => (
                  <Pressable key={label} disabled={disabled} onPress={onPress} className={`flex-1 items-center gap-1 ${disabled ? "opacity-40" : ""}`}>
                    <View className="h-11 w-11 items-center justify-center rounded-full bg-white" style={{ borderWidth: 1, borderColor: "#e2e8f0" }}>
                      <Ionicons name={icon} size={19} color={color} />
                    </View>
                    <Text className="text-[11px] font-medium text-ink-700">{label}</Text>
                  </Pressable>
                );
                const save = async () => {
                  await updateLead({ ...draft, status: activityDraft.status || selected.status, followUpAt: activityDraft.followUpAt, remark: activityDraft.remark, eventKind: "UPDATE" }, "Lead saved.");
                  setActivityDraft((o) => ({ ...o, remark: "" }));
                  setEditOpen(false);
                };
                const label = (t: string) => <Text className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">{t}</Text>;
                const box = "h-11 rounded-xl border border-ink-200 bg-white px-3 text-[15px] text-ink-900";
                return (
                  <>
                    <View className="flex-row items-center border-b border-ink-100 bg-white px-2 py-2">
                      <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} onPress={() => { setEditOpen(false); setLeadOpen(false); }} className="flex-row items-center px-1 py-1">
                        <Ionicons name={admissionsWide ? "close" : "chevron-back"} size={22} color="#1F45C7" />
                        {admissionsWide ? null : <Text className="text-[15px] font-medium text-[#1F45C7]">Admissions</Text>}
                      </Pressable>
                    </View>
                    <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
                      <View>
                        <View className="flex-row items-center gap-2">
                          <Text className="min-w-0 flex-1 text-[22px] font-bold text-ink-900" numberOfLines={2}>{name}</Text>
                          <View className="flex-row items-center gap-1.5 rounded-full bg-white px-2.5 py-1" style={{ borderWidth: 1, borderColor: "#e2e8f0" }}>
                            <View className="h-2 w-2 rounded-full" style={{ backgroundColor: leadStatusColor(selected.status) }} />
                            <Text className="text-xs font-semibold text-ink-800">{leadStatusLabel(selected.status)}</Text>
                          </View>
                        </View>
                        <Text className="mt-0.5 text-sm text-ink-500">
                          {[selected.classWanted, leadSourceLabel(selected.source), ago(selected.createdAt)].filter(Boolean).join(" · ")}
                        </Text>
                      </View>
                      <View className="flex-row">
                        {action("call", "Call", () => void Linking.openURL(`tel:+91${digits}`), digits.length !== 10)}
                        {action("logo-whatsapp", "WhatsApp", () => void Linking.openURL(`https://wa.me/91${digits}`), digits.length !== 10, "#16a34a")}
                        {action("mail-outline", "Email", () => void Linking.openURL(`mailto:${selected.email}`), !selected.email)}
                        {action(editOpen ? "close" : "create-outline", editOpen ? "Cancel" : "Edit", () => { if (editOpen) resetLeadDraft(); setEditOpen((o) => !o); })}
                      </View>
                      {editOpen ? (
                        <View className="gap-3 rounded-2xl border border-ink-100 bg-white p-4">
                          {([
                            ["Student name", "studentName"],
                            ["Parent name", "guardianName"],
                            ["Phone", "phone"],
                            ["Email", "email"],
                          ] as const).map(([t, k]) => (
                            <View key={k}>
                              {label(t)}
                              <TextInput value={draft[k]} onChangeText={(v) => setDraft((o) => ({ ...o, [k]: v }))} className={box} style={{ includeFontPadding: false }} autoCapitalize={k === "email" ? "none" : "words"} />
                            </View>
                          ))}
                          <View>
                            {label("Class")}
                            <View className="flex-row flex-wrap gap-2">
                              {classOptions.map((o) => {
                                const on = draft.classWanted === o.id;
                                return (
                                  <Pressable key={o.id} onPress={() => setDraft((d) => ({ ...d, classWanted: o.id }))} className={`h-9 justify-center rounded-full border px-3 ${on ? "border-[#1F45C7] bg-[#1F45C7]" : "border-ink-200 bg-white"}`}>
                                    <Text className={`text-sm font-semibold ${on ? "text-white" : "text-ink-700"}`}>{o.label}</Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          </View>
                          <View>
                            {label("Message")}
                            <TextInput value={draft.message} onChangeText={(v) => setDraft((o) => ({ ...o, message: v }))} multiline textAlignVertical="top" className="rounded-xl border border-ink-200 bg-white px-3 py-3 text-[15px] text-ink-900" style={{ minHeight: 80, includeFontPadding: false }} />
                          </View>
                        </View>
                      ) : (
                        <View className="overflow-hidden rounded-2xl border border-ink-100 bg-white">
                          {rows.map(([k, v], i) => (
                            <View key={k} className={`flex-row gap-3 px-4 py-3 ${i ? "border-t border-ink-100" : ""}`}>
                              <Text className="w-24 text-sm text-ink-500">{k}</Text>
                              <Text className="min-w-0 flex-1 text-sm font-medium text-ink-900">{v}</Text>
                            </View>
                          ))}
                          {selected.message ? (
                            <View className="border-t border-ink-100 bg-[#EEF3FF]/50 px-4 py-3">
                              <Text className="text-sm leading-5 text-ink-800">"{selected.message}"</Text>
                            </View>
                          ) : null}
                        </View>
                      )}
                      {selected.status !== "ADMITTED" ? (
                        <View className="gap-3 rounded-2xl border border-ink-100 bg-white p-4">
                          <Text className="text-[15px] font-semibold text-ink-900">Next step</Text>
                          <View className="flex-row flex-wrap gap-2">
                            {LEAD_STATUSES.filter((st) => st.id !== "ALL" && st.id !== "ADMITTED").map((st) => {
                              const on = activityDraft.status === st.id;
                              return (
                                <Pressable key={st.id} onPress={() => setActivityDraft((o) => ({ ...o, status: st.id }))} className={`h-9 flex-row items-center gap-1.5 rounded-full border px-3 ${on ? "border-[#1F45C7] bg-[#EEF3FF]" : "border-ink-200 bg-white"}`}>
                                  <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: leadStatusColor(st.id) }} />
                                  <Text className={`text-[13px] font-medium ${on ? "text-[#1F45C7]" : "text-ink-700"}`}>{st.label}</Text>
                                </Pressable>
                              );
                            })}
                          </View>
                          <View>
                            {label("Follow up")}
                            <View className="flex-row flex-wrap gap-2">
                              {([["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]] as const).map(([t, d]) => {
                                const stamp = quick(d);
                                const on = activityDraft.followUpAt.slice(0, 10) === stamp.slice(0, 10);
                                return (
                                  <Pressable key={t} onPress={() => setActivityDraft((o) => ({ ...o, followUpAt: on ? "" : stamp }))} className={`h-9 justify-center rounded-full border px-3 ${on ? "border-[#1F45C7] bg-[#EEF3FF]" : "border-ink-200 bg-white"}`}>
                                    <Text className={`text-[13px] font-medium ${on ? "text-[#1F45C7]" : "text-ink-700"}`}>{t}</Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                            {(() => {
                              const fu = activityDraft.followUpAt;
                              const day = fu.slice(0, 10);
                              const time = fu.slice(11, 16) || "10:00";
                              const setDay = (d: string) => setActivityDraft((o) => ({ ...o, followUpAt: d ? `${d} ${time}` : "" }));
                              const setTime = (t: string) => setActivityDraft((o) => ({ ...o, followUpAt: `${(o.followUpAt.slice(0, 10) || quick(0).slice(0, 10))} ${t}` }));
                              return (
                                <View className="mt-2">
                                  <DateField
                                    value={day}
                                    min={quick(0).slice(0, 10)}
                                    placeholder="Pick date & time"
                                    onChange={setDay}
                                    time={time}
                                    onTimeChange={setTime}
                                  />
                                </View>
                              );
                            })()}
                          </View>
                          <TextInput
                            value={activityDraft.remark}
                            onChangeText={(v) => setActivityDraft((o) => ({ ...o, remark: v }))}
                            multiline
                            textAlignVertical="top"
                            placeholder="What happened? e.g. Called, asked for fee details"
                            placeholderTextColor="#94a3b8"
                            className="rounded-xl border border-ink-200 bg-white px-3 py-3 text-[15px] text-ink-900"
                            style={{ minHeight: 72, includeFontPadding: false }}
                          />
                          <Pressable onPress={() => void save()} className="h-11 items-center justify-center rounded-xl border border-[#1F45C7]">
                            <Text className="text-sm font-semibold text-[#1F45C7]">Save update</Text>
                          </Pressable>
                        </View>
                      ) : editOpen ? (
                        <Pressable onPress={() => void save()} className="h-11 items-center justify-center rounded-xl border border-[#1F45C7] bg-white">
                          <Text className="text-sm font-semibold text-[#1F45C7]">Save changes</Text>
                        </Pressable>
                      ) : null}
                      <View>
                        {label("Activity")}
                        <View className="gap-0">
                          {timelineEvents.map((event, index) => {
                            const tone = admissionTimelineTone(event.kind);
                            return (
                              <View key={event.id} className="flex-row gap-3">
                                <View className="items-center">
                                  <View className={`h-8 w-8 items-center justify-center rounded-full border ${tone.border} ${tone.bg}`}>
                                    <Ionicons name={admissionTimelineIcon(event.kind) as keyof typeof Ionicons.glyphMap} size={15} color={tone.icon} />
                                  </View>
                                  {index < timelineEvents.length - 1 ? <View className="w-px flex-1 bg-ink-200" style={{ minHeight: 12 }} /> : null}
                                </View>
                                <View className="min-w-0 flex-1 pb-4">
                                  <Text className="text-sm font-semibold text-ink-900">{event.title}</Text>
                                  <Text className="text-[11px] text-ink-500">{[event.actorName, event.createdAt].filter(Boolean).join(" · ")}</Text>
                                  {event.body ? <AdmissionTimelineBody body={event.body} /> : null}
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      </View>
                      {selected.notes ? (
                        <View className="rounded-2xl border border-ink-100 bg-white p-4">
                          {label("Office notes")}
                          <Text className="text-sm leading-5 text-ink-800">{selected.notes}</Text>
                        </View>
                      ) : null}
                    </ScrollView>
                    <View className="border-t border-ink-100 bg-white px-4 pb-2 pt-3">
                      {selected.status === "ADMITTED" ? (
                        <Pressable onPress={() => { setLeadOpen(false); router.push("/people" as never); }} className="h-12 flex-row items-center justify-center gap-1.5 rounded-xl border border-ink-200">
                          <Ionicons name="person-outline" size={17} color="#1F45C7" />
                          <Text className="text-[15px] font-semibold text-[#1F45C7]">View students</Text>
                        </Pressable>
                      ) : (
                        <Pressable onPress={() => setAdmitOpen(true)} className="h-12 flex-row items-center justify-center gap-1.5 rounded-xl bg-[#1F45C7]">
                          <Ionicons name="school-outline" size={17} color="#fff" />
                          <Text className="text-[15px] font-semibold text-white">Admit as student</Text>
                        </Pressable>
                      )}
                    </View>
                  </>
                );
              })() : null}
            </SafeAreaView>
          </View>
        </View>
      </RnModal>
      <FormBuilderModal
        open={Boolean(websiteFormDraft)}
        title="Website enquiry form"
        intro="Shown to parents on your school website and used for walk-in enquiries. Keep it short so more parents submit it."
        audience="parents"
        fields={websiteFormDraft || []}
        suggestions={data?.school?.platformForms?.website ?? []}
        commonFields={COMMON_ENQUIRY_FIELDS}
        lockedIds={["studentName", "classWanted", "phone"]}
        classOptions={[...new Set(classOptions.map((option) => option.label))]}
        canEdit={can(user, "school.edit")}
        onChange={(fields) => setWebsiteFormDraft(fields)}
        onSave={saveWebsiteForm}
        onClose={closeWebsiteForm}
      />
      {!admissionsWide ? (
        <RnModal visible={admitOpen && Boolean(selected)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setAdmitOpen(false)}>
          <SafeAreaView className="flex-1 bg-white" edges={["top", "bottom"]}>
            <View className="flex-row items-center px-2 py-2">
              <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} onPress={() => setAdmitOpen(false)} className="flex-row items-center px-1 py-1">
                <Ionicons name="chevron-back" size={22} color="#1F45C7" />
                <Text className="text-[15px] font-medium text-[#1F45C7]">Lead</Text>
              </Pressable>
            </View>
            <Text className="px-4 text-[22px] font-bold text-ink-900" numberOfLines={1}>
              Admit {selected?.studentName || "student"}
            </Text>
            <Text className="px-4 pb-2 text-xs text-ink-500">Filled in from the enquiry</Text>
            {selected ? (
              <StudentAdmitForm
                key={selected.id}
                wizard
                classes={data?.classes ?? []}
                parents={data?.peopleParents ?? []}
                admissionFeeLines={data?.admissionFeeLines ?? []}
                admissionForm={data?.school?.admissionForm ?? []}
                monthlyFees={monthlyFeeByClass(data)}
                initial={admitInitial(selected)}
                submitLabel="Admit student"
                onSubmit={admitLead}
              />
            ) : null}
          </SafeAreaView>
        </RnModal>
      ) : null}
      {kitFor ? <AdmissionKitModal token={token} studentId={kitFor.id} headline={kitFor.headline} onClose={() => setKitFor(null)} /> : null}
      <Modal open={admissionsWide && admitOpen && Boolean(selected)} wide title={selected ? `Admit ${selected.studentName || "student"}` : "Admit student"} onClose={() => setAdmitOpen(false)}>
        {selected ? (
          <View className="gap-3">
            <Text className="text-sm text-ink-700">Filled in from the enquiry. Check the details, pick the class and billing month, then admit.</Text>
            <StudentAdmitForm
              key={selected.id}
              classes={data?.classes ?? []}
              parents={data?.peopleParents ?? []}
              admissionFeeLines={data?.admissionFeeLines ?? []}
              admissionForm={data?.school?.admissionForm ?? []}
              initial={admitInitial(selected)}
              submitLabel="Admit student"
              onSubmit={admitLead}
            />
          </View>
        ) : null}
      </Modal>
      <Modal open={timelineOpen && Boolean(selected)} title="Lead timeline" onClose={() => setTimelineOpen(false)}>
        <View className="gap-4">
          {selected ? (
            <View className="rounded-md border border-ink-100 bg-ink-50 px-4 py-3">
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-semibold text-ink-900" numberOfLines={1}>{selected.studentName}</Text>
                  <Text className="mt-0.5 text-xs text-ink-700">{selected.phone || "No phone"} · {selected.classWanted || "No class"}</Text>
                </View>
                <View className="flex-row items-center gap-1.5">
                  <View className="h-2 w-2 rounded-full" style={{ backgroundColor: leadStatusColor(selected.status) }} />
                  <Text className="text-xs font-semibold text-ink-800">{leadStatusLabel(selected.status)}</Text>
                </View>
              </View>
            </View>
          ) : null}
          <View className="gap-3">
            {timelineEvents.map((event, index) => {
              const tone = admissionTimelineTone(event.kind);
              return (
                <View key={event.id} className="flex-row gap-3">
                  <View className="items-center">
                    <View className={`h-9 w-9 items-center justify-center rounded-full border ${tone.border} ${tone.bg}`}>
                      <Ionicons name={admissionTimelineIcon(event.kind) as keyof typeof Ionicons.glyphMap} size={17} color={tone.icon} />
                    </View>
                    {index < timelineEvents.length - 1 ? <View className="mt-1 w-px flex-1 bg-ink-200" /> : null}
                  </View>
                  <View className="min-w-0 flex-1 rounded-md border border-ink-100 bg-white px-4 py-3">
                    <View className="flex-row flex-wrap items-start justify-between gap-2">
                      <Text className="min-w-0 flex-1 text-sm font-semibold text-ink-900">{event.title}</Text>
                      <Text className="text-[11px] text-ink-500">{event.createdAt}</Text>
                    </View>
                    {event.actorName ? <Text className="mt-1 text-xs text-ink-600">By {event.actorName}</Text> : null}
                    {event.body ? <AdmissionTimelineBody body={event.body} /> : null}
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      </Modal>
    </>
  );
  const walkInSheet = (
      <RnModal visible={walkInOpen} transparent={admissionsWide} animationType={admissionsWide ? "fade" : "slide"} presentationStyle={admissionsWide ? undefined : "fullScreen"} onRequestClose={() => setWalkInOpen(false)}>
        <View className={admissionsWide ? "flex-1 flex-row justify-end" : "flex-1 bg-white"}>
          {admissionsWide ? <Pressable accessibilityLabel="Close" className="absolute inset-0 bg-black/30" onPress={() => setWalkInOpen(false)} /> : null}
          <View className={admissionsWide ? "h-full w-full max-w-[480px] border-l border-ink-200 bg-white shadow-xl" : "flex-1 bg-white"}>
            <SafeAreaView className="flex-1" edges={["top", "bottom"]}>
              <View className="flex-row items-center gap-2 border-b border-ink-100 px-4 py-3">
                <Text className="flex-1 text-lg font-semibold text-ink-900">New walk-in</Text>
                {can(user, "school.edit") ? (
                  <Pressable accessibilityRole="button" accessibilityLabel="More" onPress={() => setWalkInMenu((v) => !v)} className="h-8 w-8 items-center justify-center rounded-full bg-ink-100">
                    <Ionicons name="ellipsis-horizontal" size={17} color="#3d4f66" />
                  </Pressable>
                ) : null}
                <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => setWalkInOpen(false)} className="h-8 w-8 items-center justify-center rounded-full bg-ink-100">
                  <Ionicons name="close" size={18} color="#3d4f66" />
                </Pressable>
              </View>
              {walkInMenu ? (
                <Pressable
                  onPress={() => {
                    setWalkInMenu(false);
                    openAdmissionFormSettings();
                  }}
                  className="mx-4 mt-2 flex-row items-center gap-2 rounded-xl border border-ink-100 bg-white px-3 py-3 shadow-sm"
                >
                  <Ionicons name="settings-outline" size={17} color="#1F45C7" />
                  <Text className="flex-1 text-sm text-ink-900">Change enquiry form fields</Text>
                  <Ionicons name="chevron-forward" size={15} color="#94a3b8" />
                </Pressable>
              ) : null}
              <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
                {admissionFields.map((field) => {
                  const label = `${field.label}${field.required ? " *" : ""}`;
                  const head = <Text className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</Text>;
                  const box = "h-12 rounded-xl border border-ink-200 bg-white px-3 text-[15px] text-ink-900";
                  const value = walkInValues[field.id] || "";
                  const set = (v: string) => setWalkInValues((current) => ({ ...current, [field.id]: v }));
                  if (field.id === "classWanted") {
                    const options = classOptions.length ? classOptions.map((o) => o.label) : field.options;
                    return (
                      <View key={field.id}>
                        {head}
                        <View className="flex-row flex-wrap gap-2">
                          {options.map((opt) => {
                            const on = value === opt;
                            return (
                              <Pressable key={opt} onPress={() => set(opt)} className={`h-10 min-w-[52px] items-center justify-center rounded-xl border px-3 ${on ? "border-[#1F45C7] bg-[#1F45C7]" : "border-ink-200 bg-white"}`}>
                                <Text className={`text-sm font-semibold ${on ? "text-white" : "text-ink-800"}`}>{opt}</Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    );
                  }
                  if (field.id === "phone") {
                    const digits = value.replace(/\D/g, "");
                    const match = digits.length === 10 ? leads.find((l) => String(l.phone || "").replace(/\D/g, "").slice(-10) === digits) : undefined;
                    return (
                      <View key={field.id}>
                        {head}
                        <View className="h-12 flex-row items-center rounded-xl border border-ink-200 bg-white">
                          <View className="h-full justify-center border-r border-ink-200 bg-ink-50 px-3">
                            <Text className="text-[15px] font-medium text-ink-600">+91</Text>
                          </View>
                          <TextInput
                            value={value}
                            onChangeText={(v) => set(v.replace(/[^\d]/g, "").slice(0, 10))}
                            keyboardType="phone-pad"
                            placeholder="10-digit mobile"
                            placeholderTextColor="#94a3b8"
                            className="h-full flex-1 px-3 text-[15px] text-ink-900"
                            style={{ includeFontPadding: false }}
                          />
                          {digits.length === 10 ? <Ionicons name="checkmark-circle" size={18} color="#16a34a" style={{ marginRight: 12 }} /> : null}
                        </View>
                        {match ? (
                          <Pressable
                            onPress={() => {
                              setWalkInOpen(false);
                              setSelectedId(match.id);
                              setLeadOpen(true);
                            }}
                            className="mt-2 flex-row items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5"
                          >
                            <Ionicons name="alert-circle-outline" size={16} color="#b45309" />
                            <Text className="flex-1 text-xs text-amber-900" numberOfLines={2}>
                              Already enquired on {new Date(match.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · {match.studentName || match.guardianName}
                              {match.classWanted ? ` (${match.classWanted})` : ""}
                            </Text>
                            <Text className="text-xs font-semibold text-amber-800">Open lead ›</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  }
                  if (field.id === "message" || field.type === "textarea") {
                    return (
                      <View key={field.id}>
                        {head}
                        <TextInput
                          value={value}
                          onChangeText={set}
                          multiline
                          textAlignVertical="top"
                          placeholder={field.id === "message" ? "What did they ask about?" : field.helpText || ""}
                          placeholderTextColor="#94a3b8"
                          className="rounded-xl border border-ink-200 bg-white px-3 py-3 text-[15px] text-ink-900"
                          style={{ minHeight: 96, includeFontPadding: false }}
                        />
                      </View>
                    );
                  }
                  if (["text", "email", "number"].includes(field.type)) {
                    return (
                      <View key={field.id}>
                        {head}
                        <TextInput
                          value={value}
                          onChangeText={set}
                          keyboardType={field.type === "email" ? "email-address" : field.type === "number" ? "numeric" : "default"}
                          autoCapitalize={field.type === "email" ? "none" : "words"}
                          placeholder={field.id === "studentName" ? "Child's full name" : field.id === "guardianName" ? "Parent or guardian" : field.type === "email" ? "name@email.com" : field.helpText || ""}
                          placeholderTextColor="#94a3b8"
                          className={box}
                          style={{ includeFontPadding: false }}
                        />
                      </View>
                    );
                  }
                  return (
                    <View key={field.id}>
                      <AdmissionFieldControl field={field} value={value} onChange={set} />
                    </View>
                  );
                })}
                {!admissionFields.length ? <Text className="text-sm text-ink-700">No enquiry fields are visible.</Text> : null}
                <View>
                  <Text className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">Follow up</Text>
                  <View className="flex-row flex-wrap gap-2">
                    {(
                      [
                        ["Tomorrow", 1],
                        ["In 3 days", 3],
                        ["Next week", 7],
                      ] as const
                    ).map(([text, days]) => {
                      const d = new Date();
                      d.setDate(d.getDate() + days);
                      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                      const on = walkInFollowUp === stamp && !walkInPickDate;
                      return (
                        <Pressable
                          key={text}
                          onPress={() => {
                            setWalkInPickDate(false);
                            setWalkInFollowUp(on ? "" : stamp);
                          }}
                          className={`h-9 justify-center rounded-full border px-3.5 ${on ? "border-[#1F45C7] bg-[#EEF3FF]" : "border-ink-200 bg-white"}`}
                        >
                          <Text className={`text-sm font-medium ${on ? "text-[#1F45C7]" : "text-ink-700"}`}>{text}</Text>
                        </Pressable>
                      );
                    })}
                    <Pressable
                      onPress={() => setWalkInPickDate((v) => !v)}
                      className={`h-9 justify-center rounded-full border px-3.5 ${walkInPickDate ? "border-[#1F45C7] bg-[#EEF3FF]" : "border-ink-200 bg-white"}`}
                    >
                      <Text className={`text-sm font-medium ${walkInPickDate ? "text-[#1F45C7]" : "text-ink-700"}`}>Pick date</Text>
                    </Pressable>
                  </View>
                  {walkInPickDate ? (
                    <View className="mt-2">
                      <DateField value={walkInFollowUp} onChange={setWalkInFollowUp} />
                    </View>
                  ) : null}
                  <Text className="mt-1.5 text-xs text-ink-500">
                    {walkInFollowUp
                      ? `Follow-up set for ${new Date(`${walkInFollowUp}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}.`
                      : "Optional. Leave empty if no call-back is needed."}
                  </Text>
                </View>
              </ScrollView>
              <View className="border-t border-ink-100 px-4 pb-2 pt-3">
                <Pressable onPress={() => void createWalkInLead()} className="h-12 flex-row items-center justify-center gap-1.5 rounded-xl bg-[#1F45C7]">
                  <Ionicons name="add" size={18} color="#fff" />
                  <Text className="text-[15px] font-semibold text-white">Add lead</Text>
                </Pressable>
              </View>
            </SafeAreaView>
          </View>
        </View>
      </RnModal>
  );
  const todayStamp = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const dueCount = leads.filter((l) => l.followUpAt && l.followUpAt <= todayStamp && l.status !== "ADMITTED" && l.status !== "REJECTED").length;
  const followText = (raw: string) => {
    const stamp = String(raw || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(stamp)) return "";
    const diff = Math.round((new Date(`${stamp}T00:00:00`).getTime() - new Date(`${todayStamp}T00:00:00`).getTime()) / 86400000);
    if (diff < 0) return `Call back overdue · ${-diff}d`;
    if (diff === 0) return "Call back today";
    if (diff === 1) return "Call back tomorrow";
    return `Call back ${new Date(`${stamp}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`;
  };
  const phoneSorted = [...filtered].sort((a, b) => {
    const da = a.followUpAt && a.status !== "ADMITTED" && a.status !== "REJECTED" ? a.followUpAt : "9999";
    const db = b.followUpAt && b.status !== "ADMITTED" && b.status !== "REJECTED" ? b.followUpAt : "9999";
    return da.localeCompare(db) || String(b.createdAt).localeCompare(String(a.createdAt));
  });

  if (!admissionsWide) {
    return (
      <View className="min-h-0 flex-1">
        <ScrollView className="h-full" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 110 }}>
          <View className="gap-3 pb-3">
            <View className="flex-row items-center justify-between">
              <Text className="text-[22px] font-bold tracking-tight text-ink-900">Admissions</Text>
              {can(user, "admissions.manage") ? (
                <Pressable accessibilityRole="button" onPress={() => setWalkInOpen(true)} className="h-10 flex-row items-center gap-1 rounded-full bg-[#1F45C7] px-4">
                  <Ionicons name="add" size={18} color="#fff" />
                  <Text className="text-sm font-semibold text-white">Walk-in</Text>
                </Pressable>
              ) : null}
            </View>
            {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {counts.map((row) => {
                const on = status === row.id;
                const warn = row.id === "FOLLOW_UP" && dueCount > 0;
                return (
                  <Pressable
                    key={row.id}
                    onPress={() => setStatus(row.id)}
                    className={`h-9 flex-row items-center gap-1.5 rounded-full border px-3 ${on ? "border-[#1F45C7] bg-[#EEF3FF]" : warn ? "border-amber-300 bg-amber-50" : "border-ink-200 bg-white"}`}
                  >
                    <Text className={`text-[13px] font-medium ${on ? "text-[#1F45C7]" : warn ? "text-amber-800" : "text-ink-700"}`}>{row.label}</Text>
                    <Text className={`text-[12px] ${on ? "text-[#1F45C7]" : warn ? "text-amber-700" : "text-ink-400"}`}>{row.n}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View className="h-11 flex-row items-center rounded-xl border border-ink-200 bg-white pl-3">
              <Ionicons name="search-outline" size={16} color="#94a3b8" />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search name, phone, class"
                placeholderTextColor="#94a3b8"
                className="h-full flex-1 px-2 text-sm text-ink-900"
                style={{ includeFontPadding: false }}
              />
            </View>
          </View>
          {phoneSorted.length ? (
            <View className="overflow-hidden rounded-2xl border border-ink-100 bg-white">
              {phoneSorted.map((lead, i) => {
                const name = lead.studentName || lead.guardianName || "Enquiry";
                const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
                const open = lead.status !== "ADMITTED" && lead.status !== "REJECTED";
                const fu = open ? followText(lead.followUpAt) : "";
                const digits = String(lead.phone || "").replace(/\D/g, "").slice(-10);
                return (
                  <Pressable
                    key={lead.id}
                    onPress={() => {
                      setSelectedId(lead.id);
                      setEditOpen(false);
                      setLeadOpen(true);
                    }}
                    className={`flex-row items-center gap-3 px-3 py-3 active:bg-slate-50 ${i ? "border-t border-ink-100" : ""}`}
                  >
                    <View className="h-10 w-10 items-center justify-center rounded-full bg-[#EEF3FF]">
                      <Text className="text-[13px] font-semibold text-[#1F45C7]">{initials || "?"}</Text>
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text className="text-[15px] font-semibold text-ink-900" numberOfLines={1}>{name}</Text>
                      <Text className="text-xs text-ink-500" numberOfLines={1}>
                        {[lead.classWanted, lead.guardianName ? `Parent: ${lead.guardianName}` : ""].filter(Boolean).join(" · ") || "No class yet"}
                      </Text>
                      <View className="mt-1 flex-row flex-wrap items-center gap-1.5">
                        <View className="flex-row items-center gap-1 rounded-full bg-ink-50 px-2 py-0.5">
                          <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: leadStatusColor(lead.status) }} />
                          <Text className="text-[11px] font-semibold text-ink-700">{leadStatusLabel(lead.status)}</Text>
                        </View>
                        {fu ? (
                          <Text className={`text-[11px] font-semibold ${fu.includes("overdue") || fu.includes("today") ? "text-red-600" : "text-amber-700"}`}>{fu}</Text>
                        ) : (
                          <Text className="text-[11px] text-ink-400">
                            {lead.source === "walk_in" ? "Walk-in" : "Website"} · {ago(lead.createdAt)}
                          </Text>
                        )}
                      </View>
                    </View>
                    {digits.length === 10 ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Call ${lead.guardianName || "parent"}`}
                        onPress={(e) => {
                          e.stopPropagation?.();
                          void Linking.openURL(`tel:+91${digits}`);
                        }}
                        className="h-10 w-10 items-center justify-center rounded-full bg-[#EEF3FF]"
                      >
                        <Ionicons name="call" size={17} color="#1F45C7" />
                      </Pressable>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View className="items-center rounded-2xl border border-ink-100 bg-white px-6 py-10">
              <Ionicons name="people-outline" size={28} color="#94a3b8" />
              <Text className="mt-2 text-sm font-semibold text-ink-900">No leads here</Text>
              <Text className="mt-1 text-center text-xs text-ink-500">Enquiries from the website and walk-ins show up here.</Text>
            </View>
          )}
        </ScrollView>
        {walkInSheet}
        {leadModals}
      </View>
    );
  }

  return (
    <ScrollView className="h-full" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 48 }}>
      <View className="mb-5 flex-row flex-wrap items-end justify-between gap-3">
        <View>
          <Text className="text-2xl font-semibold text-ink-900">Admissions</Text>
          <Text className="mt-1 text-sm text-ink-700">Enquiries, follow-ups and student onboarding in one place.</Text>
        </View>
        <View className="items-end gap-2">
          {can(user, "admissions.manage") ? <Button onPress={() => setWalkInOpen(true)}>Add walk-in lead</Button> : null}
          <Text className="text-xs text-ink-700">{leads.length} total {leads.length === 1 ? "enquiry" : "enquiries"}</Text>
        </View>
      </View>
      {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
      <View className="mb-5 flex-row flex-wrap gap-3">
        <AdmissionMetric icon="people-outline" label="Total leads" value={String(leads.length)} color="#475569" />
        <AdmissionMetric icon="sparkles-outline" label="New leads" value={String(counts.find((c) => c.id === "NEW")?.n || 0)} color="#2563eb" />
        <AdmissionMetric icon="time-outline" label="Need follow-up" value={String(counts.find((c) => c.id === "FOLLOW_UP")?.n || 0)} color="#d97706" />
        <AdmissionMetric icon="checkmark-circle-outline" label="Admitted" value={String(counts.find((c) => c.id === "ADMITTED")?.n || 0)} color="#15803d" />
      </View>
      <View className="overflow-hidden rounded-md bg-white">
          <View className="flex-row flex-wrap items-end gap-3 px-4 pb-4 pt-5">
            <View className="min-w-[260px] flex-1">
              <Field label="Search leads">
                <Input value={query} onChangeText={setQuery} placeholder="Student, guardian, phone, class…" />
              </Field>
            </View>
            <View className="min-w-[220px]">
              <Dropdown label="Status" value={status} options={counts.map((row) => ({ id: row.id, label: `${row.label} (${row.n})` }))} onChange={setStatus} />
            </View>
          </View>
          <View className="border-t border-ink-100">
            {filtered.length ? (
              <View className="flex-row">
                <View className="min-w-0 flex-1">
                  <ScrollView horizontal showsHorizontalScrollIndicator>
                    {leadDataTable}
                  </ScrollView>
                </View>
                {leadActionColumn}
              </View>
            ) : <Empty title="No leads" body="No admission enquiries match this filter." />}
          </View>
      </View>
      {walkInSheet}
      {leadModals}
    </ScrollView>
  );
}

function shiftDay(value: string, delta: number) {
  const [y, m, d] = value.split("-").map(Number);
  const next = new Date(y, m - 1, d + delta);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
}

function leaveDay(value: string) {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return value;
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

function leaveRange(from: string, to: string) {
  return !to || from === to ? leaveDay(from) : `${leaveDay(from)} – ${leaveDay(to)}`;
}

export function StaffBoard() {
  const { data, reload, reloadInBackground } = useRecord();
  const qrOn = data?.staffAttendanceSetup?.qr !== false;
  const { token, user } = useSession();
  const toast = useToast();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const phone = width < 768;
  const staff = data?.staff ?? [];
  const [q, setQ] = useState("");
  // Phone: the search box opens from the 🔍 in the toolbar (it stays open while there's text).
  const [phoneSearch, setPhoneSearch] = useState(false);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [times, setTimes] = useState<Record<string, string>>({});
  const staffParams = useLocalSearchParams<{ view?: string | string[]; person?: string | string[] }>();
  const viewParam = Array.isArray(staffParams.view) ? staffParams.view[0] : staffParams.view;
  const personParam = (Array.isArray(staffParams.person) ? staffParams.person[0] : staffParams.person) || "";
  const [staffView, setStaffView] = useState<"today" | "directory" | "salary" | "phone">(
    viewParam === "salary" ? "salary" : viewParam === "phone" ? "phone" : "today"
  );
  useEffect(() => {
    if (viewParam === "salary") setStaffView("salary");
  }, [viewParam]);
  // The open tab lives in the URL (?view=monthly|salary|phone) so a refresh stays on it.
  function pickStaffTab(id: string) {
    if (id === "timesheet") {
      setTimesheetOpen(true);
      setGridOpen(false);
    } else {
      setTimesheetOpen(false);
      setStaffView(id as typeof staffView);
    }
    router.setParams({ view: id === "timesheet" ? "monthly" : id === "today" ? undefined : id });
  }
  const [detailMonth, setDetailMonth] = useState<string | undefined>(undefined);
  const [dirKind, setDirKind] = useState<"" | "teacher" | "staff">("");
  const [staffFilter, setStaffFilter] = useState<"" | "PRESENT" | "LATE" | "ABSENT" | "LEAVE" | "UNMARKED">("");
  const [savedTimes, setSavedTimes] = useState<Record<string, string>>({});
  const [savedDate, setSavedDate] = useState("");
  const timesRef = useRef(times);
  const marksRef = useRef(marks);
  timesRef.current = times;
  // Times kept on screen after a save are only a bridge until the reload lands: fresh data wins, so a
  // QR / location mark made since then shows here (and is never saved back as blank).
  useEffect(() => {
    setTimes({});
    setSavedTimes({});
  }, [data?.staff]);
  marksRef.current = marks;
  const [timesheetOpen, setTimesheetOpen] = useState(viewParam === "monthly");
  const [gridOpen, setGridOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [staffMenuOpen, setStaffMenuOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [infoFor, setInfoFor] = useState<(typeof staff)[number] | null>(null);
  const [reviseFor, setReviseFor] = useState<(typeof staff)[number] | null>(null);
  const [detailFor, setDetailState] = useState<(typeof staff)[number] | null>(null);
  // The open profile lives in the URL (?person=staff:<id>) so a refresh lands back on it.
  function setDetailFor(p: (typeof staff)[number] | null) {
    setDetailState(p);
    router.setParams({ person: p ? `${p.kind}:${p.id}` : undefined });
  }
  const lastPersonParam = useRef(personParam);
  useEffect(() => {
    const before = lastPersonParam.current;
    lastPersonParam.current = personParam;
    if (!personParam) {
      if (before) setDetailState(null);
      return;
    }
    const [kind, id] = personParam.split(":");
    setDetailState((cur) => (cur && cur.kind === kind && cur.id === id ? cur : staff.find((row) => row.kind === kind && row.id === id) ?? cur));
  }, [personParam, staff]);
  const [editFor, setEditFor] = useState<(typeof staff)[number] | null>(null);
  const [decidedOpen, setDecidedOpen] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState("");
  const pendingLeave = data?.pendingLeave ?? [];
  const calendar = useMemo(
    () => calendarFrom(data?.school?.holidays, data?.timetable?.weekdays),
    [data?.school?.holidays, data?.timetable?.weekdays]
  );
  const today = ymd(new Date());
  const [date, setDate] = useState(today);
  const dayClosed = closedReason(date, calendar);
  const dayFuture = date > today;
  const locked = Boolean(dayClosed || dayFuture);
  const lockedNote = dayFuture ? "That day has not come yet." : closedCaption(dayClosed);
  const canManage = can(user, "staff.edit");
  // Salary is separate from managing employees: see / approve / pay.
  const salaryAccess = {
    view: can(user, "salary.view") || can(user, "salary.approve") || can(user, "salary.pay"),
    approve: can(user, "salary.approve"),
    pay: can(user, "salary.pay"),
  };
  const canMark = canManage || can(user, "staff.attendance");
  const canDirectory = canManage || can(user, "staff.view");
  const canHours = can(user, "school.edit") || canMark;

  useEffect(() => {
    if (!pendingLeave.length) setLeaveOpen(false);
  }, [pendingLeave.length]);

  /** People with two shifts are marked per shift: each shift's saved mark with this screen's unsaved taps on top. */
  function shiftMarksOf(p: (typeof staff)[number]) {
    const parts = shiftsOn(p.shifts, date);
    if (parts.length < 2) return [];
    return shiftMarksFor(parts, dayOn(p.days, date)).map((m) => {
      const local = marksRef.current[`${p.kind}:${p.id}@${m.shiftId}`];
      return { ...m, status: (local || m.status) as typeof m.status, touched: Boolean(local) };
    });
  }

  function statusOf(p: (typeof staff)[number], shiftId = "") {
    const key = `${p.kind}:${p.id}`;
    const hit = dayOn(p.days, date);
    const onLeave = (p.leaveDays ?? []).some((d) => dayKey(d.date) === date);
    const saved = (hit?.status || "").toUpperCase();
    const local = String(marksRef.current[key] ?? marks[key] ?? "").toUpperCase();
    if (saved === "LEAVE" || onLeave || (date === today && (p.today || "").toUpperCase() === "LEAVE")) return "LEAVE";
    const shiftMarks = shiftMarksOf(p);
    if (shiftMarks.length) {
      if (shiftId) return shiftMarks.find((m) => m.shiftId === shiftId)?.status || (locked ? "" : "ABSENT");
      const touched = shiftMarks.some((m) => m.touched);
      return (!touched && saved) || dayOfShifts(shiftMarks)?.status || (locked ? "" : "ABSENT");
    }
    if (local === "PRESENT" || local === "ABSENT" || local === "LATE") return local;
    if (saved === "PRESENT" || saved === "ABSENT" || saved === "LATE") return saved;
    // Staff not marked yet start as Absent: Present has to be marked (or scanned).
    if (!locked) return "ABSENT";
    return "";
  }

  function arrivalOf(p: (typeof staff)[number]) {
    // Half day = came for one of two shifts: counted with those who came.
    const st = statusOf(p).toUpperCase();
    return st === "HALF_DAY" ? "PRESENT" : st;
  }

  function timesOf(p: (typeof staff)[number], shiftId = "") {
    if (shiftId) return shiftMarksOf(p).find((m) => m.shiftId === shiftId)?.inAt || "";
    const key = `${p.kind}:${p.id}`;
    const local = timesRef.current[key];
    if (local !== undefined) return local;
    return dayOn(p.days, date)?.inAt || "";
  }

  const payrollRules =
    parsePayrollRules(data?.payrollRules ? JSON.stringify(data.payrollRules) : null);

  async function saveDay() {
    if (locked) {
      toast.show(lockedNote || "Attendance is not marked.");
      return;
    }
    try {
      // Someone whose shift has not begun and who has no mark is not absent yet: leave them for later.
      const due = staff.filter((p) => isMarked(p) || statusOf(p) === "LEAVE" || !shiftNotStarted(p, date) || shiftMarksOf(p).some((m) => m.status));
      if (!due.length) {
        toast.show("No shift has started yet.");
        return;
      }
      const rows = due.map((p) => {
        const status = statusOf(p).toUpperCase();
        const hit = dayOn(p.days, date);
        const seenInAt = hit?.inAt || "";
        if (status === "LEAVE") {
          return { kind: p.kind || "staff", id: p.id, status: "LEAVE" as const, inAt: "", outAt: "", seenInAt };
        }
        const shiftMarks = shiftMarksOf(p);
        if (shiftMarks.length) {
          const savedMarks = shiftMarksFor(shiftsOn(p.shifts, date), hit);
          return {
            kind: p.kind || "staff",
            id: p.id,
            status: "PRESENT" as const,
            inAt: hit?.inAt || "",
            outAt: hit?.outAt || "",
            seenInAt,
            // A shift that has not begun and has no mark is left for later.
            shifts: shiftMarks
              .filter((m) => m.status || !shiftNotStarted(p, date, new Date(), m.shiftId))
              .map((m) => ({ shiftId: m.shiftId, status: m.status || "ABSENT", seenInAt: savedMarks.find((s) => s.shiftId === m.shiftId)?.inAt || "" })),
          };
        }
        const inAt = status === "ABSENT" ? "" : timesOf(p) || "";
        return {
          kind: p.kind || "staff",
          id: p.id,
          status: (status === "LATE" ? "LATE" : status === "ABSENT" ? "ABSENT" : "PRESENT") as "PRESENT" | "ABSENT" | "LATE",
          inAt,
          outAt: status === "ABSENT" ? "" : hit?.outAt || "",
          seenInAt,
        };
      });
      const saved = await act<{ ok: true; days?: { kind: string; id: string; inAt?: string; status?: string }[] }>(
        token,
        "markStaffAttendance",
        { date, rows }
      );
      const frozen: Record<string, string> = {};
      for (const row of saved.days ?? []) {
        frozen[`${row.kind}:${row.id}`] = row.inAt || "";
      }
      for (const row of rows) {
        const key = `${row.kind}:${row.id}`;
        if (frozen[key] === undefined) frozen[key] = row.inAt || "";
      }
      toast.show("Saved the day.");
      setTimes(frozen);
      setSavedTimes(frozen);
      setSavedDate(date);
      setMarks({});
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not save.");
    }
  }

  async function decide(requestId: string, yesDecision: boolean) {
    setLeaveBusy(`${requestId}:${yesDecision ? "yes" : "no"}`);
    try {
      await act(token, "decideLeave", { requestId, yes: yesDecision });
      toast.show(yesDecision ? "Leave approved." : "Leave rejected.");
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setLeaveBusy("");
    }
  }

  async function addStaff(values: StaffAdmitPayload, files: StaffAdmitFiles = {}) {
    const created = await act<{ ok: true; kind: "teacher" | "staff" | "parent"; id: string }>(token, "createStaffMember", values);
    const failed: string[] = [];
    if (created?.id && (created.kind === "teacher" || created.kind === "staff")) {
      for (const [fieldId, file] of Object.entries(files)) {
        try {
          const uploaded = await uploadFile(token, file, { kind: "staffDocument", staffKind: created.kind, staffId: created.id });
          await act(token, "setStaffOnboardingFile", { kind: created.kind, id: created.id, fieldId, path: uploaded.path });
        } catch {
          failed.push(fieldId);
        }
      }
    }
    if (failed.length) toast.show(`Added, but ${failed.length} document${failed.length === 1 ? "" : "s"} did not upload.`);
    setAddOpen(false);
    toast.show("Added. They log in with this mobile, then change the first password on Profile.");
    await reload();
  }

  async function editStaff(values: StaffAdmitPayload, files: StaffAdmitFiles = {}) {
    if (!editFor) return;
    const kind = editFor.kind === "teacher" ? "teacher" : "staff";
    // File fields keep their stored path; only text answers go back as form values.
    const customValues = Object.fromEntries(Object.entries(values.customValues ?? {}).filter(([, v]) => !String(v).startsWith("private/")));
    if (editFor.kind === "teacher") {
      await act(token, "updateTeacher", {
        teacherId: editFor.id,
        name: values.name,
        email: values.email || editFor.email || "",
        phone: values.phone,
        employeeId: editFor.employeeId || "",
        roleId: values.roleId,
        joinedOn: values.joinedOn,
        address: values.address,
        city: values.city,
        state: values.state,
        pincode: values.pincode,
        qualification: customValues.qualification ?? editFor.qualification ?? "",
        managerId: values.managerId || null,
        classIds: values.classIds,
        customValues,
      });
    } else {
      // Salary changes go through Revise salary (history), never through Edit.
      const { monthlySalary: _salary, ...rest } = values;
      await act(token, "updateStaffMember", {
        staffId: editFor.id,
        ...rest,
        customValues,
        managerId: values.managerId || null,
      });
      // "Also a teacher": class teacher lives on their teaching profile.
      const before = [...(editFor.teachClassIds ?? [])].sort().join(",");
      if (editFor.teaches && [...values.classIds].sort().join(",") !== before) {
        await act(token, "setStaffClassTeacher", { staffId: editFor.id, classIds: values.classIds });
      }
    }
    const failed: string[] = [];
    for (const [fieldId, file] of Object.entries(files)) {
      try {
        const uploaded = await uploadFile(token, file, { kind: "staffDocument", staffKind: kind, staffId: editFor.id });
        await act(token, "setStaffOnboardingFile", { kind, id: editFor.id, fieldId, path: uploaded.path });
      } catch {
        failed.push(fieldId);
      }
    }
    if (failed.length) toast.show(`Saved, but ${failed.length} document${failed.length === 1 ? "" : "s"} did not upload.`);
    setEditFor(null);
    setInfoFor(null);
    toast.show("Employee saved.");
    await reload();
  }

  const pendingWaiting = pendingLeave.filter((row) => row.status === "WAITING");
  const yes = staff.filter((p) => arrivalOf(p) === "PRESENT").length;
  const late = staff.filter((p) => arrivalOf(p) === "LATE").length;
  const no = staff.filter((p) => arrivalOf(p) === "ABSENT").length;
  const onLeave = staff.filter((p) => arrivalOf(p) === "LEAVE").length;
  const needle = q.trim().toLowerCase();
  const isMarked = (p: (typeof staff)[number], shiftId = "") => {
    const key = `${p.kind}:${p.id}`;
    const shiftMarks = shiftMarksOf(p);
    if (shiftMarks.length && !(dayOn(p.days, date)?.status === "LEAVE")) {
      if (shiftId) return Boolean(shiftMarks.find((m) => m.shiftId === shiftId)?.status);
      // Marked = every shift that has begun has a mark.
      return shiftMarks.some((m) => m.status) && shiftMarks.every((m) => m.status || shiftNotStarted(p, date, new Date(), m.shiftId));
    }
    return Boolean(dayOn(p.days, date)?.status || marksRef.current[key] || marks[key]);
  };
  const unmarked = locked ? 0 : staff.filter((p) => arrivalOf(p) !== "LEAVE" && !isMarked(p)).length;
  // Nobody has marked them, so the list shows A but they are not counted absent.
  const blank = locked ? 0 : staff.filter((p) => arrivalOf(p) === "ABSENT" && !isMarked(p)).length;
  const leaveAsked = new Set(pendingWaiting.map((r) => r.subjectId));
  // First day the school marked staff attendance in the app; empty days before it aren't "absent".
  const staffStarted = staff.reduce((min, p) => (p.days ?? []).reduce((m, d) => (dayKey(d.date) && dayKey(d.date) < m ? dayKey(d.date) : m), min), "9999-12-31");
  const matchesFilter = (p: (typeof staff)[number]) => {
    if (!staffFilter) return true;
    if (staffFilter === "UNMARKED") return arrivalOf(p) !== "LEAVE" && !isMarked(p);
    return arrivalOf(p) === staffFilter && (staffFilter === "LEAVE" || isMarked(p));
  };
  const shown = staff.filter(
    (p) =>
      (!needle || [p.name, p.role, p.phone, p.employeeId || ""].join(" ").toLowerCase().includes(needle)) &&
      (!dirKind || (dirKind === "teacher" ? p.kind === "teacher" : p.kind !== "teacher")) &&
      matchesFilter(p)
  );
  // Schools that use shifts see the day under each shift; everyone else keeps one plain list.
  const showShiftHeads = staff.some((p) => shiftOn(p.shifts, date));
  const shiftGroups = groupByShift(shown, date, payrollRules);
  // Teachers / Staff chips (only when the school has both).
  const kindChips =
    staff.some((p) => p.kind === "teacher") && staff.some((p) => p.kind !== "teacher") ? (
      <View className="flex-row items-center gap-1.5">
        {([["", "All"], ["teacher", "Teachers"], ["staff", "Staff"]] as const).map(([id, label]) => (
          <Pressable
            key={id || "all"}
            accessibilityRole="radio"
            accessibilityState={{ checked: dirKind === id }}
            onPress={() => setDirKind(id)}
            className={`h-8 justify-center rounded-full px-3 ${dirKind === id ? "bg-ink-900" : "border border-ink-200 bg-white"}`}
          >
            <Text className={`text-[13px] font-medium ${dirKind === id ? "text-white" : "text-ink-700"}`}>{label}</Text>
          </Pressable>
        ))}
      </View>
    ) : null;
  const editRoleOptions = editFor?.kind === "teacher"
    ? (data?.staffRoles ?? []).filter((r) => r.portal === "TEACHER")
    : (data?.staffRoles ?? []).filter((r) => r.portal !== "TEACHER" && r.portal !== "PARENT" && r.portal !== "STUDENT");
  const editInitial = editFor
    ? {
        name: editFor.name,
        phone: editFor.phone || "",
        roleId: editFor.roleId || editRoleOptions[0]?.id || "",
        classIds: editFor.classIds ?? editFor.teachClassIds ?? [],
        joinedOn: editFor.joinedOn || today,
        email: editFor.email || "",
        address: editFor.address || "",
        city: editFor.city || "",
        state: editFor.state || "",
        pincode: editFor.pincode || "",
        managerId: editFor.managerId || "",
        monthlySalary: String(editFor.salary ?? 30000),
        customValues: {
          ...(editFor.onboardingValues ?? {}),
          ...(editFor.qualification && !editFor.onboardingValues?.qualification ? { qualification: editFor.qualification } : {}),
        },
      }
    : undefined;

  const staffTabs = (
    [
      ["today", "Today", canMark],
      ["timesheet", "Monthly", canMark],
      ["salary", "Salary", salaryAccess.view],
      ["phone", "Phone use", FEATURES.teacherPhones && Boolean(data?.school?.schoolDay?.enabled)],
    ] as const
  ).filter(([, , on]) => on);
  const tabsBar =
    staffTabs.length > 1 ? (
      // Plain underline tabs (no grey box), on phone and desktop.
      <View className={`flex-row border-b border-ink-100 ${phone ? "mx-3 mt-1" : "mx-4 mt-2 gap-6"}`}>
        {staffTabs.map(([id, label]) => {
          const on = (timesheetOpen ? "timesheet" : canMark ? staffView : "directory") === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => pickStaffTab(id)}
              className={`-mb-px justify-center border-b-2 ${phone ? "h-11 min-w-0 flex-1 items-center" : "h-11"} ${on ? "border-[#1F45C7]" : "border-transparent"}`}
            >
              <Text numberOfLines={1} className={`${phone ? "text-[14px]" : "text-[14px]"} font-semibold ${on ? "text-[#1F45C7]" : "text-ink-500 hover:text-ink-800"}`}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    ) : staffTabs.length > 1 ? (
      <View className={`flex-row rounded-xl bg-ink-100 p-1 ${phone ? "mx-3 mt-3" : "mx-4 mt-4 self-start"}`}>
        {staffTabs.map(([id, label]) => {
          const on = (timesheetOpen ? "timesheet" : canMark ? staffView : "directory") === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => pickStaffTab(id)}
              className={`h-9 items-center justify-center rounded-lg ${phone ? "min-w-0 flex-1 px-1" : "px-4"} ${on ? "bg-white" : ""}`}
              style={on ? { shadowColor: "#0f172a", shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } } : undefined}
            >
              {/* One line always: on narrow phones the label shrinks a little instead of wrapping and getting cut. */}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                className={`text-[13px] font-semibold ${on ? "text-ink-900" : "text-ink-500"}`}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    ) : null;
  const dirNeedle = q.trim().toLowerCase();
  const dirRows = staff
    .filter((p) => !dirKind || (dirKind === "teacher" ? p.kind === "teacher" : p.kind !== "teacher"))
    .filter((p) => !dirNeedle || [p.name, p.role, p.phone, p.employeeId || ""].join(" ").toLowerCase().includes(dirNeedle))
    .sort((a, b) => a.name.localeCompare(b.name));
  const directory = (
    <Card className="min-h-0 flex-1">
      {tabsBar}
      <View className={phone ? "gap-2 border-b border-ink-100 px-3 py-3" : "gap-3 border-b border-ink-100 px-4 py-4"}>
        <View className="flex-row items-center gap-2">
          <Text className="flex-1 text-[20px] font-bold tracking-tight text-ink-900">Employees</Text>
          {canManage ? (
            <Pressable onPress={() => setBulkOpen(true)} className="h-10 justify-center rounded-full border border-ink-200 px-3.5">
              <Text className="text-sm font-semibold text-ink-800">Import</Text>
            </Pressable>
          ) : null}
          {canManage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add employee"
              onPress={() => setAddOpen(true)}
              className="h-10 flex-row items-center gap-1 rounded-full bg-[#1F45C7] px-3.5"
            >
              <Ionicons name="add" size={18} color="#fff" />
              <Text className="text-sm font-semibold text-white">Add</Text>
            </Pressable>
          ) : null}
        </View>
        <View className="flex-row gap-1.5">
          {(
            [
              ["", `All ${staff.length}`],
              ["teacher", `Teachers ${staff.filter((p) => p.kind === "teacher").length}`],
              ["staff", `Office & support ${staff.filter((p) => p.kind !== "teacher").length}`],
            ] as const
          ).map(([id, label]) => (
            <Pressable
              key={id || "all"}
              onPress={() => setDirKind(id)}
              className={`h-8 justify-center rounded-full px-3 ${dirKind === id ? "bg-ink-900" : "border border-ink-200 bg-white"}`}
            >
              <Text className={`text-[13px] font-medium ${dirKind === id ? "text-white" : "text-ink-700"}`}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <View className="flex-row items-center rounded-xl border border-ink-200 bg-white pl-3">
          <Ionicons name="search-outline" size={16} color="#94a3b8" />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search name, role or phone"
            placeholderTextColor="#94a3b8"
            autoCapitalize="none"
            autoCorrect={false}
            className="min-w-0 flex-1 px-2 py-2.5 text-sm text-ink-900"
          />
        </View>
      </View>
      <ScrollView className="min-h-0 flex-1" keyboardShouldPersistTaps="handled">
        {dirRows.map((p, i) => {
          const tel = phoneHref(p.phone);
          return (
            <Pressable
              key={`${p.kind}:${p.id}`}
              onPress={() => setInfoFor(p)}
              className={`flex-row items-center gap-3 px-4 py-3 active:bg-ink-50 hover:bg-ink-50 ${i ? "border-t border-ink-100" : ""}`}
            >
              <View className="h-10 w-10 items-center justify-center rounded-full bg-[#EEF3FF]">
                <Text className="text-xs font-bold text-[#1F45C7]">
                  {p.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
                </Text>
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] font-semibold text-ink-900" numberOfLines={1}>{p.name}</Text>
                <Text className="text-xs text-ink-500" numberOfLines={1}>
                  {p.kind === "teacher" ? "Teacher" : p.teaches ? `${p.role} · Teaches` : p.role}
                  {p.classLabels?.length ? ` · Class ${p.classLabels.join(", ")}` : ""}
                  {p.employeeId ? ` · ${p.employeeId}` : ""}
                </Text>
              </View>
              {tel ? (
                <Pressable
                  accessibilityLabel={`Call ${p.name}`}
                  onPress={(e) => {
                    e.stopPropagation?.();
                    void Linking.openURL(tel);
                  }}
                  className="h-9 w-9 items-center justify-center rounded-full bg-[#EEF3FF]"
                >
                  <Ionicons name="call" size={15} color="#1F45C7" />
                </Pressable>
              ) : null}
              <Ionicons name="chevron-forward" size={15} color="#cbd5e1" />
            </Pressable>
          );
        })}
        {!dirRows.length ? (
          <View className="px-4 py-8">
            <Empty title="No match" body="Try another name or clear the filter." />
          </View>
        ) : null}
      </ScrollView>
    </Card>
  );

  // Narrow laptops: icon-only (label shows on hover) so the toolbar stays on one line.
  const deskLabels = width >= 1280;
  const deskBtn = `h-11 flex-row items-center justify-center gap-2 rounded-lg border border-ink-200 bg-white hover:bg-ink-50 ${deskLabels ? "px-3.5" : "w-11"}`;
  const staffMoreMenu = !phone ? (
    // Desktop has room: show the two actions as plain buttons, no ⋯ menu.
    <>
      {canHours ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Payroll rules" {...({ title: "Payroll rules" } as object)} onPress={() => router.push("/school?tab=payroll" as never)} className={deskBtn}>
          <Ionicons name="options-outline" size={17} color="#334155" />
          {deskLabels ? <Text className="text-[14px] font-medium text-ink-800">Payroll rules</Text> : null}
        </Pressable>
      ) : null}
      {canHours ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Staff shifts" {...({ title: "Staff shifts" } as object)} onPress={() => router.push("/school?tab=shifts" as never)} className={deskBtn}>
          <Ionicons name="time-outline" size={17} color="#334155" />
          {deskLabels ? <Text className="text-[14px] font-medium text-ink-800">Shifts</Text> : null}
        </Pressable>
      ) : null}
      {canManage ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Import employees" {...({ title: "Import employees" } as object)} onPress={() => setBulkOpen(true)} className={deskBtn}>
          <Ionicons name="cloud-upload-outline" size={17} color="#334155" />
          {deskLabels ? <Text className="text-[14px] font-medium text-ink-800">Import</Text> : null}
        </Pressable>
      ) : null}
    </>
  ) :
    canHours || canManage ? (

            <View className="relative">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="More staff actions"
                onPress={() => setStaffMenuOpen((v) => !v)}
                className={phone ? "h-9 w-8 items-center justify-center rounded-full" : "h-10 w-10 items-center justify-center rounded-lg hover:bg-ink-50"}
              >
                <Ionicons name="ellipsis-horizontal" size={18} color="#334155" />
              </Pressable>
              {phone ? (
                <Sheet open={staffMenuOpen} onClose={() => setStaffMenuOpen(false)}>
                  <View className="gap-1 px-2 pb-2">
                    {(
                      [
                        canHours ? ["Payroll rules", "Late timing, salary basis, leave rules", "options-outline", () => router.push("/school?tab=payroll" as never)] : null,
                        canHours ? ["Staff shifts", "Morning, evening, office: who comes when", "time-outline", () => router.push("/school?tab=shifts" as never)] : null,
                        canManage ? ["Import employees", "Add many from an Excel or CSV sheet", "cloud-upload-outline", () => setTimeout(() => setBulkOpen(true), 250)] : null,
                      ].filter(Boolean) as [string, string, keyof typeof Ionicons.glyphMap, () => void][]
                    ).map(([label, hint, icon, go]) => (
                      <Pressable
                        key={label}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        onPress={() => {
                          setStaffMenuOpen(false);
                          go();
                        }}
                        className="flex-row items-center gap-3 rounded-xl px-2 py-3 active:bg-ink-50"
                      >
                        <View className="h-10 w-10 items-center justify-center rounded-xl bg-[#EEF3FF]">
                          <Ionicons name={icon} size={19} color="#1F45C7" />
                        </View>
                        <View className="min-w-0 flex-1">
                          <Text className="text-[15px] font-semibold text-ink-900">{label}</Text>
                          <Text className="text-[12px] text-ink-500">{hint}</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={16} color="#94a3b8" />
                      </Pressable>
                    ))}
                  </View>
                </Sheet>
              ) : staffMenuOpen ? (
                <View className="absolute right-0 top-11 w-52 rounded-xl border border-ink-100 bg-white p-1 shadow-xl">
                  {canHours ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Payroll rules"
                      onPress={() => {
                        setStaffMenuOpen(false);
                        router.push("/school?tab=payroll" as never);
                      }}
                      className="h-10 flex-row items-center gap-2 rounded-lg px-3 hover:bg-ink-50"
                    >
                      <Ionicons name="options-outline" size={15} color="#475569" />
                      <Text className="text-[13px] text-ink-800">Payroll rules</Text>
                    </Pressable>
                  ) : null}
                  {canManage ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Import employees"
                      onPress={() => {
                        setStaffMenuOpen(false);
                        setBulkOpen(true);
                      }}
                      className="h-10 flex-row items-center gap-2 rounded-lg px-3 hover:bg-ink-50"
                    >
                      <Ionicons name="cloud-upload-outline" size={15} color="#475569" />
                      <Text className="text-[13px] text-ink-800">Import employees</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          
    ) : null;

  const register = (
    <Card className={phone ? "min-h-0 flex-1 border-transparent shadow-none" : "min-h-0 flex-1"}>
      {tabsBar}
      <View className={phone ? "gap-2 border-b border-ink-100 px-3 py-2" : "gap-3 border-b border-ink-100 px-4 py-4"}>
        {phone ? (
          <>
            <View testID="staff-toolbar-controls" className="z-10 gap-2">
              <View className="flex-row items-center gap-1">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous day"
                  onPress={() => {
                    setDate(shiftDay(date, -1));
                    setMarks({});
                    setTimes({});
                  }}
                  className="h-10 w-10 items-center justify-center rounded-full border border-ink-200 bg-white"
                >
                  <Ionicons name="chevron-back" size={18} color="#1F45C7" />
                </Pressable>
                <View testID="staff-date" className="min-w-0 flex-1">
                  <DateField
                    title
                    value={date}
                    max={today}
                    closedReason={(value) => closedReason(value, calendar)}
                    onChange={(next) => {
                      setDate(next);
                      setMarks({});
                      setTimes({});
                    }}
                  />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next day"
                  disabled={date >= today}
                  onPress={() => {
                    setDate(shiftDay(date, 1));
                    setMarks({});
                    setTimes({});
                  }}
                  className={`h-10 w-10 items-center justify-center rounded-full border border-ink-200 bg-white ${date >= today ? "opacity-40" : ""}`}
                >
                  <Ionicons name="chevron-forward" size={18} color="#1F45C7" />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Search staff"
                  onPress={() => setPhoneSearch((v) => !v || Boolean(q))}
                  className={`h-9 w-8 items-center justify-center rounded-full ${phoneSearch || q ? "bg-[#EEF3FF]" : ""}`}
                >
                  <Ionicons name="search" size={18} color={phoneSearch || q ? "#1F45C7" : "#334155"} />
                </Pressable>
                {staffMoreMenu}
                {canManage ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="+ Add employee"
                    onPress={() => setAddOpen(true)}
                    className="h-9 w-9 items-center justify-center rounded-full bg-[#1F45C7]"
                  >
                    <Ionicons name="add" size={20} color="#fff" />
                  </Pressable>
                ) : null}
              </View>
              {phoneSearch || q ? (
                <View className="h-10 flex-row items-center rounded-lg bg-ink-50 pl-3">
                  <Ionicons name="search-outline" size={16} color="#94a3b8" />
                  <TextInput
                    value={q}
                    onChangeText={setQ}
                    placeholder="Name"
                    placeholderTextColor="#94a3b8"
                    accessibilityLabel="Search"
                    autoFocus={!q}
                    autoCapitalize="none"
                    autoCorrect={false}
                    className="h-full min-w-0 flex-1 px-2 text-sm text-ink-900"
                    style={{ includeFontPadding: false }}
                  />
                  {q ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Clear search"
                      onPress={() => {
                        setQ("");
                        setPhoneSearch(false);
                      }}
                      className="h-10 w-10 items-center justify-center"
                    >
                      <Ionicons name="close-circle" size={16} color="#94a3b8" />
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
            {!canMark ? (
              <Text className="text-[12px] leading-4 text-ink-500">
                View only. Turn on "Mark staff attendance" for {user?.roleName || "your role"} in Roles & permissions.
              </Text>
            ) : null}
            <View testID="staff-toolbar-summary">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, alignItems: "center" }}>
                {locked ? <Text className="mr-1 text-[13px] text-amber-800">{lockedNote.replace(/\.$/, "")}.</Text> : null}
                {(locked
                  ? []
                  : (
                      [
                        ["UNMARKED", `${unmarked} not marked`, "#475569", "#F1F5F9", unmarked > 0],
                        ["PRESENT", `${yes} in`, "#047857", "#ECFDF5", true],
                        ["LATE", `${late} late`, "#b45309", "#FFFBEB", late > 0],
                        ["ABSENT", `${Math.max(0, no - blank)} absent`, "#b91c1c", "#FEF2F2", no - blank > 0],
                        ["LEAVE", `${onLeave} on leave`, "#0369a1", "#F0F9FF", onLeave > 0],
                      ] as const
                    ).filter(([, , , , on]) => on)
                ).map(([id, label, fg, bg]) => {
                  const active = staffFilter === id;
                  return (
                    <Pressable
                      key={id}
                      onPress={() => setStaffFilter(active ? "" : id)}
                      className="h-8 flex-row items-center gap-1 rounded-full px-3"
                      style={{ backgroundColor: active ? fg : bg }}
                    >
                      <Text className="text-[13px] font-semibold" style={{ color: active ? "#fff" : fg }}>{label}</Text>
                      {active ? <Ionicons name="close" size={12} color="#fff" /> : null}
                    </Pressable>
                  );
                })}
                {pendingLeave.length ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Leave requests (${pendingLeave.length})`} onPress={() => setLeaveOpen(true)} className="h-8 flex-row items-center gap-1 rounded-full bg-amber-50 px-3">
                    <Ionicons name="airplane-outline" size={13} color="#b45309" />
                    <Text className="text-[13px] font-semibold text-amber-800">{`${pendingWaiting.length || pendingLeave.length} leave`}</Text>
                  </Pressable>
                ) : null}
                {staff.some((p) => p.kind === "teacher") && staff.some((p) => p.kind !== "teacher")
                  ? ([["teacher", "Teachers"], ["staff", "Staff"]] as const).map(([id, label]) => {
                      const on = dirKind === id;
                      return (
                        <Pressable
                          key={id}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: on }}
                          onPress={() => setDirKind(on ? "" : id)}
                          className={`h-8 flex-row items-center gap-1 rounded-full px-3 ${on ? "bg-ink-900" : "border border-ink-200 bg-white"}`}
                        >
                          <Text className={`text-[13px] font-medium ${on ? "text-white" : "text-ink-700"}`}>{label}</Text>
                          {on ? <Ionicons name="close" size={12} color="#fff" /> : null}
                        </Pressable>
                      );
                    })
                  : null}
              </ScrollView>
            </View>
          </>
        ) : (
          <>
        <View testID="staff-toolbar-controls" className="z-10 flex-row flex-wrap items-center gap-2">
          <View className="h-10 min-w-[150px] flex-1 flex-row items-center rounded-lg bg-ink-50 pl-3">
            <Ionicons name="search-outline" size={16} color="#94a3b8" />
            <TextInput
              value={q}
              onChangeText={setQ}
              placeholder="Name"
              placeholderTextColor="#94a3b8"
              accessibilityLabel="Search"
              autoCapitalize="none"
              autoCorrect={false}
              className="h-full min-w-0 flex-1 px-2 text-sm text-ink-900"
              style={{ outlineStyle: "none" } as object}
            />
          </View>
          <View testID="staff-date" className="flex-row items-center gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous day"
              onPress={() => {
                setDate(shiftDay(date, -1));
                setMarks({});
                setTimes({});
              }}
              className="h-10 w-10 items-center justify-center rounded-full border border-ink-200 bg-white hover:bg-ink-50"
            >
              <Ionicons name="chevron-back" size={18} color="#1F45C7" />
            </Pressable>
            <View className="w-[160px]">
              <DateField
                title
                value={date}
                max={today}
                closedReason={(value) => closedReason(value, calendar)}
                onChange={(next) => {
                  setDate(next);
                  setMarks({});
                  setTimes({});
                }}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next day"
              disabled={date >= today}
              onPress={() => {
                setDate(shiftDay(date, 1));
                setMarks({});
                setTimes({});
              }}
              className={`h-10 w-10 items-center justify-center rounded-full border border-ink-200 bg-white hover:bg-ink-50 ${date >= today ? "opacity-40" : ""}`}
            >
              <Ionicons name="chevron-forward" size={18} color="#1F45C7" />
            </Pressable>
          </View>

          {canMark && qrOn ? <StaffAttendanceQrScanButton token={token} disabled={locked} onMessage={toast.show} onDone={reload} /> : null}
          {data?.staffAttendanceSelf && qrOn ? (
            <StaffAttendanceQrButton
              token={token}
              disabled={locked || Boolean(data.staffAttendanceSelf.today?.marked)}
              alreadyMarked={Boolean(data.staffAttendanceSelf.today?.marked)}
              onRefresh={reloadInBackground}
              onMessage={toast.show}
            />
          ) : null}

          {staffMoreMenu}
          {canManage ? (
            <Button accessibilityLabel="+ Add employee" onPress={() => setAddOpen(true)}>
              + Add employee
            </Button>
          ) : null}
        </View>
        {pendingWaiting.length ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setLeaveOpen(true)}
            className="flex-row items-center gap-2 rounded-lg bg-amber-50 px-3 py-2"
          >
            <Ionicons name="airplane-outline" size={15} color="#b45309" />
            <Text className="flex-1 text-[13px] font-medium text-amber-900">
              {`${pendingWaiting.length} leave ${pendingWaiting.length === 1 ? "request" : "requests"} waiting`}
            </Text>
            <Text className="text-[13px] font-semibold text-amber-800">Review</Text>
            <Ionicons name="chevron-forward" size={13} color="#b45309" />
          </Pressable>
        ) : null}
        <View testID="staff-toolbar-summary" className="flex-row flex-wrap items-center justify-between gap-2">
          {locked ? (
            <Text className="text-sm text-amber-800">{lockedNote.replace(/\.$/, "")}.</Text>
          ) : (
            <View className="flex-row flex-wrap items-center gap-1.5">
              {(
                [
                  ["PRESENT", `${yes} present`, "#047857", "#ECFDF5", true],
                  ["LATE", `${late} late`, "#b45309", "#FFFBEB", late > 0],
                  ["ABSENT", `${Math.max(0, no - blank)} absent`, "#b91c1c", "#FEF2F2", true],
                  ["LEAVE", `${onLeave} on leave`, "#0369a1", "#F0F9FF", onLeave > 0],
                  ["UNMARKED", `${unmarked} not marked`, "#475569", "#F1F5F9", unmarked > 0],
                ] as const
              )
                .filter(([, , , , on]) => on)
                .map(([id, label, fg, bg]) => {
                  const active = staffFilter === id;
                  return (
                    <Pressable
                      key={id}
                      accessibilityRole="button"
                      onPress={() => setStaffFilter(active ? "" : id)}
                      className="h-7 flex-row items-center gap-1 rounded-full px-2.5"
                      style={{ backgroundColor: active ? fg : bg }}
                    >
                      <Text className="text-[12px] font-semibold" style={{ color: active ? "#fff" : fg }}>{label}</Text>
                      {active ? <Ionicons name="close" size={11} color="#fff" /> : null}
                    </Pressable>
                  );
                })}
              {needle ? <Text className="ml-1 text-[12px] text-ink-500">{`${shown.length} shown`}</Text> : null}
            </View>
          )}
          {kindChips}
        </View>
          </>
        )}
      </View>
      <ScrollView className="min-h-0 flex-1" keyboardShouldPersistTaps="handled">
        {!shown.length ? (
          <View className="px-4 py-8">
            <Empty title="No match" body={staffFilter ? "Nobody in this group. Tap the chip again to show everyone." : "Clear search to see the full register."} />
          </View>
        ) : (
          shiftGroups.flatMap((group) => group.members.map((p, index) => {
            // In two shifts: this row is about one of them.
            const twoShifts = shiftsOn(p.shifts, date).length > 1;
            const shiftId = twoShifts ? group.shiftId : "";
            const own = statusOf(p, shiftId).toUpperCase();
            const notBegun = shiftNotStarted(p, date, new Date(), shiftId || undefined);
            // Shift not begun and no mark yet: show nothing instead of a red A.
            const st = own === "ABSENT" && !isMarked(p, shiftId) && notBegun ? "" : own;
            const daySt = twoShifts ? (isMarked(p) || !shiftNotStarted(p, date) ? statusOf(p).toUpperCase() : "") : st;
            const overlay = locked ? undefined : daySt || undefined;
            const onLeave = new Set((p.leaveDays ?? []).map((d) => dayKey(d.date)));
            const joined = String(p.joinedOn || "").slice(0, 10);
            // A past working day nobody marked is absent for staff: show a light "A".
            const halfDays = new Set((p.days ?? []).filter((d) => d.status === "HALF_DAY").map((d) => dayKey(d.date)));
            const dots = lastAttendanceDots(p.days ?? [], date, overlay, 7, calendar).map((d) =>
              !d.letter && halfDays.has(d.date)
                ? { ...d, letter: "½" as const, kind: "half" }
                : d.date && !d.letter && !d.kind && d.date < today && d.date >= staffStarted && !onLeave.has(d.date) && !(joined && d.date < joined)
                ? { ...d, letter: "A" as const, kind: "unmarked" }
                : d
            );
            const mark = (
              <View className="shrink-0 items-end gap-1">
                {st === "LEAVE" ? (
                  <OnLeaveSign />
                ) : (
                  <DayMark
                    name={p.name}
                    status={st}
                    disabled={locked || !canMark}
                    onChange={(status) => {
                      const key = `${p.kind}:${p.id}${shiftId ? `@${shiftId}` : ""}`;
                      marksRef.current = { ...marksRef.current, [key]: status };
                      setMarks((m) => ({ ...m, [key]: status }));
                    }}
                  />
                )}
              </View>
            );
            // "In 08:05 📍 rough ±200 m · Out 14:00", shared by the phone and desktop rows. "Out –" = not checked out.
            const timesLine = (() => {
              const inAt = timesOf(p, shiftId);
              if (st === "LEAVE") return null;
              const shiftMark = shiftId ? shiftMarksOf(p).find((m) => m.shiftId === shiftId) : undefined;
              const day: { outAt?: string; inVia?: string; outVia?: string; inAcc?: number | null; outAcc?: number | null } | undefined = !inAt
                ? undefined
                : shiftMark
                  ? { outAt: shiftMark.outAt, inVia: shiftMark.via }
                  : dayOn(p.days, date);
              const outAt = day?.outAt || "";
              // Marked by location: a pin, and "rough ±N m" when the phone had no GPS lock (accepted, but not GPS-confirmed).
              const pin = (via?: string, acc?: number | null) =>
                via !== "location" ? "" : acc != null && acc > GEO_MAX_ACCURACY_M ? ` 📍 rough ±${acc} m` : " 📍";
              if (inAt) return <Text className={st === "LATE" ? "text-amber-700" : "text-emerald-700"}>{`${st === "LATE" ? "Late" : "In"} ${inAt}${pin(day?.inVia, day?.inAcc)} · Out ${outAt ? `${outAt}${pin(day?.outVia, day?.outAcc)}` : "–"}`}</Text>;
              if (!locked && !isMarked(p, shiftId)) {
                const begins = notBegun ? group.startTime : "";
                return <Text className="text-ink-400">{begins ? `Starts ${prettyTime(begins)}` : "Not marked"}</Text>;
              }
              return null;
            })();
            const who = phone ? (
              <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
                <Pressable
                  onPress={() => setInfoFor(p)}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${p.name} details`}
                  className="h-9 w-9 items-center justify-center rounded-full bg-[#EEF3FF]"
                >
                  <Text className="text-xs font-semibold text-[#1F45C7]">
                    {p.name
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join("")
                      .toUpperCase()}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setDetailMonth(undefined);
                    setDetailFor(p);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${p.name} monthly attendance`}
                  className="min-w-0 flex-1 rounded-lg active:bg-ink-50"
                >
                  {/* The › shows the name opens their profile (attendance, pay, details). */}
                  <View className="flex-row items-center gap-1">
                    <Text className="min-w-0 shrink text-[15px] font-semibold text-ink-900" numberOfLines={1}>
                      {p.name}
                    </Text>
                    <Ionicons name="chevron-forward" size={14} color="#94a3b8" />
                  </View>
                  <Text className="text-xs text-ink-500" numberOfLines={1}>
                    {p.kind === "teacher" ? "Teacher" : p.teaches ? `${p.role} · Teaches` : p.role}
                  </Text>
                  {timesLine ? <Text className="text-xs" numberOfLines={2}>{timesLine}</Text> : null}
                  {leaveAsked.has(p.id) ? (
                    <View className="mt-1 flex-row items-center gap-1 self-start rounded-full bg-amber-50 px-2 py-0.5">
                      <Ionicons name="airplane" size={10} color="#b45309" />
                      <Text className="text-[10px] font-semibold text-amber-800">Leave requested</Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>
            ) : (
              <View className={phone ? "min-w-0 flex-1" : "w-56 shrink-0"}>
                <View className="min-w-0">
                  <View className="flex-row items-center gap-1.5">
                    <Pressable
                      onPress={() => {
                        setDetailMonth(undefined);
                        setDetailFor(p);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${p.name} monthly attendance`}
                      hitSlop={4}
                    >
                      <Text className="min-w-0 shrink text-[14px] font-semibold text-ink-900 hover:text-[#1F45C7] hover:underline" numberOfLines={1}>
                        {p.name}
                      </Text>
                    </Pressable>
                  </View>
                  <Text className="text-xs text-ink-500" numberOfLines={2}>
                    {p.kind === "teacher" ? "Teacher" : p.teaches ? `${p.role} · Teaches` : p.role}
                    {timesLine ? <> · {timesLine}</> : null}
                  </Text>
                </View>
              </View>
            );
            return (
              <View key={`${group.id}|${p.kind}:${p.id}`}>
              {index === 0 && showShiftHeads ? (
                <View className="flex-row items-center justify-between gap-3 border-t border-ink-100 bg-ink-50 px-4 py-2">
                  <Text className="min-w-0 flex-1 text-[13px] font-semibold text-ink-900" numberOfLines={1}>
                    {group.title}
                    <Text className="font-normal text-ink-500">{` · ${group.time}`}</Text>
                  </Text>
                  <Text className="text-[12px] text-ink-600">
                    {`${group.members.filter((m) => {
                      const id = shiftsOn(m.shifts, date).length > 1 ? group.shiftId : "";
                      return isMarked(m, id) && ["PRESENT", "LATE", "HALF_DAY"].includes(statusOf(m, id).toUpperCase());
                    }).length} of ${group.members.length} in`}
                  </Text>
                </View>
              ) : null}
              <View className="border-t border-ink-100 px-4 py-3">
                {phone ? (
                  <View className="flex-row items-center justify-between gap-3">
                    {who}
                    {mark}
                  </View>
                ) : (
                  <View className="flex-row items-center gap-4">
                    {who}
                    <AttendanceDots dots={dots} activeDate={locked ? undefined : date} />
                    <View className="ml-auto">{mark}</View>
                  </View>
                )}
              </View>
              </View>
            );
          }))
        )}
      </ScrollView>
      {canMark ? (
        <View className="border-t border-ink-100 bg-white p-4">
          <Button onPress={saveDay} disabled={locked}>
            Save the day
          </Button>
        </View>
      ) : null}
    </Card>
  );

  return (
    <View className="min-h-0 flex-1">
      {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
      <ReviseSalaryModal
        open={Boolean(reviseFor)}
        token={token}
        person={reviseFor ? { kind: reviseFor.kind, id: reviseFor.id, name: reviseFor.name, salary: reviseFor.salary } : null}
        onClose={() => setReviseFor(null)}
        onSaved={(message) => {
          setInfoFor(null);
          toast.show(message);
          void reload();
        }}
      />
      {/* Hidden while Edit employee is open, so the editor is on top; closing it brings the details back. */}
      {phone && detailFor && !editFor ? (
        <Sheet fixed={0.92} open onClose={() => setDetailFor(null)}>
          <StaffAttendanceDetail
            inSheet
            person={staff.find((row) => row.id === detailFor.id && row.kind === detailFor.kind) || detailFor}
            calendar={calendar}
            rules={payrollRules}
            payroll={data?.staffPayroll}
            payments={data?.staffSalaryPayments}
            initialMonth={detailMonth}
            audits={data?.staffAudits}
            token={token}
            onBack={() => setDetailFor(null)}
            onSaved={reload}
            salaryAccess={salaryAccess}
            canReviseSalary={salaryAccess.approve}
            onEditSalary={
              canManage
                ? () => setEditFor(staff.find((row) => row.id === detailFor.id && row.kind === detailFor.kind) || detailFor)
                : undefined
            }
          />
        </Sheet>
      ) : null}
      {detailFor && !phone ? (
        <StaffAttendanceDetail
          person={staff.find((row) => row.id === detailFor.id && row.kind === detailFor.kind) || detailFor}
          calendar={calendar}
          rules={payrollRules}
          payroll={data?.staffPayroll}
          payments={data?.staffSalaryPayments}
          initialMonth={detailMonth}
          audits={data?.staffAudits}
          token={token}
          onBack={() => setDetailFor(null)}
          onSaved={reload}
          salaryAccess={salaryAccess}
          canReviseSalary={salaryAccess.approve}
          onEditSalary={
            canManage
              ? () => setEditFor(staff.find((row) => row.id === detailFor.id && row.kind === detailFor.kind) || detailFor)
              : undefined
          }
        />
      ) : (
        <>
      {phone ? null : (
      <PageHeader
        title="Employees"
        lede={
          timesheetOpen
            ? "How each person did this month: attendance, late days and late time."
            : staffView === "salary"
            ? "Approve each month's salary, pay it, and keep proof of every payment."
            : staffView === "directory" && !timesheetOpen
              ? "Profiles, roles, documents and who reports to whom."
              : "Mark Present, Late, or Absent, then Save the day. In and Out times are under Monthly → Edit times."
        }
        action={
          // On Today a waiting request shows as a strip above the list instead.
          pendingLeave.length && !(staffView === "today" && !timesheetOpen && pendingWaiting.length && canMark) ? (
            <Button variant="ghost" onPress={() => setLeaveOpen(true)}>
              {`Leave requests (${pendingLeave.length})`}
            </Button>
          ) : undefined
        }
      />
      )}
      {timesheetOpen ? (
        <Card className={phone ? "min-h-0 flex-1 border-transparent shadow-none" : "min-h-0 flex-1"}>
          {tabsBar}
        {!gridOpen ? (
          <StaffMonthlyReport
            staff={staff}
            calendar={calendar}
            rules={payrollRules}
            phone={phone}
            onOpen={(p, month) => {
              setDetailMonth(month);
              setDetailFor(p);
            }}
            onEditTimes={phone ? undefined : () => setGridOpen(true)}
          />
        ) : (
        <View className={phone ? "min-h-0 flex-1 px-3 pt-2" : "min-h-0 flex-1 px-4 pt-3"}>
        <StaffTimesheet
          staff={staff}
          calendar={calendar}
          rules={payrollRules}
          token={token}
          canEdit={canMark}
          overlayDate={savedDate}
          overlayTimes={savedTimes}
          onBack={() => setGridOpen(false)}
          showBack
          onSaved={reload}
          onStamp={(kind, id, inAt) => {
            const key = `${kind}:${id}`;
            setSavedDate(date);
            setSavedTimes((cur) => ({ ...cur, [key]: inAt }));
            setTimes((cur) => ({ ...cur, [key]: inAt }));
          }}
        />
        </View>
        )}
        </Card>
      ) : staffView === "phone" && FEATURES.teacherPhones && data?.school?.schoolDay?.enabled ? (
        <Card className="min-h-0 flex-1">
          {tabsBar}
          <StaffPhoneReport token={token} phone={phone} />
        </Card>
      ) : staffView === "salary" && salaryAccess.view ? (
        <Card className="min-h-0 flex-1">
          {tabsBar}
          <StaffSalaryBoard
            staff={staff}
            runs={data?.staffPayroll}
            payments={data?.staffSalaryPayments}
            token={token}
            canPay={salaryAccess.pay}
            phone={phone}
            onOpenPerson={(p, m) => {
              setDetailMonth(m);
              setDetailFor(p);
            }}
            onSaved={reload}
            onMessage={toast.show}
          />
        </Card>
      ) : !canMark || (staffView === "directory" && canDirectory) ? directory : register}
      {phone ? (
        <RnModal
          visible={leaveOpen && Boolean(pendingLeave.length)}
          transparent
          animationType="slide"
          onRequestClose={() => setLeaveOpen(false)}
        >
          <View className="flex-1 justify-end">
            <Pressable accessibilityRole="button" accessibilityLabel="Close" className="absolute inset-0 bg-black/40" onPress={() => setLeaveOpen(false)} />
            <View className="rounded-t-3xl bg-white" style={{ maxHeight: "88%" }}>
              <SafeAreaView edges={["bottom"]}>
                <View className="items-center pt-2">
                  <View className="h-1 w-10 rounded-full bg-ink-200" />
                </View>
                <View className="flex-row items-center px-5 pb-2 pt-3">
                  <Text className="flex-1 text-lg font-semibold text-ink-900">Leave requests</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} onPress={() => setLeaveOpen(false)} className="h-8 w-8 items-center justify-center rounded-full bg-ink-100">
                    <Ionicons name="close" size={18} color="#3d4f66" />
                  </Pressable>
                </View>
                <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20, gap: 10 }}>
                  <Text className="text-xs font-semibold uppercase tracking-wide text-ink-500">
                    Pending ({pendingWaiting.length})
                  </Text>
                  {!pendingWaiting.length ? <Text className="text-sm text-ink-500">Nothing waiting. All caught up.</Text> : null}
                  {[...pendingWaiting]
                    .sort((a, b) => a.from.localeCompare(b.from))
                    .map((row) => (
                      <View key={row.id} className="rounded-2xl border border-ink-100 bg-white p-3.5">
                        <View className="flex-row items-center gap-2">
                          <Text className="min-w-0 flex-1 text-[15px] font-semibold text-ink-900" numberOfLines={1}>
                            {row.subjectName}
                          </Text>
                          <Text className="rounded-full bg-[#EEF3FF] px-2 py-0.5 text-[11px] font-semibold text-[#1F45C7]">{row.typeName}</Text>
                        </View>
                        <Text className="mt-1 text-sm text-ink-700">
                          {leaveRange(row.from, row.to)}
                          {" · "}
                          {row.halfDay ? (row.halfDay === "FIRST" ? "First half" : "Second half") : `${row.days || 1} ${row.days === 1 || !row.days ? "day" : "days"}`}
                        </Text>
                        {row.reason ? (
                          <View className="mt-2 rounded-lg bg-ink-50 px-3 py-2">
                            <Text className="text-sm text-ink-700">{row.reason}</Text>
                          </View>
                        ) : null}
                        <View className="mt-3 flex-row gap-2">
                          <Pressable
                            accessibilityRole="button"
                            disabled={Boolean(leaveBusy)}
                            onPress={() => void decide(row.id, false)}
                            className="h-11 flex-1 items-center justify-center rounded-xl border border-ink-200"
                          >
                            <Text className="text-sm font-semibold text-red-700">{leaveBusy === `${row.id}:no` ? "Rejecting…" : "Reject"}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={Boolean(leaveBusy)}
                            onPress={() => void decide(row.id, true)}
                            className="h-11 flex-[1.4] items-center justify-center rounded-xl bg-[#1F45C7]"
                          >
                            <Text className="text-sm font-semibold text-white">{leaveBusy === `${row.id}:yes` ? "Approving…" : "Approve"}</Text>
                          </Pressable>
                        </View>
                      </View>
                    ))}
                  {pendingLeave.length > pendingWaiting.length ? (
                    <>
                      <Pressable accessibilityRole="button" onPress={() => setDecidedOpen((v) => !v)} className="mt-2 flex-row items-center gap-1">
                        <Text className="text-xs font-semibold uppercase tracking-wide text-ink-500">
                          Decided ({pendingLeave.length - pendingWaiting.length})
                        </Text>
                        <Ionicons name={decidedOpen ? "chevron-up" : "chevron-down"} size={14} color="#64748b" />
                      </Pressable>
                      {decidedOpen
                        ? pendingLeave
                            .filter((row) => row.status !== "WAITING")
                            .sort((a, b) => a.from.localeCompare(b.from))
                            .map((row) => (
                              <View key={row.id} className="flex-row items-center gap-3 rounded-xl border border-ink-100 px-3 py-2.5">
                                <View className="min-w-0 flex-1">
                                  <Text className="text-sm font-medium text-ink-900" numberOfLines={1}>
                                    {row.subjectName} · {row.typeName}
                                  </Text>
                                  <Text className="text-xs text-ink-500">
                                    {leaveRange(row.from, row.to)}
                                    {row.halfDay ? ` · ${row.halfDay === "FIRST" ? "First half" : "Second half"}` : ""}
                                  </Text>
                                </View>
                                <Text className="text-xs font-semibold text-green-700">Approved</Text>
                                <Pressable accessibilityRole="button" hitSlop={8} disabled={Boolean(leaveBusy)} onPress={() => void decide(row.id, false)}>
                                  <Text className="text-xs font-semibold text-red-700">Revoke</Text>
                                </Pressable>
                              </View>
                            ))
                        : null}
                    </>
                  ) : null}
                </ScrollView>
              </SafeAreaView>
            </View>
          </View>
        </RnModal>
      ) : null}
      <Modal open={!phone && leaveOpen && Boolean(pendingLeave.length)} title="Leave requests" onClose={() => setLeaveOpen(false)}>
        <View>
          {pendingLeave.map((row, index) => (
            <View
              key={row.id}
              className={`flex-row items-center justify-between gap-3 py-3 ${index ? "border-t border-ink-100" : ""}`}
            >
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-medium text-ink-900">
                  {row.subjectName} · {row.typeName}
                </Text>
                <Text className="text-xs text-ink-700">
                  {row.from === row.to ? row.from : `${row.from}–${row.to}`}
                  {row.halfDay ? ` · ${row.halfDay === "FIRST" ? "First half" : "Second half"}` : ""}
                  {row.reason ? ` · ${row.reason}` : ""}
                </Text>
              </View>
              {row.status === "WAITING" ? (
                <Button
                  onPress={async () => {
                    try {
                      await act(token, "decideLeave", { requestId: row.id, yes: true });
                      toast.show("Leave approved.");
                      await reload();
                    } catch (e) {
                      toast.show(e instanceof Error ? e.message : "Could not save.");
                    }
                  }}
                >
                  Approve
                </Button>
              ) : (
                <Badge tone="leaf">Approved</Badge>
              )}
              <Button
                variant="ghost"
                onPress={async () => {
                  try {
                    await act(token, "decideLeave", { requestId: row.id, yes: false });
                    toast.show("Leave rejected.");
                    await reload();
                  } catch (e) {
                    toast.show(e instanceof Error ? e.message : "Could not save.");
                  }
                }}
              >
                Reject
              </Button>
            </View>
          ))}
        </View>
      </Modal>
      <Modal open={Boolean(infoFor)} title={infoFor?.kind === "teacher" ? "Teacher details" : "Employee details"} onClose={() => setInfoFor(null)}>
        {infoFor ? (
          <View>
            <View className="mb-3 flex-row items-center gap-3">
              <View className="h-10 w-10 items-center justify-center rounded-full bg-blue-100">
                <Text className="font-semibold text-clay-700">{infoFor.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-base font-semibold text-ink-900">
                  {infoFor.name}
                </Text>
                <Text className="text-xs text-ink-700">{infoFor.kind === "teacher" ? "Teacher" : infoFor.role || "Employee"}</Text>
              </View>
              {canManage ? (
                <Pressable
                  onPress={() => {
                    setEditFor(infoFor);
                    setInfoFor(null);
                  }}
                  hitSlop={8}
                  className="flex-row items-center gap-1.5 rounded-md border border-ink-200 px-3 py-2"
                >
                  <Ionicons name="pencil-outline" size={16} color="#1d4ed8" />
                  <Text className="text-sm font-medium text-clay-600">Edit</Text>
                </Pressable>
              ) : null}
            </View>
            <FactRow label="Type" value={infoFor.kind === "teacher" ? "Teacher" : "Employee"} />
            {infoFor.employeeId ? <FactRow label="Employee ID" value={infoFor.employeeId} /> : null}
            {infoFor.classLabels?.length ? <FactRow label={infoFor.classLabels.length > 1 ? "Classes" : "Class"} value={infoFor.classLabels.join(", ")} /> : null}
            <FactRow label="Phone" value={infoFor.phone || "—"} />
            <FactRow label="Email" value={infoFor.email || "—"} />
            {infoFor.qualification ? <FactRow label="Qualification" value={infoFor.qualification} /> : null}
            <FactRow label="Joined" value={infoFor.joinedOn ? joinedHint(infoFor.joinedOn).replace(/^Joined /, "") : "—"} />
            <FactRow label="Reports to" value={infoFor.managerName || "—"} />
            {salaryAccess.view ? <FactRow label="Monthly salary" value={inr(infoFor.salary ?? 30000)} /> : null}
            {salaryAccess.approve ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setReviseFor(infoFor)}
                className="mt-1 h-9 flex-row items-center justify-center gap-1.5 self-start rounded-lg border border-ink-200 bg-white px-3"
              >
                <Ionicons name="trending-up" size={15} color="#1F45C7" />
                <Text className="text-[13px] font-semibold text-[#1F45C7]">Revise salary</Text>
              </Pressable>
            ) : null}
            {salaryAccess.view && (infoFor.salaryHistory?.length ?? 0) > 0 ? (
              <View className="gap-1.5 py-2.5">
                <Text className="text-xs text-ink-700">Salary history</Text>
                {[...(infoFor.salaryHistory ?? [])].reverse().map((r, i) => (
                  <View key={`${r.effectiveFrom}-${i}`} className="flex-row items-center justify-between gap-3">
                    <Text className={`text-sm tabular-nums ${i === 0 ? "font-semibold text-ink-900" : "text-ink-500"}`}>{inr(r.amount)}</Text>
                    <Text className="min-w-0 flex-1 text-right text-xs text-ink-500" numberOfLines={1}>
                      {`from ${monthLabelOf(r.effectiveFrom)}${r.reason ? ` · ${r.reason}` : ""}`}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </Modal>
        </>
      )}
      {phone ? (
        <RnModal visible={addOpen} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setAddOpen(false)}>
          <SafeAreaView className="flex-1 bg-white" edges={["top", "bottom"]}>
            <View className="flex-row items-center px-2 py-2">
              <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={() => setAddOpen(false)} className="flex-row items-center px-1 py-1">
                <Ionicons name="chevron-back" size={22} color="#1F45C7" />
                <Text className="text-[15px] font-medium text-[#1F45C7]">Staff</Text>
              </Pressable>
            </View>
            <Text className="px-4 pb-2 text-[22px] font-bold text-ink-900">Add employee</Text>
            <StaffAdmitForm
              wizard
              staffForm={data?.school?.staffOnboardingForm ?? []}
              roles={data?.staffRoles ?? []}
              managers={data?.managers ?? []}
              classes={data?.classes ?? []}
              classTeachers={classTeachersByClass(data?.staff ?? [])}
              user={user}
              salaryEditable={salaryAccess.approve}
              submitLabel="Add employee"
              onSubmit={async (values, files) => {
                try {
                  await addStaff(values, files);
                } catch (e) {
                  toast.show(e instanceof Error ? e.message : "Could not save.");
                  throw e;
                }
              }}
            />
          </SafeAreaView>
        </RnModal>
      ) : null}
      <Modal open={!phone && addOpen} title="Add employee" onClose={() => setAddOpen(false)} wide>
        <StaffAdmitForm
          staffForm={data?.school?.staffOnboardingForm ?? []}
          roles={data?.staffRoles ?? []}
          managers={data?.managers ?? []}
          classes={data?.classes ?? []}
          classTeachers={classTeachersByClass(data?.staff ?? [])}
          user={user}
          salaryEditable={salaryAccess.approve}
          submitLabel="Add employee"
          onSubmit={async (values, files) => {
            try {
              await addStaff(values, files);
            } catch (e) {
              toast.show(e instanceof Error ? e.message : "Could not save.");
              throw e;
            }
          }}
        />
      </Modal>
      <Modal open={bulkOpen} title="Import teachers" onClose={() => setBulkOpen(false)} wide>
        <OnboardingBoard compact focusKinds={["teachers"]} />
      </Modal>
      {phone ? (
        <RnModal visible={Boolean(editFor)} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setEditFor(null)}>
          <SafeAreaView className="flex-1 bg-white" edges={["top", "bottom"]}>
            <View className="flex-row items-center px-2 py-2">
              <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={() => setEditFor(null)} className="flex-row items-center px-1 py-1">
                <Ionicons name="chevron-back" size={22} color="#1F45C7" />
                <Text className="text-[15px] font-medium text-[#1F45C7]">Staff</Text>
              </Pressable>
            </View>
            <Text className="px-4 pb-2 text-[22px] font-bold text-ink-900" numberOfLines={1}>{editFor ? `Edit ${editFor.name}` : "Edit employee"}</Text>
            {editFor ? (
              <StaffAdmitForm
                wizard
                editing
                alsoTeaches={editFor?.kind === "staff" && Boolean(editFor?.teaches)}
                salaryEditable={false}
                staffForm={data?.school?.staffOnboardingForm ?? []}
                roles={editRoleOptions}
                managers={data?.managers ?? []}
                classes={data?.classes ?? []}
                classTeachers={classTeachersByClass(data?.staff ?? [], editFor?.id)}
                user={user}
                initialValues={editInitial}
                submitLabel="Save employee"
                busyLabel="Saving…"
                onSubmit={async (values, files) => {
                  try {
                    await editStaff(values, files);
                  } catch (e) {
                    toast.show(e instanceof Error ? e.message : "Could not save.");
                    throw e;
                  }
                }}
              />
            ) : null}
          </SafeAreaView>
        </RnModal>
      ) : null}
      <Modal open={!phone && Boolean(editFor)} title="Edit employee" onClose={() => setEditFor(null)} wide>
        {editFor ? (
          <StaffAdmitForm
            editing
            alsoTeaches={editFor?.kind === "staff" && Boolean(editFor?.teaches)}
            salaryEditable={false}
            staffForm={data?.school?.staffOnboardingForm ?? []}
            roles={editRoleOptions}
            managers={data?.managers ?? []}
            classes={data?.classes ?? []}
            classTeachers={classTeachersByClass(data?.staff ?? [], editFor?.id)}
            user={user}
            initialValues={editInitial}
            submitLabel="Save employee"
            busyLabel="Saving…"
            onSubmit={async (values, files) => {
              try {
                await editStaff(values, files);
              } catch (e) {
                toast.show(e instanceof Error ? e.message : "Could not save.");
                throw e;
              }
            }}
          />
        ) : null}
      </Modal>
    </View>
  );
}

export { SchoolBoard } from "./school-board";

type FeeLineDraft = { id: string; label: string; amount: string; scope: "ALL" | "ADD_ON" };

function newFeeLine(label = "", amount = "", scope: "ALL" | "ADD_ON" = "ALL"): FeeLineDraft {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, label, amount, scope };
}

function currentFeePeriod() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function periodLabel(period?: string) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return "Not generated";
  const [year, month] = period.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" });
}

function LegacyFeesBoard() {
  const { data, reload } = useRecord();
  const { token, user } = useSession();
  const router = useRouter();
  const toast = useToast();
  const { width, height } = useWindowDimensions();
  const didInitialRefresh = useRef(false);
  const [classId, setClassId] = useState("all");
  const [filter, setFilter] = useState<"all" | "overdue">("all");
  const [dueQuery, setDueQuery] = useState("");
  const [dueSort, setDueSort] = useState<"priority" | "amount" | "name">("priority");
  const [tab, setTab] = useState<"report" | "due" | "templates">("due");
  const [feeEditorOpen, setFeeEditorOpen] = useState(false);
  const [selectedDueStudentId, setSelectedDueStudentId] = useState("");
  const [payDueStudentId, setPayDueStudentId] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [tplName, setTplName] = useState("Monthly fee");
  const [tplDue, setTplDue] = useState("10");
  const [tplLate, setTplLate] = useState("NONE");
  const [tplAmount, setTplAmount] = useState("0");
  const [tplGraceDays, setTplGraceDays] = useState("0");
  const [tplIntervalCount, setTplIntervalCount] = useState("15");
  const [tplIntervalUnit, setTplIntervalUnit] = useState<"DAY" | "MONTH">("DAY");
  const [tplLines, setTplLines] = useState<FeeLineDraft[]>([
    newFeeLine("Tuition", "8000"),
    newFeeLine("Laboratory fee", "0"),
  ]);
  const people = data?.people ?? [];
  const dueStudents = people.filter((s) => (s.dueAmount || 0) > 0);
  const overdueStudents = dueStudents.filter((s) => (s.overdueCount || 0) > 0);
  const dueSearch = dueQuery.trim().toLowerCase();
  const students = (classId === "all" ? dueStudents : dueStudents.filter((s) => s.classId === classId))
    .filter((s) => (filter === "overdue" ? (s.overdueCount || 0) > 0 : true))
    .filter((s) => {
      if (!dueSearch) return true;
      return [s.name, s.classLabel, s.rollNumber, s.admissionNo, s.parent, s.parentPhone].some((value) => String(value || "").toLowerCase().includes(dueSearch));
    })
    .sort((a, b) => {
      if (dueSort === "name") return a.name.localeCompare(b.name);
      if (dueSort === "amount") return (b.dueAmount || 0) - (a.dueAmount || 0) || a.name.localeCompare(b.name);
      return (b.overdueCount || 0) - (a.overdueCount || 0) || (b.dueAmount || 0) - (a.dueAmount || 0) || a.name.localeCompare(b.name);
    });
  const reportPeople = classId === "all" ? people : people.filter((s) => s.classId === classId);
  const reportDueStudents = reportPeople.filter((s) => (s.dueAmount || 0) > 0);
  const reportOverdueStudents = reportDueStudents.filter((s) => (s.overdueCount || 0) > 0);
  const reportClasses = classId === "all" ? (data?.classes ?? []) : (data?.classes ?? []).filter((c) => c.id === classId);
  const allInvoices = reportPeople.flatMap((s) =>
    (s.invoices ?? []).map((inv) => ({
      ...inv,
      studentId: s.id,
      studentName: s.name,
      classId: s.classId || "",
      classLabel: s.classLabel,
      dueNowAmount: inv.dueNow ?? moneyNumber(inv.remaining),
      amountValue: moneyNumber(inv.amount),
      paidValue: moneyNumber(inv.paid),
    }))
  );
  const openInvoices = allInvoices.filter((inv) => inv.status !== "paid" && inv.dueNowAmount > 0);
  const overdueInvoices = openInvoices.filter((inv) => inv.status === "overdue");
  const feeHealth = {
    billed: reportPeople.reduce((sum, s) => sum + moneyNumber(s.billed), 0),
    paid: reportPeople.reduce((sum, s) => sum + moneyNumber(s.paid), 0),
    outstanding: reportDueStudents.reduce((sum, s) => sum + (s.dueAmount || 0), 0),
    overdue: overdueInvoices.reduce((sum, inv) => sum + inv.dueNowAmount, 0),
    collectionRate: 0,
  };
  feeHealth.collectionRate = ratio(feeHealth.paid, feeHealth.billed);
  const currentDue = Math.max(0, feeHealth.outstanding - feeHealth.overdue);
  const maxCollectionBar = Math.max(feeHealth.billed, feeHealth.paid, feeHealth.outstanding, 1);
  const classHealth = reportClasses
    .map((c) => {
      const rows = reportPeople.filter((s) => s.classId === c.id);
      const classInvoices = openInvoices.filter((inv) => inv.classId === c.id);
      const billed = rows.reduce((sum, s) => sum + moneyNumber(s.billed), 0);
      const paid = rows.reduce((sum, s) => sum + moneyNumber(s.paid), 0);
      const outstanding = rows.reduce((sum, s) => sum + (s.dueAmount || 0), 0);
      const overdue = classInvoices.filter((inv) => inv.status === "overdue").reduce((sum, inv) => sum + inv.dueNowAmount, 0);
      return {
        id: c.id,
        label: c.label,
        students: rows.length,
        billed,
        paid,
        outstanding,
        overdue,
        collectionRate: ratio(paid, billed),
      };
    })
    .filter((row) => row.students > 0)
    .sort((a, b) => b.outstanding - a.outstanding || a.label.localeCompare(b.label));
  const maxClassOutstanding = Math.max(...classHealth.map((row) => row.outstanding), 1);
  const pendingBuckets = [
    { label: "1 month", count: 0 },
    { label: "2 months", count: 0 },
    { label: "3+ months", count: 0 },
  ];
  for (const s of reportDueStudents) {
    const openMonths = new Set((s.invoices ?? []).filter((inv) => inv.status !== "paid" && (inv.dueNow ?? moneyNumber(inv.remaining)) > 0).map((inv) => inv.period || inv.title));
    const count = openMonths.size;
    if (count >= 3) pendingBuckets[2].count += 1;
    else if (count === 2) pendingBuckets[1].count += 1;
    else if (count === 1) pendingBuckets[0].count += 1;
  }
  const maxPendingBucket = Math.max(...pendingBuckets.map((row) => row.count), 1);
  const topFollowUps = reportDueStudents
    .slice()
    .sort((a, b) => (b.overdueCount || 0) - (a.overdueCount || 0) || (b.dueAmount || 0) - (a.dueAmount || 0))
    .slice(0, 5);
  const compactFees = width < 760;
  const selectedDueStudent = selectedDueStudentId ? students.find((s) => s.id === selectedDueStudentId) || null : null;
  const payDueStudent = payDueStudentId ? people.find((s) => s.id === payDueStudentId) || null : null;

  function monthsOf(s: (typeof people)[number]) {
    return (s.invoices ?? []).filter((inv) => inv.status !== "paid").length;
  }

  function oldestOf(s: (typeof people)[number]) {
    const open = (s.invoices ?? []).filter((inv) => inv.status !== "paid");
    return open[open.length - 1]?.title || open[0]?.title || "";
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

  function timelineDate(value?: string) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(+date)) return value;
    return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }

  function studentFeeTimeline(s: (typeof people)[number]) {
    return [...(s.invoices ?? [])].sort((a, b) => {
      const aKey = a.period || a.due || a.title;
      const bKey = b.period || b.due || b.title;
      return bKey.localeCompare(aKey);
    });
  }

  async function openDueFeeDocument(inv: { id: string; invoiceUrl?: string; receiptUrl?: string }, paid: boolean) {
    const directUrl = paid ? inv.receiptUrl : inv.invoiceUrl;
    if (directUrl) {
      if (Platform.OS === "web") {
        window.open(directUrl, "_blank", "noopener,noreferrer");
        return;
      }
      openInAppDoc(directUrl, paid ? "Receipt" : "Invoice");
      return;
    }
    const pendingWindow = Platform.OS === "web" ? window.open("", "_blank") : null;
    if (pendingWindow) pendingWindow.opener = null;
    const openUrl = async (url: string) => {
      if (pendingWindow) {
        pendingWindow.location.replace(url);
        return;
      }
      openInAppDoc(url, paid ? "Receipt" : "Invoice");
    };
    try {
      const result = await act<{ ok: true; token: string }>(token, "ensurePayToken", { invoiceId: inv.id });
      const shareToken = encodeURIComponent(result.token);
      const url = paid ? `${webOrigin()}/pay/${shareToken}?paid=1` : `${webOrigin()}/i/${shareToken}`;
      await reload();
      await openUrl(url);
    } catch (e) {
      pendingWindow?.close();
      toast.show(e instanceof Error ? e.message : "Could not open fee document.");
    }
  }

  function FeePanelAction({
    icon,
    label,
    primary,
    onPress,
  }: {
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    primary?: boolean;
    onPress: () => void;
  }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        className={`h-9 flex-row items-center gap-1.5 rounded-md border px-2.5 ${
          primary ? "border-blue-600 bg-blue-600" : "border-ink-200 bg-white"
        }`}
      >
        <Ionicons name={icon} size={15} color={primary ? "#ffffff" : "#183153"} />
        <Text className={`text-xs font-semibold ${primary ? "text-white" : "text-ink-800"}`}>{label}</Text>
      </Pressable>
    );
  }

  const dueStudentPanel = selectedDueStudent ? (
    <View className="min-h-0 flex-1 bg-[#F5F8FC] p-4">
      <View className="overflow-hidden rounded-md border border-ink-100 bg-white">
        <View className="border-b border-ink-100 bg-white px-4 py-3">
          <View className="flex-row flex-wrap items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Collection profile</Text>
              <Text className="mt-1 text-xl font-semibold text-ink-900">{selectedDueStudent.name}</Text>
              <Text className="mt-0.5 text-xs font-medium text-ink-700">
                {studentMetaLine(selectedDueStudent) || "No class"}
              </Text>
            </View>
            <View className="items-end gap-2">
              <View className="rounded-md border border-blue-100 bg-blue-50 px-3 py-2">
                <Text className="text-[10px] font-semibold uppercase tracking-wide text-blue-800">Open balance</Text>
                <Text className="mt-0.5 text-lg font-semibold text-blue-950">{selectedDueStudent.dueNow}</Text>
              </View>
              <View className="flex-row flex-wrap justify-end gap-2">
                {can(user, "fees.collect") ? (
                  <FeePanelAction
                    icon="cash-outline"
                    label="Collect"
                    primary
                    onPress={() => {
                      setPayDueStudentId(selectedDueStudent.id);
                      setSelectedDueStudentId("");
                    }}
                  />
                ) : null}
                <FeePanelAction
                  icon="person-outline"
                  label="Student"
                  onPress={() => router.push({ pathname: "/people", params: { student: selectedDueStudent.id } } as never)}
                />
              </View>
            </View>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2 p-3">
          {[
            ["Outstanding", selectedDueStudent.dueNow, "text-amber-900"],
            ["Paid", selectedDueStudent.paid || "₹0", "text-green-800"],
            ["Invoices", String(selectedDueStudent.invoices?.length || 0), "text-ink-900"],
            ["Overdue", String(selectedDueStudent.overdueCount || 0), "text-red-700"],
          ].map(([label, value, tone]) => (
            <View key={label} className="min-w-[46%] flex-1 rounded-md border border-ink-100 bg-ink-50/70 px-3 py-2">
              <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{label}</Text>
              <Text className={`mt-1 text-base font-semibold ${tone}`}>{value}</Text>
            </View>
          ))}
        </View>
      </View>
      <ScrollView nestedScrollEnabled style={{ maxHeight: compactFees ? 420 : height - 330 }} contentContainerClassName="mt-4 gap-3 pb-1">
        {studentFeeTimeline(selectedDueStudent).map((inv) => {
          const paidInvoice = inv.status === "paid";
          const payments = inv.payments ?? [];
          return (
            <View key={inv.id} className={`rounded-md border bg-white p-3 ${paidInvoice ? "border-green-100" : inv.status === "overdue" ? "border-amber-200" : "border-ink-100"}`}>
              <View className="flex-row items-start justify-between gap-3">
                <View className="min-w-0 flex-1">
                  <View className="flex-row flex-wrap items-center gap-2">
                    <View className={`h-8 w-8 items-center justify-center rounded-md ${paidInvoice ? "bg-green-50" : inv.status === "overdue" ? "bg-amber-50" : "bg-blue-50"}`}>
                      <Ionicons name={paidInvoice ? "checkmark-circle-outline" : inv.status === "overdue" ? "time-outline" : "document-text-outline"} size={17} color={paidInvoice ? "#15803d" : inv.status === "overdue" ? "#b45309" : "#1d4ed8"} />
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-semibold text-ink-900">{inv.title}</Text>
                      <Text className="mt-0.5 text-xs text-ink-600">Due {inv.due}</Text>
                    </View>
                  </View>
                  {inv.lateLabel && !paidInvoice ? <Text className="mt-2 text-xs font-medium text-amber-800">{inv.lateLabel}</Text> : null}
                </View>
                <View className="items-end gap-1">
                  <Badge tone={paidInvoice ? "leaf" : inv.status === "overdue" ? "warn" : "clay"}>{paidInvoice ? "paid" : inv.status}</Badge>
                  <Text className="text-xs font-semibold text-ink-900">{inv.remaining || inv.amount}</Text>
                </View>
              </View>
              <View className="mt-3 flex-row flex-wrap justify-between gap-2 rounded-md border border-ink-100 bg-ink-50 px-3 py-2">
                <Text className="text-[11px] font-medium text-ink-700">Bill {inv.amount}</Text>
                <Text className="text-[11px] font-medium text-green-800">Paid {inv.paid}</Text>
                <Text className="text-[11px] font-semibold text-amber-900">Balance {inv.remaining || "₹0"}</Text>
              </View>
              <View className="mt-3 flex-row flex-wrap gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open invoice for ${inv.title}`}
                  onPress={() => void openDueFeeDocument(inv, false)}
                  className="flex-row items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5"
                >
                  <Ionicons name="document-text-outline" size={14} color="#1d4ed8" />
                  <Text className="text-xs font-semibold text-blue-700">Invoice</Text>
                </Pressable>
                {paidInvoice ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open receipt for ${inv.title}`}
                    onPress={() => void openDueFeeDocument(inv, true)}
                    className="flex-row items-center gap-1 rounded-md border border-green-200 bg-green-50 px-2.5 py-1.5"
                  >
                    <Ionicons name="receipt-outline" size={14} color="#15803d" />
                    <Text className="text-xs font-semibold text-green-700">Receipt</Text>
                  </Pressable>
                ) : null}
              </View>
              {payments.length ? (
                <View className="mt-3 gap-2 border-t border-ink-100 pt-2">
                  {payments.map((payment, index) => (
                    <View key={`${inv.id}-${index}`} className="flex-row items-start justify-between gap-3">
                      <View className="min-w-0 flex-1">
                        <Text className="text-xs font-medium text-green-800">
                          {paymentMethodLabel(payment.method)} · {timelineDate(payment.paidAt)}
                        </Text>
                        {payment.reference ? <Text className="mt-0.5 text-[11px] text-ink-600">Ref {payment.reference}</Text> : null}
                        {payment.notes ? <Text className="mt-0.5 text-[11px] text-ink-600">{payment.notes}</Text> : null}
                      </View>
                      <Text className="text-xs font-semibold text-green-800">{payment.amount}</Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text className="mt-3 border-t border-ink-100 pt-2 text-xs text-ink-600">No payment recorded yet.</Text>
              )}
            </View>
          );
        })}
      </ScrollView>
    </View>
  ) : null;

  const templates = data?.feeTemplates ?? [];
  const currentSession = data?.school?.sessions?.find((s) => s.current) ?? data?.school?.sessions?.[0];
  const classTemplates = useMemo(
    () => templates
      .filter((t) => t.classId === classId && (!currentSession || t.sessionId === currentSession.id || !t.sessionId))
      .sort((a, b) => (b.startsPeriod || "").localeCompare(a.startsPeriod || "") || (b.endsPeriod || "").localeCompare(a.endsPeriod || "")),
    [templates, classId, currentSession?.id]
  );
  const classTemplate = selectedTemplateId === "new"
    ? null
    : classTemplates.find((t) => t.id === selectedTemplateId) || classTemplates[0] || null;
  const selectedClass = data?.classes?.find((c) => c.id === classId);
  const selectedClassStudents = classId === "all" ? [] : people.filter((s) => s.classId === classId);
  const generationStudents = classId === "all" ? people : selectedClassStudents;
  const generatedPeriods = generationStudents.flatMap((s) =>
    (s.invoices ?? []).map((invoice) => invoice.period || "").filter((period) => /^\d{4}-\d{2}$/.test(period))
  );
  const generatedThrough = generatedPeriods.length ? [...generatedPeriods].sort().at(-1) || "" : "";
  const tplTotal = tplLines
    .filter((line) => line.scope !== "ADD_ON")
    .reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
  const defaultStartPeriod = currentSession?.startsOn?.slice(0, 7) || currentFeePeriod();
  const defaultEndPeriod = currentSession?.endsOn?.slice(0, 7) || defaultStartPeriod;
  const sessionRangeLabel = `${periodLabel(defaultStartPeriod)} to ${periodLabel(defaultEndPeriod)}`;
  const feeSessionLabel = currentSession?.label || "Current session";

  useEffect(() => {
    if (didInitialRefresh.current) return;
    didInitialRefresh.current = true;
    void reload();
  }, [reload]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const refreshOnFocus = () => {
      void reload();
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [reload]);

  useEffect(() => {
    if (classId === "all") return;
    setSelectedTemplateId((current) => (current && (current === "new" || classTemplates.some((t) => t.id === current)) ? current : classTemplates[0]?.id || "new"));
  }, [classId, classTemplates]);

  useEffect(() => {
    setSelectedDueStudentId((current) => (current && students.some((s) => s.id === current) ? current : ""));
  }, [classId, filter, students.length, students[0]?.id]);

  useEffect(() => {
    if (classId === "all") return;
    setTplName(classTemplate?.name || "Monthly fee");
    setTplDue(String(classTemplate?.dueDay || 10));
    setTplLate(classTemplate?.lateKind === "DAILY" ? "RECURRING" : classTemplate?.lateKind || "NONE");
    setTplAmount(String(classTemplate?.lateAmount || 0));
    setTplGraceDays(String(classTemplate?.lateGraceDays || 0));
    setTplIntervalCount(String(classTemplate?.lateKind === "DAILY" ? 1 : classTemplate?.lateIntervalCount || 15));
    setTplIntervalUnit(classTemplate?.lateIntervalUnit === "MONTH" ? "MONTH" : "DAY");
    setTplLines(
      classTemplate?.lines?.length
        ? classTemplate.lines.map((line) => newFeeLine(line.label, String(line.amount), line.scope === "ADD_ON" ? "ADD_ON" : "ALL"))
        : [newFeeLine("Tuition", "8000"), newFeeLine("Laboratory fee", "0"), newFeeLine("Books", "0")]
    );
  }, [classId, selectedTemplateId, classTemplate?.id, classTemplate?.name, classTemplate?.dueDay, classTemplate?.lateKind, classTemplate?.lateAmount, classTemplate?.lateGraceDays, classTemplate?.lateIntervalCount, classTemplate?.lateIntervalUnit, classTemplate?.lines, defaultStartPeriod, defaultEndPeriod]);

  function feeTemplateTotal(template: (typeof templates)[number]) {
    return template.lines
      .filter((line) => line.scope !== "ADD_ON")
      .reduce((sum, line) => sum + Math.max(0, Math.round(Number(line.amount) || 0)), 0);
  }

  function patchTplLine(id: string, patch: Partial<FeeLineDraft>) {
    setTplLines((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  }

  function removeTplLine(id: string) {
    setTplLines((rows) => rows.length > 1 ? rows.filter((row) => row.id !== id) : rows);
  }

  async function remindOverdue() {
    const ids = overdueStudents.flatMap((s) => (s.invoiceIds ?? []).slice(0, 2));
    try {
      const result = await act<{ ok: true; sent: number }>(token, "sendFeeReminders", { invoiceIds: ids });
      toast.show(`Reminded ${result.sent}.`);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not remind.");
    }
  }

  async function issueFeeTemplate(templateId?: string) {
    if (!templateId || classId === "all") {
      toast.show("Select a saved fee range first.");
      return;
    }
    try {
      const result = await act<{ ok: true; issued: number; through: string }>(token, "issueClassFees", { classId, templateId });
      toast.show(result.issued ? `${result.issued} invoice${result.issued === 1 ? "" : "s"} generated through ${periodLabel(result.through)}.` : "No eligible fee months to generate, or invoices already exist.");
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not issue.");
    }
  }

  async function saveFeeTemplate() {
    try {
      const lines = tplLines
        .map((line) => ({
          label: line.label.trim(),
          kind: "FLAT",
          amount: Math.max(0, Math.round(Number(line.amount) || 0)),
          scope: line.scope,
        }))
        .filter((line) => line.label || line.amount > 0);
      lines.forEach((line) => {
        if (!line.label) line.label = "Line";
      });
      if (!lines.length) {
        toast.show("Add at least one fee line.");
        return;
      }
      const saved = await act<{ ok: true; id: string }>(token, "saveFeeTemplate", {
        templateId: classTemplate?.id,
        classId,
        sessionId: currentSession?.id,
        name: tplName,
        startsPeriod: defaultStartPeriod,
        endsPeriod: defaultEndPeriod,
        dueDay: Number(tplDue),
        lateKind: tplLate,
        lateGraceDays: Number(tplGraceDays),
        lateAmount: Number(tplAmount),
        lateIntervalCount: Number(tplIntervalCount),
        lateIntervalUnit: tplIntervalUnit,
        lines,
      });
      setSelectedTemplateId(saved.id);
      setFeeEditorOpen(false);
      toast.show("Template saved.");
      await reload();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not save.");
    }
  }

  function startNewFeeRange() {
    setSelectedTemplateId("new");
    setTplName("Monthly fee");
    setTplDue("10");
    setTplLate("NONE");
    setTplAmount("0");
    setTplGraceDays("0");
    setTplIntervalCount("15");
    setTplIntervalUnit("DAY");
    setTplLines([newFeeLine("Tuition", "8000"), newFeeLine("Laboratory fee", "0"), newFeeLine("Books", "0")]);
    setFeeEditorOpen(true);
  }

  return (
    <View>
      {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
      <View className="mb-3 gap-1.5 rounded-md border border-ink-100 bg-white p-1.5">
        <View className="flex-row flex-wrap items-stretch gap-1.5">
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setTab("due");
              setClassId("all");
              setFilter("all");
            }}
            className={`min-w-[110px] flex-1 flex-row items-center gap-2 rounded-md px-3 py-1.5 ${tab === "due" && classId === "all" && filter === "all" ? "bg-clay-500" : "bg-ink-50"}`}
          >
            <Text className={`text-[11px] font-semibold uppercase tracking-wide ${tab === "due" && classId === "all" && filter === "all" ? "text-white" : "text-ink-700"}`}>Due</Text>
            <Text className={`text-base font-semibold ${tab === "due" && classId === "all" && filter === "all" ? "text-white" : "text-ink-900"}`}>{dueStudents.length}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setTab("due");
              setClassId("all");
              setFilter("overdue");
            }}
            className={`min-w-[125px] flex-1 flex-row items-center gap-2 rounded-md px-3 py-1.5 ${tab === "due" && classId === "all" && filter === "overdue" ? "bg-clay-500" : "bg-ink-50"}`}
          >
            <Text className={`text-[11px] font-semibold uppercase tracking-wide ${tab === "due" && classId === "all" && filter === "overdue" ? "text-white" : "text-ink-700"}`}>Overdue</Text>
            <Text className={`text-base font-semibold ${tab === "due" && classId === "all" && filter === "overdue" ? "text-white" : "text-ink-900"}`}>{overdueStudents.length}</Text>
          </Pressable>
          <View className="min-w-[210px] flex-1 flex-row items-center gap-2 rounded-md bg-ink-50 px-3 py-1.5">
            <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-700">Generated through</Text>
            <Text className="text-base font-semibold text-ink-900">{periodLabel(generatedThrough)}</Text>
          </View>
          <View className="flex-row rounded-md border border-ink-200 bg-white p-0.5">
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setTab("report");
                setFilter("all");
              }}
              className={`min-w-[76px] items-center rounded-md px-3 py-1.5 ${tab === "report" ? "bg-clay-500" : "bg-white"}`}
            >
              <Text className={`text-sm font-semibold ${tab === "report" ? "text-white" : "text-ink-800"}`}>Report</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setTab("due")}
              className={`min-w-[76px] items-center rounded-md px-3 py-1.5 ${tab === "due" ? "bg-clay-500" : "bg-white"}`}
            >
              <Text className={`text-sm font-semibold ${tab === "due" ? "text-white" : "text-ink-800"}`}>Collect</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setTab("templates")}
              className={`min-w-[76px] items-center rounded-md px-3 py-1.5 ${tab === "templates" ? "bg-clay-500" : "bg-white"}`}
            >
              <Text className={`text-sm font-semibold ${tab === "templates" ? "text-white" : "text-ink-800"}`}>Setup</Text>
            </Pressable>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-1.5">
          <Chip
            label="All classes"
            active={classId === "all"}
            onPress={() => {
              setClassId("all");
            }}
          />
          {(data?.classes ?? []).map((c) => (
            <Chip
              key={c.id}
              label={c.label}
              active={classId === c.id && filter === "all"}
              onPress={() => {
                setClassId(c.id);
                setFilter("all");
              }}
            />
          ))}
        </View>
      </View>
      {tab === "report" ? (
        <ScrollView
          className="min-h-0 flex-1"
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: Math.max(420, height - 190) }}
          contentContainerClassName="pb-8"
        >
        <View className="gap-3 rounded-md border border-ink-100 bg-ink-50 p-3">
          <View className="flex-row flex-wrap items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold text-ink-900">{selectedClass ? `${selectedClass.label} fee health` : "Fee health"}</Text>
              <Text className="mt-1 text-sm leading-5 text-ink-700">
                Collection, overdue pressure, class exposure, and the students finance should call first.
              </Text>
            </View>
            <View className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
              <Text className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">Collection rate</Text>
              <Text className="text-xl font-semibold text-blue-950">{feeHealth.collectionRate}%</Text>
            </View>
          </View>
          <View className="flex-row flex-wrap gap-2">
            <FeeHealthTile label="Billed" value={compactInr(feeHealth.billed)} hint={`${allInvoices.length} invoices raised`} />
            <FeeHealthTile label="Collected" value={compactInr(feeHealth.paid)} hint={`${feeHealth.collectionRate}% of billed`} tone="leaf" />
            <FeeHealthTile label="Outstanding" value={compactInr(feeHealth.outstanding)} hint={`${reportDueStudents.length} students pending`} tone={feeHealth.outstanding ? "warn" : "leaf"} />
            <FeeHealthTile label="Overdue" value={compactInr(feeHealth.overdue)} hint={`${reportOverdueStudents.length} students crossed due date`} tone={feeHealth.overdue ? "danger" : "leaf"} />
          </View>
          <View className={`gap-3 ${compactFees ? "" : "flex-row"}`}>
            <FeeHealthChart title="Collection funnel" subtitle="How billed fees are converting into cash.">
              <FeeBarRow label="Billed" value={feeHealth.billed} max={maxCollectionBar} detail={compactInr(feeHealth.billed)} tone="blue" />
              <FeeBarRow label="Collected" value={feeHealth.paid} max={maxCollectionBar} detail={compactInr(feeHealth.paid)} tone="green" />
              <FeeBarRow label="Outstanding" value={feeHealth.outstanding} max={maxCollectionBar} detail={compactInr(feeHealth.outstanding)} tone="amber" />
            </FeeHealthChart>
            <FeeHealthChart title="Outstanding mix" subtitle="Split between fresh dues and overdue money.">
              <FeeBarRow label="Current due" value={currentDue} max={Math.max(feeHealth.outstanding, 1)} detail={compactInr(currentDue)} tone="amber" />
              <FeeBarRow label="Overdue" value={feeHealth.overdue} max={Math.max(feeHealth.outstanding, 1)} detail={compactInr(feeHealth.overdue)} tone="red" />
              <View className="rounded-md bg-ink-50 px-3 py-2">
                <Text className="text-xs font-medium text-ink-900">{openInvoices.length} open invoices</Text>
                <Text className="mt-0.5 text-xs text-ink-700">{overdueInvoices.length} overdue invoices need follow-up.</Text>
              </View>
            </FeeHealthChart>
          </View>
          <View className={`gap-3 ${compactFees ? "" : "flex-row"}`}>
            <FeeHealthChart title="Class exposure" subtitle="Classes ranked by unpaid amount.">
              {classHealth.length ? classHealth.slice(0, 6).map((row) => (
                <FeeBarRow
                  key={row.id}
                  label={row.label}
                  value={row.outstanding}
                  max={maxClassOutstanding}
                  detail={`${compactInr(row.outstanding)} · ${row.collectionRate}% paid`}
                  tone={row.overdue > 0 ? "red" : "amber"}
                />
              )) : (
                <Text className="text-sm text-ink-700">No class exposure yet.</Text>
              )}
            </FeeHealthChart>
            <FeeHealthChart title="Pending depth" subtitle="How long students have unpaid fee months.">
              {pendingBuckets.map((row) => (
                <FeeBarRow
                  key={row.label}
                  label={row.label}
                  value={row.count}
                  max={maxPendingBucket}
                  detail={`${row.count} students`}
                  tone={row.label === "3+ months" ? "red" : row.label === "2 months" ? "amber" : "blue"}
                />
              ))}
              <View className="rounded-md bg-ink-50 px-3 py-2">
                <Text className="text-xs font-medium text-ink-900">{reportPeople.length - reportDueStudents.length} students clear</Text>
                <Text className="mt-0.5 text-xs text-ink-700">Use this to see whether dues are shallow or turning into backlog.</Text>
              </View>
            </FeeHealthChart>
            <FeeHealthChart title="Priority follow-ups" subtitle="Highest-risk accounts for finance.">
              {topFollowUps.length ? topFollowUps.map((s) => (
                <Pressable
                  key={s.id}
                  accessibilityRole="button"
                  onPress={() => router.push({ pathname: "/people", params: { student: s.id } } as never)}
                  className="rounded-md border border-ink-100 bg-ink-50 px-3 py-2"
                >
                  <View className="flex-row items-start justify-between gap-3">
                    <View className="min-w-0 flex-1">
                      <Text className="text-xs font-semibold text-ink-900" numberOfLines={1}>{s.name} · {studentMetaLine(s)}</Text>
                      <Text className="mt-0.5 text-xs text-ink-700">{monthsOf(s)} pending · {s.overdueCount || 0} overdue</Text>
                    </View>
                    <Text className="text-xs font-semibold text-amber-800">{compactInr(s.dueAmount || 0)}</Text>
                  </View>
                </Pressable>
              )) : (
                <Text className="text-sm text-ink-700">No follow-ups pending.</Text>
              )}
            </FeeHealthChart>
          </View>
        </View>
        </ScrollView>
      ) : null}
      {tab === "templates" ? (
        <Card className="mb-6 p-4">
          <View className="mb-4 flex-row flex-wrap items-start justify-between gap-3">
            <View className="max-w-2xl">
              <Text className="text-base font-semibold text-ink-900">Class fee setup</Text>
              <Text className="mt-1 text-sm leading-5 text-ink-700">
                Build fees for a month range. When fees change later, create the next range with the new amount.
              </Text>
            </View>
            {selectedClass ? (
              <View className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
                <Text className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">Selected class</Text>
                <Text className="text-sm font-semibold text-blue-950">{selectedClass.label}</Text>
              </View>
            ) : null}
          </View>
          {classId === "all" ? (
            <View className="rounded-md border border-ink-100 bg-white p-3">
              <View className="mb-3 flex-row flex-wrap items-start justify-between gap-3">
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold text-ink-900">Choose a class to set fees</Text>
                  <Text className="mt-1 text-xs leading-5 text-ink-700">
                    Setup is saved class-wise because tuition, lab fees, and optional add-ons can differ by class.
                  </Text>
                </View>
                <Text className="text-xs font-semibold text-blue-700">Monthly setup</Text>
              </View>
              <View className="flex-row flex-wrap gap-2">
                {(data?.classes ?? []).map((c) => (
                  <Pressable
                    key={c.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Set fees for ${c.label}`}
                    onPress={() => {
                      setClassId(c.id);
                      setFilter("all");
                    }}
                    className="min-w-[92px] items-center rounded-md border border-ink-200 bg-ink-50 px-4 py-3"
                  >
                    <Text className="text-sm font-semibold text-ink-900">{c.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            <View className="gap-4">
              <View className="gap-3 rounded-md border border-ink-100 bg-white p-3">
                <View className="flex-row flex-wrap items-start justify-between gap-3">
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm font-semibold text-ink-900">Fee setup history</Text>
                    <Text className="mt-0.5 text-xs leading-5 text-ink-700">Select an old, current, or future range to inspect and edit its fee lines.</Text>
                  </View>
                  <Button
                    variant="ghost"
                    onPress={startNewFeeRange}
                  >
                    New range
                  </Button>
                </View>
                {classTemplates.length ? (
                  <View className="flex-row flex-wrap gap-2">
                    {classTemplates.map((template) => {
                      const active = classTemplate?.id === template.id;
                      return (
                        <View
                          key={template.id}
                          className={`min-w-[210px] flex-1 rounded-md border px-3 py-2 ${active ? "border-blue-300 bg-blue-50" : "border-ink-100 bg-ink-50"}`}
                        >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Edit fee setup ${template.startsPeriod || "start"} to ${template.endsPeriod || "end"}`}
                            onPress={() => {
                              setSelectedTemplateId(template.id);
                              setFeeEditorOpen(true);
                            }}
                          >
                            <Text className={`text-xs font-semibold uppercase tracking-wide ${active ? "text-blue-900" : "text-ink-700"}`}>
                              {template.startsPeriod || "Not set"} to {template.endsPeriod || "Not set"}
                            </Text>
                            <Text className="mt-1 text-sm font-semibold text-ink-900">{template.name}</Text>
                            <Text className="mt-0.5 text-xs text-ink-700">
                              ₹{feeTemplateTotal(template).toLocaleString("en-IN")} monthly · due day {template.dueDay}
                            </Text>
                          </Pressable>
                          <View className="mt-3 flex-row flex-wrap gap-2">
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Edit fee setup ${template.startsPeriod || "start"} to ${template.endsPeriod || "end"}`}
                              onPress={() => {
                                setSelectedTemplateId(template.id);
                                setFeeEditorOpen(true);
                              }}
                              className="flex-1 flex-row items-center justify-center gap-1 rounded-md border border-ink-200 bg-white px-3 py-2"
                            >
                              <Ionicons name="create-outline" size={15} color="#334155" />
                              <Text className="text-xs font-semibold text-ink-800">Edit setup</Text>
                            </Pressable>
                          {can(user, "fees.collect") ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Generate invoices for ${template.startsPeriod || "start"} to ${template.endsPeriod || "end"}`}
                              onPress={() => {
                                setSelectedTemplateId(template.id);
                                void issueFeeTemplate(template.id);
                              }}
                              className="flex-1 flex-row items-center justify-center gap-1 rounded-md border border-ink-200 bg-white px-3 py-2"
                            >
                              <Ionicons name="receipt-outline" size={15} color="#1d4ed8" />
                              <Text className="text-xs font-semibold text-blue-700">Generate invoices</Text>
                            </Pressable>
                          ) : null}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <Text className="rounded-md border border-dashed border-ink-200 px-3 py-2 text-xs text-ink-700">
                    No fee setup history yet. Create the first range for this class.
                  </Text>
                )}
              </View>
            </View>
          )}
        </Card>
      ) : null}
      <Modal
        open={feeEditorOpen}
        wide
        title={selectedTemplateId === "new" ? "New fee range" : "Edit fee range"}
        onClose={() => setFeeEditorOpen(false)}
        footer={
          <View className="flex-row flex-wrap justify-end gap-2">
            {can(user, "fees.collect") ? (
              <Button
                variant="ghost"
                disabled={!classTemplate}
                onPress={() => void issueFeeTemplate(classTemplate?.id)}
              >
                Generate invoices
              </Button>
            ) : null}
            {can(user, "fees.configure") ? (
              <Button onPress={() => void saveFeeTemplate()}>Save setup</Button>
            ) : null}
          </View>
        }
      >
        <View className="gap-4">
          <View className="flex-row flex-wrap gap-3">
            <View className="min-w-[260px] flex-1">
              <Field label="Template name" hint="Shown on generated student invoices.">
                <Input value={tplName} onChangeText={setTplName} placeholder={classTemplate?.name || "Monthly fee"} />
              </Field>
            </View>
            <View className="w-36">
              <Field label="Due day" hint="Day of month">
                <Input keyboardType="number-pad" value={tplDue} onChangeText={setTplDue} />
              </Field>
            </View>
          </View>
          <View className="rounded-md border border-ink-100 bg-white p-3">
            <View className="mb-3 flex-row flex-wrap items-start justify-between gap-3">
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-semibold text-ink-900">Fee applies for session</Text>
                <Text className="mt-0.5 text-xs leading-5 text-ink-700">Invoices use the active academic session configured in School.</Text>
              </View>
              <Badge tone="clay">{feeSessionLabel}</Badge>
            </View>
            <View className="flex-row flex-wrap gap-3">
              <View className="min-w-[220px] flex-1 rounded-md border border-ink-100 bg-ink-50 px-3 py-2">
                <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-600">Session</Text>
                <Text className="mt-1 text-sm font-semibold text-ink-900">{feeSessionLabel}</Text>
              </View>
              <View className="min-w-[260px] flex-1 rounded-md border border-ink-100 bg-ink-50 px-3 py-2">
                <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-600">Invoice months</Text>
                <Text className="mt-1 text-sm font-semibold text-ink-900">{sessionRangeLabel}</Text>
              </View>
            </View>
          </View>
          <View className="gap-2 rounded-md border border-ink-100 bg-ink-50 p-3">
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <View>
                <Text className="text-sm font-semibold text-ink-900">Fee line items</Text>
                <Text className="mt-0.5 text-xs text-ink-700">Use separate rows for base fee, laboratory, books, transport, or any other charge.</Text>
              </View>
              <View className="items-end">
                <Text className="text-[11px] font-semibold uppercase tracking-wide text-ink-700">Monthly total</Text>
                <Text className="text-lg font-semibold text-ink-900">₹{tplTotal.toLocaleString("en-IN")}</Text>
              </View>
            </View>
            <View className="gap-2">
              {tplLines.map((line, index) => (
                <View key={line.id} className="flex-row flex-wrap items-end gap-2 rounded-md border border-ink-100 bg-white p-2">
                  <View className="min-w-[220px] flex-1">
                    <Field label={index === 0 ? "Component" : " "}>
                      <Input value={line.label} onChangeText={(label) => patchTplLine(line.id, { label })} placeholder="Tuition / Laboratory fee / Books" />
                    </Field>
                  </View>
                  <View className="w-40">
                    <Field label={index === 0 ? "Amount" : " "}>
                      <Input keyboardType="number-pad" value={line.amount} onChangeText={(amount) => patchTplLine(line.id, { amount })} placeholder="0" />
                    </Field>
                  </View>
                  <View className="w-48">
                    <Text className="mb-1 text-xs font-medium text-ink-700">{index === 0 ? "Applies to" : " "}</Text>
                    <View className="flex-row rounded-md border border-ink-200 bg-white p-0.5">
                      {(["ALL", "ADD_ON"] as const).map((scope) => (
                        <Pressable
                          key={scope}
                          accessibilityRole="button"
                          accessibilityLabel={`${line.label || "Fee line"} applies to ${scope === "ALL" ? "all students" : "selected add-on students"}`}
                          onPress={() => patchTplLine(line.id, { scope })}
                          className={`flex-1 items-center rounded px-2 py-2 ${line.scope === scope ? "bg-ink-900" : "bg-white"}`}
                        >
                          <Text className={`text-xs font-semibold ${line.scope === scope ? "text-white" : "text-ink-700"}`}>
                            {scope === "ALL" ? "All" : "Add-on"}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove fee line ${index + 1}`}
                    disabled={tplLines.length <= 1}
                    onPress={() => removeTplLine(line.id)}
                    className={`h-10 w-10 items-center justify-center rounded-md border border-ink-200 ${tplLines.length <= 1 ? "opacity-40" : ""}`}
                  >
                    <Ionicons name="trash-outline" size={17} color="#b42318" />
                  </Pressable>
                </View>
              ))}
            </View>
            <View className="flex-row flex-wrap gap-2">
              {[
                ["Tuition", "8000", "ALL"],
                ["Laboratory fee", "500", "ALL"],
                ["Other fee", "0", "ALL"],
                ["Transport add-on", "1200", "ADD_ON"],
                ["Hostel add-on", "2000", "ADD_ON"],
                ["Coaching add-on", "1000", "ADD_ON"],
              ].map(([label, amount, scope]) => (
                <Pressable key={label} onPress={() => setTplLines((rows) => [...rows, newFeeLine(label, amount, scope as "ALL" | "ADD_ON")])} className="rounded-md border border-ink-200 bg-white px-3 py-2">
                  <Text className="text-xs font-medium text-clay-700">+ {label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <View className="flex-row flex-wrap items-center justify-between gap-3 rounded-md border border-ink-100 bg-white p-3">
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-semibold text-ink-900">Student add-ons</Text>
              <Text className="mt-1 text-xs leading-5 text-ink-700">
                Mark optional services above as Add-on, then assign them only to students who take them. Discounts stay separate on the student profile.
              </Text>
            </View>
            <Button variant="ghost" onPress={() => router.push("/people" as never)}>Manage students</Button>
          </View>
          <View className="gap-3 rounded-md border border-ink-100 bg-white p-3">
            <Text className="text-sm font-semibold text-ink-900">Late fee rule</Text>
            <View className="flex-row flex-wrap gap-2">
              {["NONE", "STATIC", "RECURRING"].map((id) => (
                <Chip
                  key={id}
                  label={id === "NONE" ? "No late" : id === "STATIC" ? "One-time" : "Recurring"}
                  active={tplLate === id}
                  onPress={() => setTplLate(id)}
                />
              ))}
            </View>
            {tplLate !== "NONE" ? (
              <View className="gap-3">
                <View className="flex-row flex-wrap gap-3">
                  <View className="min-w-[180px] flex-1">
                    <Field label="Grace period" hint="Fine starts after these days.">
                      <Input keyboardType="number-pad" value={tplGraceDays} onChangeText={setTplGraceDays} placeholder="0" />
                    </Field>
                  </View>
                  <View className="min-w-[180px] flex-1">
                    <Field label="Late amount" hint="Amount added as fine.">
                      <Input keyboardType="number-pad" value={tplAmount} onChangeText={setTplAmount} placeholder="100" />
                    </Field>
                  </View>
                </View>
                {tplLate === "RECURRING" ? (
                  <View className="flex-row flex-wrap gap-3">
                    <View className="min-w-[180px] flex-1">
                      <Field label="Repeat every" hint="Number of days or months.">
                        <Input keyboardType="number-pad" value={tplIntervalCount} onChangeText={setTplIntervalCount} placeholder="15" />
                      </Field>
                    </View>
                    <View className="min-w-[220px] flex-1">
                      <Text className="mb-1 text-xs font-medium text-ink-700">Interval unit</Text>
                      <Text className="mb-1 text-xs leading-5 text-ink-700">Choose days or months.</Text>
                      <View className="flex-row rounded-md border border-ink-200 bg-white p-0.5">
                        {(["DAY", "MONTH"] as const).map((unit) => (
                          <Pressable
                            key={unit}
                            accessibilityRole="button"
                            onPress={() => setTplIntervalUnit(unit)}
                            className={`flex-1 items-center rounded px-2 py-2 ${tplIntervalUnit === unit ? "bg-ink-900" : "bg-white"}`}
                          >
                            <Text className={`text-xs font-semibold ${tplIntervalUnit === unit ? "text-white" : "text-ink-700"}`}>
                              {unit === "DAY" ? "Days" : "Months"}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  </View>
                ) : null}
                <Text className="text-xs leading-5 text-ink-700">
                  Fine starts after due date plus grace period. {tplLate === "STATIC" ? "One-time adds the amount once." : "Recurring repeats from that start date by the selected interval."}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>
      {tab === "due" ? (
        <View className="rounded-md border border-ink-100 bg-white p-3">
          <View className="mb-3 gap-3">
            <View className="flex-row flex-wrap items-center justify-between gap-3">
              <View>
                <Text className="font-semibold text-ink-900">Pending invoices</Text>
                <Text className="mt-0.5 text-xs text-ink-600">
                  {students.length} of {(classId === "all" ? dueStudents : dueStudents.filter((s) => s.classId === classId)).length} students
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                {filter === "overdue" && can(user, "fees.remind") && overdueStudents.length ? (
                  <Button className="px-3 py-1.5" onPress={remindOverdue}>Remind</Button>
                ) : null}
                {dueQuery ? (
                  <Button variant="ghost" className="px-3 py-1.5" onPress={() => setDueQuery("")}>Clear</Button>
                ) : null}
              </View>
            </View>
            <View className="flex-row flex-wrap items-center gap-2">
              <View className="min-w-[240px] flex-1">
                <Input value={dueQuery} onChangeText={setDueQuery} placeholder="Search student, class, parent, phone..." />
              </View>
              <View className="flex-row rounded-md border border-ink-200 bg-white p-0.5">
                {([
                  ["priority", "Priority"],
                  ["amount", "Amount"],
                  ["name", "Name"],
                ] as const).map(([id, label]) => (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    onPress={() => setDueSort(id)}
                    className={`min-w-[76px] items-center rounded-md px-3 py-1.5 ${dueSort === id ? "bg-ink-900" : "bg-white"}`}
                  >
                    <Text className={`text-xs font-semibold ${dueSort === id ? "text-white" : "text-ink-700"}`}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </View>
          {!students.length ? (
            <View className="h-[300px] items-center justify-center rounded-md bg-ink-50 px-4">
              <Text className="text-base font-semibold text-ink-900">
                {dueQuery ? "No matching students" : filter === "overdue" ? "Nothing overdue" : "Nothing pending"}
              </Text>
              <Text className="mt-1 max-w-lg text-center text-sm leading-5 text-ink-700">
                {dueQuery
                  ? "Try another student name, class, parent, or phone."
                  : filter === "overdue"
                  ? "No unpaid invoice has crossed its due date."
                  : classId === "all"
                    ? "Pick a class to review its fee generation status."
                    : "Open Setup, create a saved fee range, then generate invoices from that range."}
              </Text>
            </View>
          ) : (
            <View className="gap-3">
              <ScrollView
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                style={{ maxHeight: 500 }}
                contentContainerClassName="gap-3 pb-1"
              >
                {students.map((s) => {
                  const months = monthsOf(s);
                  const overdue = s.overdueCount || 0;
                  const selected = selectedDueStudent?.id === s.id;
                  return (
                    <Pressable
                      key={s.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setSelectedDueStudentId(s.id)}
                    >
                      <View className={`rounded-md border px-4 py-3 ${selected ? "border-blue-300 bg-blue-50" : "border-ink-100 bg-white"}`}>
                        <View className="flex-row items-start justify-between gap-3">
                          <View className="min-w-0 flex-1">
                            <View className="flex-row flex-wrap items-center gap-2">
                              <Text className="font-semibold text-ink-900">{s.name}</Text>
                              {s.classLabel ? <Text className="text-xs font-medium text-ink-500">{s.classLabel}</Text> : null}
                            </View>
                            <Text className="mt-1 text-xs text-ink-600">
                              {studentMetaLine(s)} · {months} {months === 1 ? "month" : "months"} pending
                              {oldestOf(s) ? ` · oldest ${oldestOf(s)}` : ""}
                            </Text>
                          </View>
                          <View className="items-end gap-1">
                            <Text className="text-sm font-semibold text-ink-900">{s.dueNow}</Text>
                            <Badge tone={overdue ? "warn" : "clay"}>{overdue ? `${overdue} overdue` : "due"}</Badge>
                          </View>
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}
        </View>
      ) : null}
      {Platform.OS === "web" && selectedDueStudent && !payDueStudent ? (
        <RnModal visible transparent animationType="fade" onRequestClose={() => setSelectedDueStudentId("")}>
          <View className="flex-1 flex-row justify-end">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss fee detail"
              className="absolute inset-0 bg-black/30"
              onPress={() => setSelectedDueStudentId("")}
            />
            <View className="z-10 h-full w-full max-w-[480px] border-l border-ink-200 bg-slate-50 shadow-lg">
              <View className="flex-row items-center justify-between border-b border-ink-100 bg-white px-4 py-3">
                <Text className="text-base font-semibold text-ink-900">Fee detail</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close fee detail" hitSlop={8} onPress={() => setSelectedDueStudentId("")}>
                  <Ionicons name="close" size={22} color="#3d4f66" />
                </Pressable>
              </View>
              {dueStudentPanel}
            </View>
          </View>
        </RnModal>
      ) : null}
      {Platform.OS !== "web" ? (
        <Sheet open={Boolean(selectedDueStudent && !payDueStudent)} onClose={() => setSelectedDueStudentId("")}>
          {dueStudentPanel}
        </Sheet>
      ) : null}
      <GeneratePayment
        open={Boolean(payDueStudent)}
        student={payDueStudent}
        siblings={siblingsOf(payDueStudent, people)}
        title={payDueStudent ? `Payment · ${payDueStudent.name}` : undefined}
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

export { ExamsBoard } from "./exams-board";

const PORTAL_LABEL: Record<string, string> = {
  OFFICE: "Office",
  TEACHER: "Teacher",
  PARENT: "Parent",
  STUDENT: "Student",
};

const MODULE_COPY: Record<string, string> = {
  Dashboard: "First screen after login — dues, empty classes, what needs a look.",
  Students: "Student register, family details, and imports.",
  Employees: "Teachers and office staff. Attendance and leave.",
  Salary: "Monthly salary, approvals and payments. Separate from attendance.",
  "School settings": "Letterhead, clock, subjects, calendar, pay.",
  Documents: "Design templates, issue official documents, and manage verification.",
  Routine: "Periods, subjects, and teacher assignments.",
  Fees: "Cash window. Collect, remind, templates.",
  Exams: "Marksheets, papers, publish report cards.",
  Notices: "Circulars. Pick who and which class. They show in the app.",
  Roles: "Who can see what. Keep this on Admin.",
  Teaching: "Own classes — attendance, papers, marks, the week.",
  Family: "Own children — the record, and paying fees.",
  Student: "The child’s own path, tests, and timetable.",
};

const LOCKED_KEYS = ["roles.manage"];
const SCOPE_LABEL: Record<string, string> = {
  SELF: "Self",
  ASSIGNED: "Assigned",
  REPORTS: "Direct reports",
  SCHOOL: "Whole school",
};

/** Students page header: one height (36px) for the view switch and the buttons beside it. */
function HeaderButton({ icon, label, onPress, primary }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={`h-9 flex-row items-center gap-1.5 rounded-lg px-3.5 active:opacity-80 ${primary ? "bg-clay-500" : "border border-ink-200 bg-white"}`}
    >
      <Ionicons name={icon} size={16} color={primary ? "#fff" : "#334155"} />
      <Text className={`text-[13px] font-semibold ${primary ? "text-white" : "text-ink-800"}`}>{label}</Text>
    </Pressable>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function RolesBoard() {
  const { data, reload } = useRecord();
  const { token, refresh, user } = useSession();
  const toast = useToast();
  const roles = data?.roles ?? [];
  const users = data?.officeUsers ?? [];
  const catalogAll = data?.permissionCatalog ?? [];
  const [roleId, setRoleId] = useState(roles[0]?.id || "");
  const role = roles.find((r) => r.id === roleId) || roles[0];
  const [grants, setGrants] = useState<string[]>([]);
  const [grantScopes, setGrantScopes] = useState<Record<string, "SELF" | "ASSIGNED" | "REPORTS" | "SCHOOL">>({});
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [makeOpen, setMakeOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<Record<string, string>>({});
  const [managerFor, setManagerFor] = useState<string | null>(null);
  const [passwordFor, setPasswordFor] = useState<{ id: string; name: string } | null>(null);
  const [detailGroup, setDetailGroup] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const phone = width < 768;

  useEffect(() => {
    if (role) {
      setGrants(role.grants ?? []);
      setGrantScopes(role.grantScopes ?? {});
      setExpandedGroups({});
    }
  }, [role?.id, role?.grants, role?.grantScopes]);

  const catalog = catalogAll
    .filter((p) => !role || p.portals.includes(role.portal))
    .map((permission) => ({
      ...permission,
      ...(role && permission.scopePolicies?.[role.portal]
        ? permission.scopePolicies[role.portal]
        : {}),
    }));
  const groups = useMemo(() => {
    const names = [...new Set(catalog.map((p) => p.group))];
    const q = query.trim().toLowerCase();
    return names
      .map((group) => {
        const rows = catalog.filter((p) => p.group === group);
        return {
          group,
          see: rows.find((p) => p.see),
          actions: rows.filter((p) => !p.see),
          all: rows,
        };
      })
      .filter((m) => {
        if (!q) return true;
        const blob = [m.group, MODULE_COPY[m.group], ...m.all.map((p) => `${p.label} ${p.hint || ""}`)]
          .join(" ")
          .toLowerCase();
        return blob.includes(q);
      });
  }, [catalog, query]);

  const onRole = users.filter((u) => u.roleId === role?.id);
  const others = users.filter((u) => u.roleId !== role?.id);
  const office = roles.filter((r) => r.portal === "OFFICE");
  const portals = roles.filter((r) => r.portal !== "OFFICE");
  const roleOptions = [
    ...office.map((r) => ({
      id: r.id,
      label: `${r.name} · Office${users.filter((u) => u.roleId === r.id).length ? ` · ${users.filter((u) => u.roleId === r.id).length} people` : ""}`,
      searchText: `${r.name} office ${r.description || ""}`,
    })),
    ...portals.map((r) => ({
      id: r.id,
      label: `${r.name} · ${PORTAL_LABEL[r.portal] || r.portal}`,
      searchText: `${r.name} ${PORTAL_LABEL[r.portal] || r.portal} ${r.description || ""}`,
    })),
  ];

  function locked(key: string) {
    return role?.slug === "ADMIN" && LOCKED_KEYS.includes(key) && grants.includes(key);
  }

  async function apply(
    changes: { permission: string; on: boolean; scope?: "SELF" | "ASSIGNED" | "REPORTS" | "SCHOOL" }[]
  ) {
    if (!role || !changes.length) return;
    const next = new Set(grants);
    const nextScopes = { ...grantScopes };
    for (const change of changes) {
      if (locked(change.permission) && !change.on) continue;
      if (change.on) {
        next.add(change.permission);
        const row = catalog.find((p) => p.key === change.permission);
        nextScopes[change.permission] = change.scope ?? nextScopes[change.permission] ?? row?.defaultScope ?? "SCHOOL";
      } else {
        next.delete(change.permission);
        delete nextScopes[change.permission];
      }
    }
    const prev = grants;
    const prevScopes = grantScopes;
    setGrants([...next]);
    setGrantScopes(nextScopes);
    setPending(true);
    try {
      await act(token, "setRolePermissions", {
        roleId: role.id,
        changes: changes.filter((c) => !locked(c.permission) || c.on),
      });
      await reload();
      await refresh();
    } catch (e) {
      setGrants(prev);
      setGrantScopes(prevScopes);
      toast.show(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setPending(false);
    }
  }

  function scopeControl(permission: (typeof catalog)[number]) {
    if (!grants.includes(permission.key)) return null;
    const selected = grantScopes[permission.key] ?? permission.defaultScope;
    if (permission.scopes.length < 2) {
      return (
        <Text className="mt-1 text-[11px] font-medium text-ink-600">
          Scope: {SCOPE_LABEL[selected]}
        </Text>
      );
    }
    return (
      <View className="mt-2 flex-row flex-wrap gap-1">
        {permission.scopes.map((scope) => (
          <Pressable
            key={scope}
            disabled={pending}
            onPress={() => apply([{ permission: permission.key, on: true, scope }])}
            className={`rounded-full border px-2.5 py-1 ${
              selected === scope ? "border-clay-600 bg-clay-50" : "border-ink-200 bg-white"
            }`}
          >
            <Text className={`text-[11px] font-medium ${selected === scope ? "text-clay-700" : "text-ink-700"}`}>
              {SCOPE_LABEL[scope]}
            </Text>
          </Pressable>
        ))}
      </View>
    );
  }

  function flip(key: string, on: boolean) {
    if (!role || (locked(key) && !on)) return;
    const row = catalog.find((p) => p.key === key);
    if (!row) return;
    const mod = groups.find((m) => m.group === row.group) ?? {
      group: row.group,
      see: catalog.find((p) => p.group === row.group && p.see),
      actions: catalog.filter((p) => p.group === row.group && !p.see),
      all: catalog.filter((p) => p.group === row.group),
    };
    if (on) {
      const extra = mod.see && !grants.includes(mod.see.key) ? [{ permission: mod.see.key, on: true }] : [];
      apply([...extra, { permission: key, on: true }]);
      return;
    }
    if (row.see) {
      apply(mod.all.map((p) => ({ permission: p.key, on: false })));
      return;
    }
    apply([{ permission: key, on: false }]);
  }

  function flipModule(mod: (typeof groups)[number], on: boolean) {
    if (on) {
      const see = mod.see ?? mod.all[0];
      if (!see) return;
      apply([{ permission: see.key, on: true }]);
      return;
    }
    apply(mod.all.map((p) => ({ permission: p.key, on: false })));
  }

  async function saveModal(op: string, body: Record<string, unknown>, ok: string, close: () => void) {
    try {
      await act(token, op, body);
      close();
      setForm({});
      toast.show(ok);
      await reload();
      await refresh();
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "Could not save.");
    }
  }

  if (!role) {
    return (
      <View>
        <PageHeader
          kicker="Admin · Reports"
          title="Roles & permissions"
          lede="Choose a role, then switch on the access that belongs to it."
        />
        <Empty title="No roles" body="Roles load from the school." />
      </View>
    );
  }

  const peopleIn = (id: string) => users.filter((u) => u.roleId === id).length;
  const allGroups = [...new Set(catalog.map((p) => p.group))];
  const groupOn = (mod: (typeof groups)[number]) =>
    mod.see ? grants.includes(mod.see.key) : mod.all.some((p) => grants.includes(p.key));
  const onCount = allGroups.filter((g) => {
    const rows = catalog.filter((p) => p.group === g);
    const see = rows.find((p) => p.see);
    return see ? grants.includes(see.key) : rows.some((p) => grants.includes(p.key));
  }).length;
  const detail = detailGroup ? groups.find((m) => m.group === detailGroup) ?? null : null;

  const permRow = (perm: (typeof catalog)[number], dim: boolean, strong?: boolean) => (
    <View
      key={perm.key}
      className={`flex-row items-center gap-3 border-b border-ink-100 px-4 py-3 ${dim ? "opacity-40" : ""}`}
    >
      <View className="min-w-0 flex-1">
        <Text className={`text-[15px] text-ink-900 ${strong ? "font-semibold" : ""}`}>{perm.label}</Text>
        {perm.hint ? <Text className="mt-0.5 text-xs text-ink-500">{perm.hint}</Text> : null}
        {scopeControl(perm)}
      </View>
      {locked(perm.key) ? (
        <Ionicons name="lock-closed" size={16} color="#94a3b8" />
      ) : (
        <Switch
          on={grants.includes(perm.key)}
          disabled={pending || (dim && !grants.includes(perm.key))}
          onPress={() => flip(perm.key, !grants.includes(perm.key))}
        />
      )}
    </View>
  );

  const phonePermissions = (
    <View className={role.portal === "OFFICE" ? "gap-3" : "gap-3 pb-24"}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
        {[...office, ...portals].map((r) => {
          const active = r.id === role.id;
          const count = peopleIn(r.id);
          const tail = r.portal === "OFFICE" ? (count ? ` · ${count}` : "") : ` · ${PORTAL_LABEL[r.portal] || r.portal}`;
          return (
            <Pressable
              key={r.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                setRoleId(r.id);
                setQuery("");
              }}
              className={`rounded-full border px-3.5 py-2 ${active ? "border-[#1F45C7] bg-[#1F45C7]" : "border-ink-200 bg-white"}`}
            >
              <Text className={`text-sm font-medium ${active ? "text-white" : "text-ink-800"}`}>
                {r.name}
                <Text className={active ? "text-white/80" : "text-ink-500"}>{tail}</Text>
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setForm({});
            setMakeOpen(true);
          }}
          className="flex-row items-center gap-1 rounded-full border border-dashed border-[#1F45C7] px-3.5 py-2"
        >
          <Ionicons name="add" size={16} color="#1F45C7" />
          <Text className="text-sm font-medium text-[#1F45C7]">New</Text>
        </Pressable>
      </ScrollView>

      <View className="flex-row items-center justify-between">
        <Text className="text-sm text-ink-700">
          <Text className="font-semibold text-ink-900">{onCount}</Text> of {allGroups.length} areas on
          {role.portal === "OFFICE" ? ` · ${onRole.length} ${onRole.length === 1 ? "person" : "people"}` : ""}
        </Text>
        {pending ? <Text className="text-xs text-ink-500">Saving…</Text> : null}
      </View>

      <View className="flex-row items-center gap-2 rounded-lg border border-ink-200 bg-white px-3">
        <Ionicons name="search" size={16} color="#94a3b8" />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filter permissions"
          placeholderTextColor="#94a3b8"
          className="flex-1 py-2.5 text-sm text-ink-900"
          style={{ includeFontPadding: false }}
        />
        {query ? (
          <Pressable hitSlop={8} onPress={() => setQuery("")}>
            <Ionicons name="close-circle" size={16} color="#94a3b8" />
          </Pressable>
        ) : null}
      </View>

      <View className="overflow-hidden rounded-xl border border-ink-200 bg-white">
        {groups.map((mod, i) => {
          const on = groupOn(mod);
          const isLocked = Boolean(mod.see && locked(mod.see.key));
          const actionsOn = mod.actions.filter((p) => grants.includes(p.key)).length;
          return (
            <View
              key={mod.group}
              className={`flex-row items-center gap-3 px-4 py-3 ${i < groups.length - 1 ? "border-b border-ink-100" : ""}`}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${mod.group} permissions`}
                onPress={() => setDetailGroup(mod.group)}
                className="min-w-0 flex-1"
              >
                <Text className={`text-[15px] font-semibold ${on ? "text-ink-900" : "text-ink-500"}`}>{mod.group}</Text>
                <Text className="mt-0.5 text-xs text-ink-500" numberOfLines={1}>
                  {on && mod.actions.length
                    ? `${actionsOn} of ${mod.actions.length} actions`
                    : MODULE_COPY[mod.group] ?? ""}
                </Text>
              </Pressable>
              {isLocked ? (
                <Ionicons name="lock-closed" size={16} color="#94a3b8" />
              ) : (
                <Switch on={on} disabled={pending} onPress={() => flipModule(mod, !on)} />
              )}
            </View>
          );
        })}
        {!groups.length ? (
          <Text className="px-4 py-8 text-center text-sm text-ink-700">Nothing matches “{query}”.</Text>
        ) : null}
      </View>
    </View>
  );

  const phoneDetail = (
    <RnModal
      visible={phone && Boolean(detail)}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => setDetailGroup(null)}
    >
      <SafeAreaView className="flex-1 bg-white" edges={["top", "bottom"]}>
        {detail ? (
          <>
            <View className="flex-row items-center gap-3 border-b border-ink-100 px-4 py-3">
              <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={() => setDetailGroup(null)}>
                <Ionicons name="chevron-back" size={22} color="#1F45C7" />
              </Pressable>
              <View className="min-w-0 flex-1">
                <Text className="text-base font-semibold text-ink-900">{detail.group}</Text>
                <Text className="text-xs text-ink-500">{role.name}</Text>
              </View>
              {detail.see && locked(detail.see.key) ? (
                <Ionicons name="lock-closed" size={16} color="#94a3b8" />
              ) : (
                <Switch on={groupOn(detail)} disabled={pending} onPress={() => flipModule(detail, !groupOn(detail))} />
              )}
            </View>
            <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
              {MODULE_COPY[detail.group] ? (
                <Text className="px-4 pb-1 pt-3 text-xs text-ink-500">{MODULE_COPY[detail.group]}</Text>
              ) : null}
              {detail.see ? permRow(detail.see, false, true) : null}
              {detail.actions.length ? (
                <Text className="px-4 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Actions</Text>
              ) : null}
              {detail.actions.map((perm) => permRow(perm, !groupOn(detail)))}
            </ScrollView>
          </>
        ) : null}
      </SafeAreaView>
    </RnModal>
  );

  return (
    <View>
      <SetPasswordModal
        open={Boolean(passwordFor)}
        name={passwordFor?.name || ""}
        target={{ userId: passwordFor?.id }}
        onClose={() => setPasswordFor(null)}
        onDone={(message) => toast.show(message)}
      />
      <PageHeader
        kicker="Admin · Reports"
        title="Roles & permissions"
        lede={phone ? undefined : "Choose a role, then switch on the access that belongs to it."}
      />
      {toast.message ? <Toast message={toast.message} onDone={toast.clear} /> : null}
      {phoneDetail}
      <View className="gap-4">
        <View className="min-w-0 gap-4">
          {phone ? phonePermissions : (
          <Card className="p-4">
            <View className="flex-row flex-wrap items-end justify-between gap-3">
              <View>
                <Text className="text-sm font-semibold text-ink-900">Permissions</Text>
                <Text className="mt-0.5 text-xs text-ink-700">Grouped by the screen or workflow they unlock.</Text>
              </View>
              <View className="flex-row flex-wrap items-end gap-2">
                <View className="w-72">
                  <Dropdown
                    label="Role"
                    value={role.id}
                    options={roleOptions}
                    onChange={(id) => setRoleId(id)}
                    placeholder="Pick a role"
                  />
                </View>
                <Button
                  variant="ghost"
                  onPress={() => {
                    setForm({});
                    setMakeOpen(true);
                  }}
                >
                  New role
                </Button>
              </View>
            </View>
            <View className="mt-3">
              <Input
                className="py-1.5"
                placeholder="Filter permissions"
                value={query}
                onChangeText={setQuery}
              />
            </View>

            <View className="mt-4 overflow-hidden rounded-md border border-ink-200">
              {groups.map((mod) => {
                const seeOn = mod.see ? grants.includes(mod.see.key) : mod.all.some((p) => grants.includes(p.key));
                const expanded = Boolean(query.trim()) || Boolean(expandedGroups[mod.group]);
                return (
                  <View key={mod.group} className="border-b border-ink-200 last:border-b-0">
                    <View className="flex-row items-center justify-between gap-4 bg-ink-50 px-3 py-3">
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setExpandedGroups((cur) => ({ ...cur, [mod.group]: !cur[mod.group] }))}
                        className="min-w-0 flex-1"
                      >
                        <View className="flex-row flex-wrap items-center gap-2">
                          <Text className="text-sm font-semibold text-ink-900">{mod.group}</Text>
                          <Badge tone={seeOn ? "leaf" : "ink"}>{seeOn ? "On" : "Off"}</Badge>
                        </View>
                        <Text className="mt-0.5 text-xs text-ink-700">{MODULE_COPY[mod.group] ?? ""}</Text>
                      </Pressable>
                      <View className="flex-row items-center gap-3">
                        <Switch
                          on={seeOn}
                          disabled={Boolean(mod.see && locked(mod.see.key))}
                          onPress={() => flipModule(mod, !seeOn)}
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${expanded ? "Collapse" : "Expand"} ${mod.group}`}
                          hitSlop={8}
                          onPress={() => setExpandedGroups((cur) => ({ ...cur, [mod.group]: !cur[mod.group] }))}
                        >
                          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color="#3d4f66" />
                        </Pressable>
                      </View>
                    </View>
                    {expanded && mod.see ? (
                      <View className="flex-row items-center justify-between gap-3 border-t border-ink-100 bg-white px-3 py-2.5">
                        <View className="min-w-0 flex-1">
                          <Text className="text-sm font-medium text-ink-900">{mod.see.label}</Text>
                          {mod.see.hint ? <Text className="text-[11px] text-ink-700">{mod.see.hint}</Text> : null}
                        </View>
                        <View className="items-end">
                          <Switch
                            on={grants.includes(mod.see.key)}
                            disabled={locked(mod.see.key)}
                            onPress={() => flip(mod.see!.key, !grants.includes(mod.see!.key))}
                          />
                          {scopeControl(mod.see)}
                        </View>
                      </View>
                    ) : null}
                    {expanded
                      ? mod.actions.map((perm) => (
                        <View
                          key={perm.key}
                          className={`flex-row items-center justify-between gap-3 border-t border-ink-100 px-3 py-2.5 ${
                            seeOn ? "bg-white" : "bg-white opacity-40"
                          }`}
                        >
                          <View className="min-w-0 flex-1">
                            <Text className="text-sm text-ink-900">{perm.label}</Text>
                            {perm.hint ? <Text className="text-[11px] text-ink-700">{perm.hint}</Text> : null}
                          </View>
                          <View className="items-end">
                            <Switch
                              on={grants.includes(perm.key)}
                              disabled={locked(perm.key) || !seeOn}
                              onPress={() => flip(perm.key, !grants.includes(perm.key))}
                            />
                            {scopeControl(perm)}
                          </View>
                        </View>
                      ))
                      : null}
                  </View>
                );
              })}
              {!groups.length ? (
                <Text className="px-4 py-8 text-center text-sm text-ink-700">Nothing matches “{query}”.</Text>
              ) : null}
            </View>
          </Card>
          )}

          {role.portal === "OFFICE" ? (
            <Card className={phone ? "mb-24 p-4" : "p-4"}>
              <View className="flex-row items-center justify-between gap-2">
                <View>
                  <Text className="text-sm font-semibold text-ink-900">Users in this role</Text>
                  <Text className="text-xs text-ink-700">Move or add office users here.</Text>
                </View>
                <View className="flex-row gap-3">
                  {others.length ? (
                    <Pressable onPress={() => setAssignOpen(true)}>
                      <Text className="text-xs font-medium text-clay-600">Move</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      setForm({});
                      setAddOpen(true);
                    }}
                  >
                    <Text className="text-xs font-medium text-clay-600">Add</Text>
                  </Pressable>
                </View>
              </View>
              {onRole.length ? (
                <View className="mt-3 flex-row flex-wrap gap-3">
                  {onRole.map((u) => {
                    const adminRole = role.slug === "ADMIN";
                    const open = managerFor === u.id;
                    return (
                      <View key={u.id} className="min-w-[220px] flex-1 rounded-md border border-ink-100 bg-ink-50 p-3">
                        <View className="flex-row items-center gap-2">
                          <View className="h-8 w-8 items-center justify-center rounded-full bg-ink-100">
                            <Text className="text-[11px] font-semibold text-ink-800">{initials(u.name)}</Text>
                          </View>
                          <View className="min-w-0 flex-1">
                            <Text className="text-sm font-medium text-ink-900" numberOfLines={1}>
                              {u.name}
                            </Text>
                            <Text className="text-[11px] text-ink-700" numberOfLines={1}>
                              {u.email}
                            </Text>
                            {u.id !== user?.id ? (
                              <Pressable onPress={() => setPasswordFor({ id: u.id, name: u.name })} hitSlop={6}>
                                <Text className="text-[11px] font-medium text-clay-600">Change password</Text>
                              </Pressable>
                            ) : null}
                            {!adminRole && (u.managerName || canChangeManager(user, u.managerId)) ? (
                              <Pressable
                                disabled={!canChangeManager(user, u.managerId)}
                                onPress={() => setManagerFor(open ? null : u.id)}
                              >
                                <Text className="text-[11px] text-ink-700">
                                  Reports to {u.managerName || "—"}
                                  {canChangeManager(user, u.managerId) ? (open ? " · Done" : " · Change") : ""}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                        {!adminRole && open ? (
                          <View className="mt-2 pl-10">
                            <ManagerPicker
                              user={user}
                              managers={data?.managers ?? []}
                              value={u.managerId}
                              onPick={async (id) => {
                                try {
                                  await act(token, "setManager", { userId: u.id, managerId: id });
                                  setManagerFor(null);
                                  toast.show("Reporting manager saved.");
                                  await reload();
                                } catch (e) {
                                  toast.show(e instanceof Error ? e.message : "Could not save.");
                                }
                              }}
                            />
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              ) : (
                <Text className="mt-3 text-sm text-ink-700">Nobody yet.</Text>
              )}
            </Card>
          ) : null}
        </View>
      </View>

      <Modal open={makeOpen} title="New role" onClose={() => setMakeOpen(false)}>
        <View className="gap-3">
          <Text className="text-sm text-ink-700">
            Create a custom office role. Turn on only the permissions it needs.
          </Text>
          <Field label="Name">
            <Input
              value={form.name || ""}
              onChangeText={(v) => setForm({ ...form, name: v })}
              placeholder="Clerk"
            />
          </Field>
          <Button
            onPress={() =>
              saveModal(
                "createCustomRole",
                { name: form.name, fromId: "" },
                "Role created",
                () => setMakeOpen(false)
              )
            }
          >
            Create role
          </Button>
        </View>
      </Modal>

      <Modal open={addOpen} title={`Add person — ${role.name}`} onClose={() => setAddOpen(false)}>
        <View className="gap-3">
          <Field label="Name">
            <Input value={form.name || ""} onChangeText={(v) => setForm({ ...form, name: v })} />
          </Field>
          <Field label="Mobile number">
            <Input keyboardType="phone-pad" value={form.phone || ""} onChangeText={(v) => setForm({ ...form, phone: v })} />
          </Field>
          <Field label="Email (optional)">
            <Input autoCapitalize="none" value={form.email || ""} onChangeText={(v) => setForm({ ...form, email: v })} />
          </Field>
          <Field label="Password">
            <Input value={form.password || ""} onChangeText={(v) => setForm({ ...form, password: v })} placeholder="office123" />
          </Field>
          <Button
            onPress={() =>
              saveModal(
                "createOfficeUser",
                { name: form.name, phone: form.phone, email: form.email, password: form.password, roleId: role.id },
                "Person added",
                () => setAddOpen(false)
              )
            }
          >
            Add person
          </Button>
        </View>
      </Modal>

      <Modal open={assignOpen} title={`Move someone to ${role.name}`} onClose={() => setAssignOpen(false)}>
        <View className="gap-3">
          {others.map((u) => (
            <Chip
              key={u.id}
              label={`${u.name} · ${roles.find((r) => r.id === u.roleId)?.name ?? ""}`}
              active={form.userId === u.id}
              onPress={() => setForm({ ...form, userId: u.id })}
            />
          ))}
          <Button
            onPress={() =>
              saveModal(
                "assignOfficeUser",
                { userId: form.userId, roleId: role.id },
                "Moved",
                () => setAssignOpen(false)
              )
            }
          >
            Move here
          </Button>
        </View>
      </Modal>

    </View>
  );
}

export { Row };

type ParentChild = { id: string; name: string; classLabel?: string };

/** The parent's other children, as "Kabir Menon (2-A)", with identical entries counted ("×2"). */
function otherChildren(children: string | ParentChild[] | undefined, studentId?: string) {
  const counts = new Map<string, number>();
  for (const child of Array.isArray(children) ? children : []) {
    if (child.id === studentId) continue;
    const cls = String(child.classLabel || "").replace(/-[—-]?$/, "");
    const label = !cls ? child.name : /^past students/i.test(cls) ? `${child.name} (left school)` : `${child.name} (${cls})`;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([label, n]) => (n > 1 ? `${label} ×${n}` : label));
}

function ParentCard({
  name,
  phone,
  children,
  note,
  actions,
}: {
  name: string;
  phone: string;
  children: string[];
  note?: string;
  actions: { label: string; onPress: () => void; danger?: boolean }[];
}) {
  return (
    <View className="gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-3">
      <View className="flex-row items-start gap-3">
        <Ionicons name="people-outline" size={18} color="#047857" />
        <View className="min-w-0 flex-1">
          <Text className="text-[15px] font-semibold text-ink-900">{name}</Text>
          <Text className="text-xs text-emerald-800">{[phone, note].filter(Boolean).join(" · ")}</Text>
          <Text className="mt-0.5 text-xs text-ink-700">{children.length ? `Also parent of ${children.join(", ")}` : "No other children here"}</Text>
        </View>
      </View>
      <View className="flex-row flex-wrap justify-end gap-4 pl-8">
        {actions.map((a) => (
          <Pressable key={a.label} accessibilityRole="button" hitSlop={8} onPress={a.onPress}>
            <Text className={`text-sm font-semibold ${a.danger ? "text-red-700" : "text-emerald-700"}`}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
