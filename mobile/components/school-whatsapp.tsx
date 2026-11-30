import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { act } from "../lib/mutate";
import { webOrigin } from "../lib/api";
import { Badge, Button, Input } from "./ui";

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
    return { code, wabaId: session.waba_id || "", phoneNumberId: session.phone_number_id || "", businessId: session.business_id || "", mode };
  } finally {
    window.removeEventListener("message", onMessage);
  }
}

function templateBadge(status: string) {
  if (status === "APPROVED") return <Badge tone="leaf">Ready</Badge>;
  if (status === "REJECTED") return <Badge tone="danger">Rejected</Badge>;
  if (status === "PAUSED" || status === "DISABLED") return <Badge tone="danger">Paused</Badge>;
  if (status) return <Badge tone="warn">In review</Badge>;
  return <Badge tone="ink">Not sent</Badge>;
}

function bestStatus(t: { en: string; hi: string }) {
  if (t.en === "APPROVED" || t.hi === "APPROVED") return "APPROVED";
  return t.en || t.hi;
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <View className="flex-row gap-3 border-t border-ink-100 py-4">
      <View className={`h-7 w-7 items-center justify-center rounded-full ${done ? "bg-leaf-500" : "bg-ink-100"}`}>
        {done ? <Ionicons name="checkmark" size={16} color="#fff" /> : <Text className="text-xs font-semibold text-ink-700">{n}</Text>}
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-base font-semibold text-ink-900">{title}</Text>
        <View className="mt-1">{children}</View>
      </View>
    </View>
  );
}

