import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { act } from "../lib/mutate";
import { webOrigin } from "../lib/api";
import { Button, Input } from "./ui";

type Status =
  | { enabled: false }
  | {
      enabled: true;
      signup: { appId: string; configId: string; graphVersion: string; ready: boolean };
      connection: null | {
        id: string;
        displayPhone: string;
        verifiedName: string;
        coexistence: boolean;
        paymentUrl: string;
        managerUrl: string;
      };
      templatesReachable?: boolean;
      templates: { name: string; label: string; en: string; hi: string }[];
      payment: "added" | "missing" | "unknown";
      ready: boolean;
    };

type SignupSession = { phone_number_id?: string; waba_id?: string; business_id?: string };

declare global {
  interface Window {
    FB?: {
      init: (opts: Record<string, unknown>) => void;
      login: (cb: (r: { authResponse?: { code?: string } }) => void, opts: Record<string, unknown>) => void;
    };
    fbAsyncInit?: () => void;
  }
}

let sdkPromise: Promise<void> | null = null;

/** Meta's JavaScript SDK, loaded once, only when the school opens this card on the web. */
function loadMetaSdk(appId: string, version: string) {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<void>((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB?.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error("Could not load Meta. Check the internet and try again."));
    };
    document.body.appendChild(script);
  });
  return sdkPromise;
}

/** Runs Meta's Embedded Signup popup and resolves with the code and the number the school picked. */
async function metaSignup(signup: { appId: string; configId: string; graphVersion: string }, mode: "coexistence" | "new") {
  await loadMetaSdk(signup.appId, signup.graphVersion);
  let session: SignupSession = {};
  let cancelled = false;
  const onMessage = (e: MessageEvent) => {
    let host = "";
    try {
      host = new URL(e.origin).hostname;
    } catch {
      return;
    }
    if (!/(^|\.)facebook\.com$/.test(host)) return;
    try {
      const data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (data.event === "CANCEL") cancelled = true;
      if (data.data) session = { ...session, ...data.data };
    } catch {
      /* other Meta messages */
    }
  };
  window.addEventListener("message", onMessage);
  try {
    const code = await new Promise<string>((resolve) => {
      const extras: Record<string, unknown> = { setup: {}, sessionInfoVersion: "3" };
      if (mode === "coexistence") extras.featureType = "whatsapp_business_app_onboarding";
      window.FB!.login(
        (r) => resolve(r?.authResponse?.code || ""),
        { config_id: signup.configId, response_type: "code", override_default_response_type: true, extras }
      );
    });
    // The session message can land just after the login callback.
    await new Promise((r) => setTimeout(r, 600));
    if (!code) throw new Error(cancelled ? "The Meta window was closed before it finished. Nothing was connected." : "Meta did not finish. Nothing was connected.");
    return { code, wabaId: session.waba_id || "", phoneNumberId: session.phone_number_id || "", businessId: session.business_id || "", mode, pageUrl: window.location.href };
  } finally {
    window.removeEventListener("message", onMessage);
  }
}

const SIGNUP_KEY = "anekio-wa-signup";

/** Phones (and in-app browsers) run Meta's SDK as a redirect whose address we cannot repeat. */
function phoneBrowser() {
  return typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile|FBAN|FBAV|Instagram/i.test(navigator.userAgent);
}

/** Where Meta sends the school back on a phone. Must be listed in Meta → Facebook Login for Business → Valid OAuth redirect URIs. */
function signupReturnUrl() {
  return `${window.location.origin}/school?tab=whatsapp`;
}

