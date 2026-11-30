import { NativeModules, Platform } from "react-native";
import Constants from "expo-constants";
import { appVersionHeaders, markUpdateRequired } from "./app-version";

function isLoopback(url: string) {
  return /localhost|127\.0\.0\.1|10\.0\.2\.2/.test(url);
}

function metroOrigin() {
  const scriptURL = NativeModules.SourceCode?.scriptURL as string | undefined;
  const fromScript = scriptURL?.match(/^(https?:\/\/[^/]+)/)?.[1];
  if (fromScript && !isLoopback(fromScript)) return fromScript.replace(/\/$/, "");
  const dbg = Constants.expoGoConfig?.debuggerHost || Constants.expoConfig?.hostUri || "";
  const hostPort = dbg.replace(/^https?:\/\//, "").split("/")[0];
  if (hostPort && !isLoopback(hostPort)) return `http://${hostPort}`;
  return null;
}

function envApiUrl() {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, "") || "";
  if (!fromEnv) return "";
  if (isLoopback(fromEnv)) return fromEnv.replace(/:3000$/, ":8081").replace(/:4000$/, ":8081");
  return fromEnv;
}

export function apiBase() {
  const fromEnv = envApiUrl();
  if (Platform.OS === "web") {
    // Same-origin on Vercel (and local Metro). Do not use a laptop LAN IP from mobile/.env.
    if (typeof window !== "undefined" && window.location?.origin) return window.location.origin;
    return fromEnv || "http://localhost:8081";
  }
  const origin = metroOrigin();
  if (origin) return origin;
  if (fromEnv) return fromEnv;
  return "http://localhost:8081";
}

export type NavItem = { key: string; label: string; permission: string | null };

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  roleName: string;
  portal: "OFFICE" | "TEACHER" | "PARENT" | "STUDENT";
  permissions: string[];
  /** Apps this login can open, e.g. ["TEACHER", "PARENT"] for a teacher who is also a parent. */
  hats?: ("OFFICE" | "TEACHER" | "PARENT" | "STUDENT")[];
  /** Present when an Anekio admin is signed in as this user (support login). */
  support?: { adminEmail: string; expiresAt: string };
  /** The server wants this staff phone's one-time device report (brand, model, NFC). */
  deviceCheck?: boolean;
};

export type ChildCard = {
  id: string;
  name: string;
  classLabel: string;
  rollNumber?: number | null;
  admissionNo?: string;
  attendancePct: number;
  avgPct: number;
  interests: string[];
};

export type HomePayload =
  | {
      kind: "PARENT";
      school: string;
      kicker: string;
      title: string;
      lede: string;
      children: { id: string; name: string; classLabel: string; rollNumber?: number | null; admissionNo?: string }[];
      child: ChildCard | null;
    }
  | {
      kind: "STUDENT";
      school: string;
      kicker: string;
      title: string;
      lede: string;
      child: ChildCard | null;
    }
  | {
      kind: "TEACHER";
      school: string;
      kicker: string;
      title: string;
      lede: string;
      classLabels: string[];
      classTeacher: boolean;
      markedToday: boolean;
    }
  | {
      kind: "OFFICE";
      school: string;
      kicker: string;
      title: string;
      lede: string;
      name: string;
    };

export type Notice = {
  id: string;
  title: string;
  body: string;
  kind?: string;
  eventKey?: string;
  priority?: string;
  createdAt: string;
  author: string;
  studentId?: string | null;
  audiences?: string[];
  classes: { id: string; label: string }[];
};

async function parse(res: Response) {
  const text = await res.text();
  let data: { error?: string } = {};
  try {
    data = text ? (JSON.parse(text) as { error?: string }) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    if (res.status === 426) {
      const info = data as { error?: string; storeUrl?: string };
      markUpdateRequired(info.error, info.storeUrl);
    }
    throw new Error(data.error || `Request failed (${res.status}).`);
  }
  return data;
}

export function webOrigin() {
  const base = apiBase();
  if (isLoopback(base)) return base.replace(/:8081$/, ":4000");
  return base;
}

export function payHref(shareToken: string) {
  return `${webOrigin()}/pay/${shareToken}`;
}

export async function api<T>(path: string, token: string | null, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  for (const [key, value] of Object.entries(appVersionHeaders())) headers.set(key, value);
  const url = `${apiBase()}/api/v1${path}`;
  console.log("[anekio]", init?.method || "GET", url);
  const method = String(init?.method || "GET").toUpperCase();
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch {
    // A dropped mobile connection often comes back in a moment. Retry reads only: a repeated
    // POST (collect fee, save marks) could be applied twice if the first one did reach the server.
    if (method !== "GET") throw new Error(networkErrorMessage(url));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      res = await fetch(url, { ...init, headers });
    } catch {
      throw new Error(networkErrorMessage(url));
    }
  }
  return parse(res) as Promise<T>;
}

/** What to say when the request never got an answer. Local dev servers (http://) get the setup hint. */
export function networkErrorMessage(url: string) {
  if (/^http:\/\//i.test(url)) return `Can't reach ${url}. Same Wi-Fi as the computer, keep npm run api on.`;
  return "No internet connection. Check your mobile data or Wi-Fi and try again.";
}