export function SchoolWhatsAppCard({ token, canEdit, onMessage }: { token: string | null; canEdit: boolean; onMessage: (text: string) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [testPhone, setTestPhone] = useState("");
  const web = Platform.OS === "web";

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

  async function run(key: string, work: () => Promise<string | void>) {
    setBusy(key);
    setError("");
    try {
      const text = await work();
      if (text) onMessage(text);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy("");
    }
  }

  if (!status) {
    return (
      <View className="items-center py-10">
        {error ? <Text className="text-sm text-red-700">{error}</Text> : <ActivityIndicator />}
      </View>
    );
  }
  if (!status.enabled) {
    return <Text className="py-6 text-sm text-ink-700">WhatsApp is not switched on for your school yet. Ask Anekio support.</Text>;
  }

  const { connection, templates, payment, signup } = status;
  const approved = templates.filter((t) => bestStatus(t) === "APPROVED").length;
  const needsResend = templates.some((t) => !t.en && !t.hi) || templates.some((t) => bestStatus(t) === "REJECTED");

  const connect = (mode: "coexistence" | "new") =>
    run(`connect-${mode}`, async () => {
      const input = await metaSignup(signup, mode);
      const res = await act<{ ok: true; displayPhone: string; templatesFailed: number }>(token, "connectSchoolWhatsApp", input);
      return `WhatsApp ${res.displayPhone || "number"} connected.${res.templatesFailed ? " Some messages could not be sent to Meta; tap Send again." : " Messages sent to Meta for approval."}`;
    });

  return (
    <View>
      <View className="flex-row items-start gap-3 pb-4">
        <View className="h-10 w-10 items-center justify-center rounded-lg bg-[#25D366]">
          <Ionicons name="logo-whatsapp" size={22} color="#fff" />
        </View>
        <View className="min-w-0 flex-1">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="text-lg font-semibold text-ink-900">WhatsApp</Text>
            <Badge tone="sky">Beta</Badge>
            {status.ready ? <Badge tone="leaf">Ready to send</Badge> : null}
          </View>
          <Text className="mt-1 text-sm text-ink-700">
            Fee reminders, pay links, receipts and absent alerts go to parents from your school's own WhatsApp number.
          </Text>
        </View>
        <Pressable onPress={() => void load()} accessibilityLabel="Refresh" className="p-2">
          <Ionicons name="refresh" size={18} color="#3d4f66" />
        </Pressable>
      </View>

      {error ? <Text className="mb-3 rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</Text> : null}

      <Step n={1} done={Boolean(connection)} title="Connect your WhatsApp number">
        {connection ? (
          <View className="gap-2">
            <Text className="text-sm text-ink-800">
              {connection.displayPhone || "Number connected"}
              {connection.verifiedName ? ` · ${connection.verifiedName}` : ""}
            </Text>
            <Text className="text-xs text-ink-700">
              {connection.coexistence ? "Your number also stays on the WhatsApp Business app on your phone." : "This number now sends through Anekio."}
            </Text>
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
                <Text className="text-sm font-medium text-red-700">Disconnect</Text>
              </Pressable>
            ) : null}
          </View>
        ) : !signup.ready ? (
          <Text className="text-sm text-ink-700">Anekio is finishing the WhatsApp setup. Please try again later.</Text>
        ) : !web ? (
          <View className="gap-2">
            <Text className="text-sm text-ink-700">Connecting opens Meta's window, which works on a computer. Open Anekio on a computer and come to Settings → WhatsApp.</Text>
            <Button variant="ghost" onPress={() => void Linking.openURL(`${webOrigin()}/school?tab=whatsapp`)}>
              Open on the web
            </Button>
          </View>
        ) : (
          <View className="gap-2">
            <Text className="text-sm text-ink-700">
              Log in with the Facebook account that manages your school, pick your WhatsApp Business number, and confirm. Takes about 2 minutes.
            </Text>
            <View className="flex-row flex-wrap items-center gap-3">
              <Button disabled={!canEdit || Boolean(busy)} onPress={() => void connect("coexistence")}>
                {busy === "connect-coexistence" ? "Connecting…" : "Connect WhatsApp"}
              </Button>
              <Pressable disabled={!canEdit || Boolean(busy)} onPress={() => void connect("new")}>
                <Text className="text-sm font-medium text-blue-700">{busy === "connect-new" ? "Connecting…" : "Use a new number instead"}</Text>
              </Pressable>
            </View>
            <Text className="text-xs text-ink-700">Your number keeps working on the WhatsApp Business app on your phone.</Text>
          </View>
        )}
      </Step>

      <Step n={2} done={Boolean(connection) && approved === templates.length && templates.length > 0} title="Message formats approved by Meta">
        {!connection ? (
          <Text className="text-sm text-ink-700">Sent to Meta automatically when you connect. Nothing to do.</Text>
        ) : (
          <View className="gap-2">
            <Text className="text-sm text-ink-700">
              {approved === templates.length ? "All messages are ready." : `${approved} of ${templates.length} ready. Meta usually approves within a few minutes to a day.`}
            </Text>
            {status.templatesReachable === false ? <Text className="text-xs text-red-700">Could not reach Meta right now. Tap refresh in a minute.</Text> : null}
            <View className="overflow-hidden rounded-md border border-ink-200">
              {templates.map((t, i) => (
                <View key={t.name} className={`flex-row items-center justify-between px-3 py-2 ${i ? "border-t border-ink-100" : ""}`}>
                  <Text className="text-sm text-ink-900">{t.label}</Text>
                  {templateBadge(bestStatus(t))}
                </View>
              ))}
            </View>
            {needsResend && canEdit ? (
              <Button
                variant="ghost"
                disabled={Boolean(busy)}
                onPress={() =>
                  run("resend", async () => {
                    const res = await act<{ ok: true; sent: number; failed: number }>(token, "resubmitSchoolWhatsAppTemplates");
                    return res.failed ? `${res.sent} sent to Meta, ${res.failed} failed.` : "Sent to Meta for approval.";
                  })
                }
              >
                {busy === "resend" ? "Sending…" : "Send again"}
              </Button>
            ) : null}
          </View>
        )}
      </Step>

      <Step n={3} done={payment === "added"} title="Add a payment method in Meta">
        {!connection ? (
          <Text className="text-sm text-ink-700">Meta bills your school directly, about ₹0.12 per message. You add your card in Meta after connecting.</Text>
        ) : payment === "added" ? (
          <Text className="text-sm text-ink-700">Payment method added. Meta bills your school about ₹0.12 per message.</Text>
        ) : (
          <View className="gap-2">
            <Text className="text-sm text-ink-700">
              {payment === "missing"
                ? "Meta needs a card or UPI on your WhatsApp account before messages can go out. About ₹0.12 per message, billed by Meta."
                : "Check that a payment method is added in Meta. About ₹0.12 per message, billed by Meta."}
            </Text>
            <View className="flex-row flex-wrap gap-3">
              <Button onPress={() => void Linking.openURL(connection.paymentUrl)}>Add payment method</Button>
              <Button variant="ghost" onPress={() => void load()}>
                I've added it
              </Button>
            </View>
          </View>
        )}
      </Step>

      {connection ? (
        <View className="gap-2 border-t border-ink-100 py-4">
          <Text className="text-base font-semibold text-ink-900">Send a test</Text>
          <Text className="text-sm text-ink-700">A sample fee reminder goes to this number from your school's WhatsApp.</Text>
          <View className="flex-row flex-wrap items-center gap-3">
            <Input className="min-w-[200px] flex-1" value={testPhone} onChangeText={setTestPhone} placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={14} />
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
          <Pressable onPress={() => void Linking.openURL(connection.managerUrl)}>
            <Text className="mt-1 text-sm font-medium text-blue-700">Open WhatsApp Manager</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