/** Phone signup: go to Meta's page ourselves with our own return address, so the code swap matches it exactly. */
function startRedirectSignup(signup: { appId: string; configId: string; graphVersion: string }, mode: "coexistence" | "new") {
  const state = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  try {
    window.sessionStorage.setItem(SIGNUP_KEY, JSON.stringify({ state, mode }));
  } catch {
    /* private mode: the state check below then fails safely */
  }
  const extras: Record<string, unknown> = { setup: {}, sessionInfoVersion: "3" };
  if (mode === "coexistence") extras.featureType = "whatsapp_business_app_onboarding";
  const url = new URL(`https://www.facebook.com/${signup.graphVersion}/dialog/oauth`);
  url.searchParams.set("client_id", signup.appId);
  url.searchParams.set("config_id", signup.configId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("override_default_response_type", "true");
  url.searchParams.set("redirect_uri", signupReturnUrl());
  url.searchParams.set("state", state);
  url.searchParams.set("extras", JSON.stringify(extras));
  window.location.assign(url.toString());
}

/** Back from Meta's page: the code (or why there is none), once, then the address is cleaned. */
function takeRedirectResult(): null | { code: string; mode: "coexistence" | "new" } | { error: string } {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const failed = params.get("error_reason") || params.get("error");
  if (!code && !failed) return null;
  let saved: { state?: string; mode?: "coexistence" | "new" } = {};
  try {
    saved = JSON.parse(window.sessionStorage.getItem(SIGNUP_KEY) || "{}");
    window.sessionStorage.removeItem(SIGNUP_KEY);
  } catch {
    /* nothing saved */
  }
  window.history.replaceState(null, "", "/school?tab=whatsapp");
  if (failed) return { error: "Meta's signup was closed before it finished. Nothing was connected." };
  if (!saved.state || saved.state !== params.get("state")) return { error: "That Meta signup link expired. Tap Connect WhatsApp again." };
  return { code: code!, mode: saved.mode === "new" ? "new" : "coexistence" };
}

type Tone = "done" | "wait" | "todo" | "bad";

const TONE: Record<Tone, { box: string; text: string }> = {
  done: { box: "bg-emerald-50 border-emerald-200", text: "text-emerald-700" },
  wait: { box: "bg-amber-50 border-amber-200", text: "text-amber-700" },
  todo: { box: "bg-ink-50 border-ink-200", text: "text-ink-700" },
  bad: { box: "bg-red-50 border-red-200", text: "text-red-700" },
};

function Pill({ tone, children }: { tone: Tone; children: string }) {
  return (
    <View className={`self-start rounded-full border px-2.5 py-0.5 ${TONE[tone].box}`}>
      <Text className={`text-[11px] font-semibold ${TONE[tone].text}`}>{children}</Text>
    </View>
  );
}

function bestStatus(t: { en: string; hi: string }) {
  if (t.en === "APPROVED" || t.hi === "APPROVED") return "APPROVED";
  return t.en || t.hi;
}

function templatePill(status: string) {
  if (status === "APPROVED") return <Pill tone="done">Ready</Pill>;
  if (status === "REJECTED") return <Pill tone="bad">Rejected</Pill>;
  if (status === "PAUSED" || status === "DISABLED") return <Pill tone="bad">Paused</Pill>;
  if (status) return <Pill tone="wait">In review</Pill>;
  return <Pill tone="todo">Not sent</Pill>;
}

const TEMPLATE_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  fee_due_reminder: "notifications-outline",
  fee_due_reminder_upi: "qr-code-outline",
  fee_overdue_reminder: "alert-circle-outline",
  fee_payment_received: "receipt-outline",
  student_absent_alert: "person-remove-outline",
  school_notice: "megaphone-outline",
};

const SENDS = [
  { icon: "notifications-outline" as const, title: "Fee reminders & pay links", when: "When you tap Remind or Send pay link in Fees." },
  { icon: "receipt-outline" as const, title: "Payment received", when: "Right after you collect a fee, with the receipt link." },
  { icon: "person-remove-outline" as const, title: "Absent alert", when: "When today's attendance marks a child absent. Once a day." },
];

function StepCard({ n, title, pill, narrow, children }: { n: number; title: string; pill: ReactNode; narrow?: boolean; children: ReactNode }) {
  if (narrow) {
    return (
      <View className="rounded-xl border border-ink-200 bg-white p-4">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-xs font-semibold uppercase tracking-wide text-ink-500">{`Step ${n}`}</Text>
          {pill}
        </View>
        <Text className="mt-1 text-base font-semibold text-ink-900">{title}</Text>
        <View className="mt-2">{children}</View>
      </View>
    );
  }
  return (
    <View className="rounded-xl border border-ink-200 bg-white p-4">
      <View className="flex-row items-center gap-3">
        <View className="h-8 w-8 items-center justify-center rounded-full bg-ink-100">
          <Text className="text-sm font-semibold text-ink-800">{n}</Text>
        </View>
        <Text className="min-w-0 flex-1 text-base font-semibold text-ink-900">{title}</Text>
        {pill}
      </View>
      <View className="mt-3 pl-11">{children}</View>
    </View>
  );
}

/** A WhatsApp chat bubble showing what a parent receives. */
function ParentPreview({ school, from }: { school: string; from: string }) {
  return (
    <View className="overflow-hidden rounded-xl border border-ink-200">
      <View className="flex-row items-center gap-2.5 bg-[#075E54] px-3 py-2.5">
        <View className="h-8 w-8 items-center justify-center rounded-full bg-white/20">
          <Ionicons name="school" size={16} color="#fff" />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-semibold text-white" numberOfLines={1}>{school}</Text>
          <Text className="text-[11px] text-white/80" numberOfLines={1}>{from}</Text>
        </View>
      </View>
      <View className="bg-[#ECE5DD] p-3">
        <View className="max-w-[92%] rounded-lg rounded-tl-none bg-white p-3 shadow-sm">
          <Text className="text-[13px] leading-5 text-ink-900">
            Dear Ramesh Kumar,{"\n"}This is a reminder from {school}: fees of <Text className="font-semibold">₹1,500</Text> for Aarav Kumar (5-A) are due up to November 2026.{"\n"}Payment details: <Text className="text-blue-700">app.anekio.com/pay/…</Text>{"\n"}Please pay on time. Thank you.
          </Text>
          <Text className="mt-1 self-end text-[10px] text-ink-500">10:30 AM</Text>
        </View>
      </View>
    </View>
  );
}

export function SchoolWhatsAppCard({ token, canEdit, onMessage, schoolName = "Your school" }: { token: string | null; canEdit: boolean; onMessage: (text: string) => void; schoolName?: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [testPhone, setTestPhone] = useState("");
  const attempt = useRef(0);
  const web = Platform.OS === "web";
  const { width } = useWindowDimensions();
  const wide = width >= 1100;
  const narrow = width < 640;

  const load = useCallback(async () => {
    try {
      setError("");
      setStatus(await act<Status & { ok: true }>(token, "schoolWhatsAppStatus"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load WhatsApp.");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  // Back from Meta's signup page on a phone: finish connecting with the code it sent.
  const returned = useRef(false);
  useEffect(() => {
    if (Platform.OS !== "web" || returned.current) return;
    returned.current = true;
    const result = takeRedirectResult();
    if (!result) return;
    if ("error" in result) {
      setError(result.error);
      return;
    }
    void run(`connect-${result.mode}`, async () => {
      const res = await act<{ ok: true; displayPhone: string; templatesFailed: number }>(token, "connectSchoolWhatsApp", {
        code: result.code,
        mode: result.mode,
        pageUrl: signupReturnUrl(),
      });
      return `WhatsApp ${res.displayPhone || "number"} connected.${res.templatesFailed ? " Some messages could not be sent to Meta; tap Send again." : " Messages sent to Meta for approval."}`;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(key: string, work: () => Promise<string | void>) {
    const mine = ++attempt.current;
    setBusy(key);
    setError("");
    try {
      const text = await work();
      if (mine !== attempt.current) return;
      if (text) onMessage(text);
      await load();
    } catch (e) {
      if (mine === attempt.current) setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      if (mine === attempt.current) setBusy("");
    }
  }

  /** Stop waiting for Meta's window (closed or blocked); a late answer is ignored. */
  function cancelWaiting() {
    attempt.current += 1;
    setBusy("");
  }

  if (!status) {
    return (
      <View className="items-center py-16">
        {error ? <Text className="text-sm text-red-700">{error}</Text> : <ActivityIndicator color="#059669" />}
      </View>
    );
  }
  if (!status.enabled) {
    return <Text className="py-6 text-sm text-ink-700">WhatsApp is not switched on for your school yet. Ask Anekio support.</Text>;
  }

  const { connection, templates, payment, signup } = status;
  const approved = templates.filter((t) => bestStatus(t) === "APPROVED").length;
  const templatesDone = Boolean(connection) && templates.length > 0 && approved === templates.length;
  const needsResend = templates.some((t) => !t.en && !t.hi) || templates.some((t) => bestStatus(t) === "REJECTED");
  const doneCount = [Boolean(connection), templatesDone, payment === "added"].filter(Boolean).length;
  const connecting = busy.startsWith("connect-");

  const connect = (mode: "coexistence" | "new") => {
    if (phoneBrowser()) {
      setBusy(`connect-${mode}`);
      startRedirectSignup(signup, mode);
      return;
    }
    return run(`connect-${mode}`, async () => {
      const input = await metaSignup(signup, mode);
      let res: { ok: true; displayPhone: string; templatesFailed: number };
      try {
        res = await act<{ ok: true; displayPhone: string; templatesFailed: number }>(token, "connectSchoolWhatsApp", input);
      } catch (e) {
        // Meta sometimes refuses a popup code over redirect_uri. Its signup page with our own return address always matches.
        if (e instanceof Error && /redirect_uri/i.test(e.message)) {
          startRedirectSignup(signup, mode);
          return new Promise<string>(() => {});
        }
        throw e;
      }
      return `WhatsApp ${res.displayPhone || "number"} connected.${res.templatesFailed ? " Some messages could not be sent to Meta; tap Send again." : " Messages sent to Meta for approval."}`;
    });
  };

  const header = (
    <View className="overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50">
      <View className={narrow ? "gap-3 p-4" : "flex-row items-center gap-4 p-5"}>
        <View className="flex-row items-center gap-3">
          <View className={`items-center justify-center bg-[#25D366] shadow-sm ${narrow ? "h-11 w-11 rounded-xl" : "h-14 w-14 rounded-2xl"}`}>
            <Ionicons name="logo-whatsapp" size={narrow ? 24 : 30} color="#fff" />
          </View>
          {narrow ? (
            <View className="min-w-0 flex-1">
              <Text className="text-lg font-semibold text-ink-900" numberOfLines={2}>WhatsApp</Text>
              <Text className="text-xs text-ink-700" numberOfLines={1}>{schoolName}</Text>
            </View>
          ) : null}
          {narrow ? (
            <View className="rounded-full bg-sky-100 px-2 py-0.5">
              <Text className="text-[11px] font-semibold text-sky-700">BETA</Text>
            </View>
          ) : null}
        </View>
        <View className={narrow ? "" : "min-w-0 flex-1"}>
          {narrow ? null : (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="text-xl font-semibold text-ink-900">WhatsApp for {schoolName}</Text>
              <View className="rounded-full bg-sky-100 px-2 py-0.5">
                <Text className="text-[11px] font-semibold text-sky-700">BETA</Text>
              </View>
            </View>
          )}
          <Text className={`text-sm text-ink-700 ${narrow ? "" : "mt-1"}`}>Parents get reminders, receipts and absent alerts from your school's own WhatsApp number.</Text>
        </View>
        <View className={narrow ? "flex-row items-center justify-between" : "items-end gap-1.5"}>
          {status.ready ? <Pill tone="done">Ready to send</Pill> : <Pill tone="wait">{`${doneCount} of 3 steps done`}</Pill>}
          <Pressable onPress={() => void load()} accessibilityLabel="Refresh" className="flex-row items-center gap-1 rounded-md px-2 py-1 active:opacity-70">
            <Ionicons name="refresh" size={14} color="#047857" />
            <Text className="text-xs font-medium text-emerald-700">Refresh</Text>
          </Pressable>
        </View>
      </View>
      <View className="h-1.5 bg-emerald-100">
        <View className="h-full bg-emerald-500" style={{ width: `${(doneCount / 3) * 100}%` }} />
      </View>
    </View>
  );

  const step1 = (
    <StepCard narrow={narrow} n={1} title="Connect your WhatsApp number" pill={connection ? <Pill tone="done">Connected</Pill> : <Pill tone="todo">To do</Pill>}>
      {connection ? (
        <View className="gap-3">
          <View className="flex-row items-center gap-3 rounded-lg border border-ink-200 bg-ink-50 p-3">
            <View className="h-10 w-10 items-center justify-center rounded-full bg-[#25D366]">
              <Ionicons name="logo-whatsapp" size={20} color="#fff" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold text-ink-900">{connection.displayPhone || "Number connected"}</Text>
              <Text className="text-xs text-ink-700" numberOfLines={1}>
                {connection.verifiedName ? `${connection.verifiedName} · ` : ""}
                {connection.coexistence ? "Also stays on the WhatsApp Business app" : "Sends through Anekio"}
              </Text>
            </View>
          </View>
          <View className="flex-row flex-wrap items-center gap-4">
            <Pressable onPress={() => void Linking.openURL(connection.managerUrl)} className="flex-row items-center gap-1">
              <Ionicons name="open-outline" size={14} color="#1d4ed8" />
              <Text className="text-sm font-medium text-blue-700">WhatsApp Manager</Text>
            </Pressable>
            {canEdit ? (
              <Pressable
                disabled={Boolean(busy)}
                onPress={() =>
                  run("disconnect", async () => {
                    await act(token, "disconnectSchoolWhatsApp");
                    return "WhatsApp disconnected. Anekio will not send from this number.";
                  })
                }
              >
                <Text className="text-sm font-medium text-red-700">{busy === "disconnect" ? "Disconnecting…" : "Disconnect"}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : !signup.ready ? (
        <Text className="text-sm text-ink-700">Anekio is finishing the WhatsApp setup. Please try again later.</Text>
      ) : !web ? (
        <View className="gap-3">
          <Text className="text-sm text-ink-700">Meta's connect window works on a computer. Open Anekio on a computer and come to Settings → WhatsApp.</Text>
          <Button variant="ghost" onPress={() => void Linking.openURL(`${webOrigin()}/school?tab=whatsapp`)}>
            Open on the web
          </Button>
        </View>
      ) : connecting ? (
        <View className="gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
          <View className="flex-row items-center gap-2">
            <ActivityIndicator size="small" color="#059669" />
            <Text className="flex-1 text-sm font-medium text-emerald-800">Finish the steps in Meta's window…</Text>
            <Pressable onPress={cancelWaiting}>
              <Text className="text-sm font-medium text-ink-700">Cancel</Text>
            </Pressable>
          </View>
          <Text className="text-xs text-emerald-800">No window? Allow pop-ups for this site and try again.</Text>
        </View>
      ) : (
        <View className="gap-3">
          <Text className="text-sm text-ink-700">Log in with the Facebook account that manages your school, pick your WhatsApp Business number, and confirm. About 2 minutes.</Text>
          <View className={narrow ? "gap-3" : "flex-row flex-wrap items-center gap-4"}>
            <Pressable
              disabled={!canEdit || Boolean(busy)}
              onPress={() => void connect("coexistence")}
              className={`flex-row items-center justify-center gap-2 rounded-lg bg-[#25D366] px-5 py-3 active:opacity-80 ${narrow ? "w-full" : ""}`}
              style={{ opacity: !canEdit || busy ? 0.5 : 1 }}
            >
              <Ionicons name="logo-whatsapp" size={18} color="#fff" />
              <Text className="text-sm font-semibold text-white">Connect WhatsApp</Text>
            </Pressable>
            <Pressable disabled={!canEdit || Boolean(busy)} onPress={() => void connect("new")} className={narrow ? "items-center py-1" : ""}>
              <Text className="text-sm font-medium text-blue-700">Use a new number instead</Text>
            </Pressable>
          </View>
          <View className="flex-row items-center gap-1.5">
            <Ionicons name="phone-portrait-outline" size={13} color="#3d4f66" />
            <Text className="text-xs text-ink-700">Your number keeps working on the WhatsApp Business app on your phone.</Text>
          </View>
        </View>
      )}
    </StepCard>
  );

  const step2 = (
    <StepCard
      narrow={narrow}
      n={2}
      title="Messages approved by Meta"
      pill={!connection ? <Pill tone="todo">Automatic</Pill> : templatesDone ? <Pill tone="done">All ready</Pill> : <Pill tone="wait">{`${approved} of ${templates.length} ready`}</Pill>}
    >
      {!connection ? (
        <Text className="text-sm text-ink-700">Sent to Meta for you as soon as you connect. Nothing to do.</Text>
      ) : (
        <View className="gap-3">
          {!templatesDone ? <Text className="text-sm text-ink-700">Meta usually approves within a few minutes to a day. Tap Refresh to check.</Text> : null}
          {status.templatesReachable === false ? <Text className="text-xs text-red-700">Could not reach Meta right now. Tap Refresh in a minute.</Text> : null}
          <View className="flex-row flex-wrap gap-2">
            {templates.map((t) => (
              <View key={t.name} className={`${narrow ? "w-full" : "min-w-[230px] flex-1 basis-[45%]"} flex-row items-center gap-2.5 rounded-lg border border-ink-200 bg-white px-3 py-2.5`}>
                <Ionicons name={TEMPLATE_ICON[t.name] || "chatbubble-outline"} size={16} color="#3d4f66" />
                <Text className="min-w-0 flex-1 text-sm text-ink-900" numberOfLines={1}>{t.label}</Text>
                {templatePill(bestStatus(t))}
              </View>
            ))}
          </View>
          {needsResend && canEdit ? (
            <Pressable
              disabled={Boolean(busy)}
              onPress={() =>
                run("resend", async () => {
                  const res = await act<{ ok: true; sent: number; failed: number }>(token, "resubmitSchoolWhatsAppTemplates");
                  return res.failed ? `${res.sent} sent to Meta, ${res.failed} failed.` : "Sent to Meta for approval.";
                })
              }
              className="flex-row items-center gap-1 self-start"
            >
              <Ionicons name="paper-plane-outline" size={14} color="#1d4ed8" />
              <Text className="text-sm font-medium text-blue-700">{busy === "resend" ? "Sending…" : "Send the missing ones again"}</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </StepCard>
  );

  const step3 = (
    <StepCard
      narrow={narrow}
      n={3}
      title="Add a payment method in Meta"
      pill={payment === "added" ? <Pill tone="done">Added</Pill> : !connection ? <Pill tone="todo">After connecting</Pill> : payment === "missing" ? <Pill tone="bad">Needed</Pill> : <Pill tone="wait">Check</Pill>}
    >
      {payment === "added" ? (
        <Text className="text-sm text-ink-700">Done. Meta bills your school directly, about ₹0.12 per message.</Text>
      ) : !connection ? (
        <Text className="text-sm text-ink-700">Meta bills your school directly, about ₹0.12 per message. You add a card or UPI in Meta after connecting.</Text>
      ) : (
        <View className="gap-3">
          <Text className="text-sm text-ink-700">
            {payment === "missing" ? "Messages can't go out until Meta has a card or UPI on your WhatsApp account." : "Make sure a card or UPI is added on your WhatsApp account."} About ₹0.12 per message, billed by Meta.
          </Text>
          <View className="flex-row flex-wrap items-center gap-3">
            <Button onPress={() => void Linking.openURL(connection.paymentUrl)}>Add payment method</Button>
            <Pressable onPress={() => void load()}>
              <Text className="text-sm font-medium text-blue-700">I've added it</Text>
            </Pressable>
          </View>
        </View>
      )}
    </StepCard>
  );

  const side = (
    <View className="gap-4">
      <View className="rounded-xl border border-ink-200 bg-white p-4">
        <Text className="text-xs font-semibold uppercase tracking-wide text-ink-500">What parents get</Text>
        <View className="mt-3">
          <ParentPreview school={schoolName} from={connection?.displayPhone || "Your school's WhatsApp number"} />
        </View>
        <View className="mt-4 gap-3">
          {SENDS.map((row) => (
            <View key={row.title} className="flex-row gap-3">
              <View className="h-8 w-8 items-center justify-center rounded-lg bg-emerald-50">
                <Ionicons name={row.icon} size={16} color="#047857" />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-semibold text-ink-900">{row.title}</Text>
                <Text className="text-xs text-ink-700">{row.when}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      {connection ? (
        <View className="gap-3 rounded-xl border border-ink-200 bg-white p-4">
          <View>
            <Text className="text-base font-semibold text-ink-900">Send a test</Text>
            <Text className="mt-0.5 text-xs text-ink-700">A sample fee reminder goes to this phone from your school's number.</Text>
          </View>
          <Input value={testPhone} onChangeText={setTestPhone} placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={14} />
          <Button
            disabled={!canEdit || Boolean(busy) || testPhone.replace(/\D/g, "").length < 10}
            onPress={() =>
              run("test", async () => {
                const res = await act<{ ok: true; from: string }>(token, "testSchoolWhatsApp", { phone: testPhone });
                return `Test sent from ${res.from || "your number"}. Check WhatsApp on that phone.`;
              })
            }
          >
            {busy === "test" ? "Sending…" : "Send test"}
          </Button>
        </View>
      ) : null}
    </View>
  );

  return (
    <View className="gap-4">
      {header}
      {error ? (
        <View className="flex-row items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3">
          <Ionicons name="alert-circle" size={16} color="#b91c1c" />
          <Text className="flex-1 text-sm text-red-800">{error}</Text>
        </View>
      ) : null}
      <View className={wide ? "flex-row items-start gap-4" : "gap-4"}>
        <View className={wide ? "min-w-0 flex-[3] gap-3" : "gap-3"}>
          {step1}
          {step2}
          {step3}
        </View>
        <View className={wide ? "min-w-0 flex-[2]" : ""}>{side}</View>
      </View>
    </View>
  );
}
