import { prisma } from "./prisma";
import { googleAdminAuthConfigured, localAdminLoginAvailable, type SaasAdminSession } from "./saas-admin-auth";
import { PIPELINE_STAGES, firstName, greetingFor, isCustomerOrg } from "./saas-crm";
import { getSaasEmailSettings, listSaasEmailDeliveryLogs, renderSaasEmailTemplate, type SaasEmailDeliveryLogRow } from "./saas-email";
import { getSitePricing, listCoupons, listPlans } from "./saas-pricing";
import { addonLineLabel, addonsTotal, listAddons, parseAddons } from "./saas-addons";
import { RENEWAL_GRACE_DAYS } from "./anekio-site";
import { activeStudents, onFreeTrial, paidSeats, SEAT_STEP, seatSlab } from "./seats";
import { couponLabel, couponProblem, monthsForCycle, quotePrice, validityLabel } from "./saas-quote";
import { getAppVersionRules } from "./app-version";
import { istDay, usageSummary } from "./usage";
import { CALL_OUTCOMES, HEALTH_SKIP_KINDS, healthOverview, schoolHealthDetail, type CallItem, type FixItem, type HealthScore, type HealthSkip, type SchoolHealth } from "./saas-health";
import QRCode from "qrcode";
import { recentSupportSessions, supportUsersForOrg } from "./support-session";
import { listWhatsAppConnections, listWhatsAppTemplates, recentWhatsAppEvents, whatsAppStats, whatsappCloudConfig } from "./whatsapp-cloud";
import { ORG_FEATURES, parseOrgFeatures } from "./org-features";
import { listPartnerApplications, PARTNER_ROLES, PARTNER_STATUSES } from "./partner-program";
function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function money(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);
}

function dateLabel(value: Date | string | null | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(value));
}

function dateInput(value: Date | string | null | undefined) {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

function dateTimeLabel(value: Date | string | null | undefined) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}

function statusTone(status: string) {
  if (["ACTIVE", "PAID", "ISSUED", "WON", "COMPLETE", "DONE", "SENT"].includes(status)) return "positive";
  if (["OVERDUE", "FAILED", "CANCELLED", "VOID", "LOST", "BLOCKED"].includes(status)) return "danger";
  if (["TRIAL", "PARTIALLY_PAID", "PAUSED", "PAYMENT", "IN_PROGRESS", "NOT_STARTED", "PENDING", "SKIPPED", "KEY REQUIRED", "DISABLED"].includes(status)) return "warning";
  return "neutral";
}

function activityIcon(action: string) {
  if (action.includes("PAYMENT")) return "💳";
  if (action.includes("SUBSCRIPTION") || action.includes("ONBOARDING")) return "🚀";
  if (action.includes("ORGANISATION") || action.includes("LEAD")) return "🏫";
  if (action.includes("DEMO")) return "🎥";
  if (action.includes("FOLLOW")) return "🔔";
  if (action.includes("NOTE") || action.includes("PROPOSAL")) return "📧";
  if (action.includes("SUPPORT")) return "🎫";
  return "•";
}

function baseUrl(basePath: string, params: Record<string, string> = {}) {
  const url = new URL(basePath || "/", "http://admin.local");
  for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
  return `${url.pathname}${url.search}`;
}

function badge(status: string) {
  return `<span class="badge ${statusTone(status)}">${escapeHtml(status.replaceAll("_", " "))}</span>`;
}

function csrfField(session: SaasAdminSession) {
  return `<input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">`;
}

function navKey(view: string) {
  if (["lead", "new-lead"].includes(view)) return "leads";
  if (["org", "edit-org", "new-org"].includes(view)) return "organisations";
  if (["new-invoice", "invoice"].includes(view)) return "invoices";
  if (view === "email") return "settings";
  return view;
}

function icon(name: string) {
  const icons: Record<string, string> = {
    dashboard: "⌂",
    leads: "👥",
    demos: "📅",
    partners: "🤝",
    deals: "🤝",
    organisations: "🏫",
    subscriptions: "💳",
    invoices: "🧾",
    payments: "₹",
    pricing: "🏷",
    "payment-links": "🔗",
    onboarding: "🚀",
    followups: "🔔",
    health: "❤",
    support: "🎫",
    "app-version": "📱",
    usage: "📈",
    whatsapp: "💬",
    settings: "⚙",
  };
  return icons[name] || "•";
}

function adminDocument(input: { title: string; basePath: string; session: SaasAdminSession; view: string; body: string; flash?: string; error?: string }) {
  const groups: { label: string; items: [string, string][] }[] = [
    { label: "", items: [["dashboard", "Dashboard"]] },
    { label: "CRM", items: [["leads", "Leads"], ["demos", "Demos"], ["deals", "Deals"], ["partners", "Partners"]] },
    { label: "Customers", items: [["organisations", "Organisations"], ["subscriptions", "Subscriptions"]] },
    { label: "Billing", items: [["invoices", "Invoices"], ["payments", "Payments"], ["pricing", "Pricing"], ["payment-links", "Payment links"]] },
    { label: "Operations", items: [["health", "Health"], ["onboarding", "Onboarding"], ["followups", "Follow-ups"], ["usage", "Usage"], ["support", "Support"], ["app-version", "App version"]] },
    { label: "", items: [["whatsapp", "WhatsApp"], ["settings", "Settings"]] },
  ];
  const mobile: [string, string][] = [
    ["dashboard", "Home"],
    ["leads", "Leads"],
    ["organisations", "Schools"],
    ["health", "Health"],
    ["followups", "Follow"],
  ];
  const link = (view: string) => baseUrl(input.basePath, view === "dashboard" ? {} : { view });
  const active = navKey(input.view);
  const navHtml = groups
    .map((group) => {
      const items = group.items
        .map(([key, label]) => `<a class="${active === key ? "active" : ""}" href="${link(key)}"><span class="nav-icon">${icon(key)}</span>${label}</a>`)
        .join("");
      return `${group.label ? `<div class="nav-label">${group.label}</div>` : ""}<div class="nav">${items}</div>`;
    })
    .join("");
  return `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.ico"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(input.title)} · Anekio Admin</title><style>
  :root{--bg:#f5f7fb;--panel:#fff;--ink:#172033;--muted:#697386;--line:#e5e9f0;--brand:#4f46e5;--brand2:#7c3aed;--green:#067647;--greenbg:#ecfdf3;--amber:#b54708;--amberbg:#fffaeb;--red:#b42318;--redbg:#fef3f2;--nav:#111827;--shadow:0 12px 30px rgba(17,24,39,.06)}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px}a{color:inherit;text-decoration:none}button,input,select,textarea{font:inherit}.layout{min-height:100vh;display:grid;grid-template-columns:248px 1fr}.sidebar{position:sticky;top:0;height:100vh;background:var(--nav);color:#d1d5db;padding:24px 16px;display:flex;flex-direction:column;overflow:auto}.brand{display:flex;align-items:center;gap:11px;color:#fff;font-size:18px;font-weight:800;padding:0 10px 18px}.mark{width:34px;height:34px;display:grid;place-items:center;border-radius:10px;background:linear-gradient(135deg,var(--brand),var(--brand2));font-weight:900}.nav{display:grid;gap:4px;margin-bottom:8px}.nav-label{padding:12px 12px 6px;font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#9ca3af;font-weight:800}.nav a{display:flex;align-items:center;gap:11px;padding:10px 12px;border-radius:9px;font-weight:650}.nav a:hover,.nav a.active{background:#293244;color:#fff}.nav-icon{width:20px;text-align:center}.user{margin-top:auto;padding:14px 10px 0;border-top:1px solid #2d3748}.user b{display:block;color:#fff;font-size:13px}.user span{display:block;font-size:12px;overflow:hidden;text-overflow:ellipsis}.user a{display:inline-block;margin-top:10px;color:#c7d2fe;font-weight:700}.main{min-width:0}.topbar{height:66px;background:#fff;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;padding:0 32px;position:sticky;top:0;z-index:5}.topbar .mobile-brand{display:none;font-weight:800}.search{width:min(420px,50vw);position:relative}.search input{width:100%;background:#f8fafc;border:1px solid var(--line);border-radius:9px;padding:10px 12px}.content{width:min(1320px,100%);padding:30px 32px 60px}.page-head{display:flex;justify-content:space-between;gap:18px;align-items:flex-start;margin-bottom:24px}.page-head h1{margin:0;font-size:28px;letter-spacing:-.025em}.page-head p{margin:7px 0 0;color:var(--muted)}.hello{margin:0 0 22px}.hello h1{margin:0;font-size:28px}.btn{border:1px solid #d0d5dd;background:#fff;border-radius:9px;padding:10px 14px;font-weight:750;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:7px}.btn:hover{background:#f8fafc}.btn.primary{background:var(--brand);border-color:var(--brand);color:#fff}.btn.danger{color:var(--red)}.grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}.metric,.panel{background:var(--panel);border:1px solid var(--line);border-radius:13px;box-shadow:var(--shadow)}.metric{padding:18px}.metric span{display:block;color:var(--muted);font-size:12px;font-weight:700}.metric strong{display:block;font-size:26px;margin-top:8px;letter-spacing:-.03em}.panel{margin-top:18px;overflow:hidden}.panel-head{padding:17px 19px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center}.panel-head h2{margin:0;font-size:16px}.panel-body{padding:19px}.split{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(280px,.7fr);gap:18px}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse}th{padding:11px 14px;text-align:left;color:var(--muted);background:#f9fafb;font-size:11px;text-transform:uppercase;letter-spacing:.05em}td{padding:14px;border-top:1px solid var(--line);vertical-align:middle}tbody tr:hover{background:#fafbff}.num{text-align:right;font-variant-numeric:tabular-nums}.muted{color:var(--muted)}.small{font-size:12px}.badge{display:inline-flex;border-radius:999px;padding:4px 8px;font-size:11px;font-weight:800;background:#f2f4f7;color:#475467}.badge.positive{color:var(--green);background:var(--greenbg)}.badge.warning{color:var(--amber);background:var(--amberbg)}.badge.danger{color:var(--red);background:var(--redbg)}.flash{border-radius:10px;padding:12px 14px;margin-bottom:18px;font-weight:650}.flash.ok{background:var(--greenbg);color:var(--green);border:1px solid #abefc6}.flash.error{background:var(--redbg);color:var(--red);border:1px solid #fecdca}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.field{display:grid;gap:6px}.field.full{grid-column:1/-1}.field label{font-size:12px;font-weight:750;color:#344054}.field input,.field select,.field textarea{width:100%;border:1px solid #d0d5dd;border-radius:9px;background:#fff;padding:10px 11px;color:var(--ink);outline:none}.field input:focus,.field select:focus,.field textarea:focus{border-color:var(--brand);box-shadow:0 0 0 3px #e0e7ff}.field textarea{min-height:92px;resize:vertical}.form-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:18px}.detail-head{background:linear-gradient(135deg,#fff,#f7f7ff);border:1px solid var(--line);border-radius:14px;padding:22px;display:flex;justify-content:space-between;gap:18px}.detail-head h1{margin:4px 0 8px}.detail-stats{display:flex;gap:24px;align-items:center}.detail-stats span{display:block;color:var(--muted);font-size:11px}.detail-stats strong{font-size:18px}.empty{padding:40px 20px;text-align:center;color:var(--muted)}.empty strong{display:block;color:var(--ink);font-size:16px;margin-bottom:6px}.actions{display:flex;gap:8px;flex-wrap:wrap}.stack{display:grid;gap:10px}.activity{padding:0;margin:0;list-style:none}.activity li{padding:12px 0;border-bottom:1px solid var(--line)}.activity li:last-child{border:0}.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:16px 0}.tabs a{padding:8px 12px;border-radius:999px;border:1px solid var(--line);background:#fff;font-weight:700;font-size:13px}.tabs a.active{background:#eef2ff;border-color:#c7d2fe;color:#3730a3}.pipeline{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}.pipe{text-align:center;padding:12px 8px;border:1px solid var(--line);border-radius:12px;background:#fff}.pipe strong{display:block;font-size:22px}.pipe span{color:var(--muted);font-size:11px;font-weight:700}.kanban{display:grid;grid-template-columns:repeat(6,minmax(180px,1fr));gap:12px;overflow:auto;padding:16px}.kanban-col{background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px;min-height:180px}.kanban-col h3{margin:0 0 10px;font-size:12px}.card-mini{background:#fff;border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:8px}.progress{height:10px;background:#eef2ff;border-radius:999px;overflow:hidden}.progress b{display:block;height:100%;background:linear-gradient(90deg,var(--brand),var(--brand2))}.check{display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}.stepper{display:grid;gap:0}.stepper div{padding:8px 0 8px 18px;border-left:2px solid #e5e7eb;position:relative}.stepper div:before{content:"";position:absolute;left:-5px;top:14px;width:8px;height:8px;border-radius:50%;background:#c7d2fe}.stepper .on:before{background:var(--brand)}.due-hot{color:var(--red);font-weight:800}.due-soon{color:var(--amber);font-weight:800}.mobile-nav{display:none}.print-only{display:none}@media(max-width:980px){.grid4,.pipeline{grid-template-columns:repeat(2,1fr)}.split{grid-template-columns:1fr}.layout{grid-template-columns:210px 1fr}.content{padding:24px 20px}.topbar{padding:0 20px}}@media(max-width:720px){.layout{display:block}.sidebar{display:none}.topbar{height:58px;padding:0 16px}.topbar .mobile-brand{display:block}.search{width:62%}.content{padding:20px 14px 82px}.grid4{grid-template-columns:1fr 1fr;gap:10px}.metric{padding:14px}.metric strong{font-size:21px}.page-head,.detail-head{display:grid}.page-head h1{font-size:24px}.detail-stats{display:grid;grid-template-columns:repeat(2,1fr)}.form-grid{grid-template-columns:1fr}.field.full{grid-column:auto}.panel{border-radius:11px}.mobile-nav{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;z-index:9;bottom:0;left:0;right:0;background:#fff;border-top:1px solid var(--line);padding:7px 4px env(safe-area-inset-bottom)}.mobile-nav a{font-size:10px;text-align:center;color:var(--muted)}.mobile-nav span{display:block;font-size:18px;color:var(--ink)}}@media(max-width:430px){.grid4{grid-template-columns:1fr}.search{width:58%}.table-wrap{margin:0 -19px}th,td{padding:12px 10px}}
  </style></head><body><div class="layout"><aside class="sidebar"><div class="brand"><span class="mark">A</span><span>Anekio Admin</span></div>${navHtml}<div class="user"><b>Internal operator</b><span>${escapeHtml(input.session.email)}</span><a href="${input.basePath}/logout">Sign out</a></div></aside><main class="main"><header class="topbar"><span class="mobile-brand">Anekio</span><form class="search" method="get" action="${input.basePath || "/"}"><input type="hidden" name="view" value="${active === "leads" ? "leads" : "organisations"}"><input name="q" placeholder="Search organisations…" aria-label="Search organisations"></form><span class="muted small">Internal · secure</span></header><div class="content">${input.flash ? `<div class="flash ok">${escapeHtml(input.flash)}</div>` : ""}${input.error ? `<div class="flash error">${escapeHtml(input.error)}</div>` : ""}${input.body}</div></main></div><nav class="mobile-nav">${mobile.map(([key, label]) => `<a href="${link(key)}"><span>${icon(key)}</span>${label}</a>`).join("")}</nav></body></html>`;
}

function pageHead(title: string, description: string, action = "") {
  return `<div class="page-head"><div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div>${action}</div>`;
}

function empty(title: string, body: string, action = "") {
  return `<div class="empty"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(body)}</p>${action}</div>`;
}

/* ---------- Health: who to call today ---------- */

const HEALTH_CSS = `<style>
.h-wrap{display:grid;gap:18px}
.h-top{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.h-top h1{margin:0;font-size:28px;letter-spacing:-.025em}.h-top p{margin:6px 0 0;color:var(--muted)}
.h-date{font-size:12px;font-weight:700;color:var(--muted);background:#fff;border:1px solid var(--line);border-radius:999px;padding:6px 12px}
.h-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.h-kpi{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px 16px;display:flex;align-items:center;gap:12px}
.h-kpi i{font-style:normal;width:38px;height:38px;border-radius:11px;display:grid;place-items:center;font-size:18px;background:#f2f4f7}
.h-kpi.red i{background:var(--redbg)}.h-kpi.amber i{background:var(--amberbg)}.h-kpi.green i{background:var(--greenbg)}
.h-kpi b{display:block;font-size:22px;letter-spacing:-.02em;line-height:1.1}.h-kpi span{font-size:12px;color:var(--muted);font-weight:650}
.h-sec{display:flex;align-items:center;justify-content:space-between;margin:6px 2px -6px}.h-sec h2{margin:0;font-size:15px}.h-sec span{font-size:12px;color:var(--muted)}
.h-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.h-card{display:grid;gap:12px;background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;transition:box-shadow .15s,transform .15s}
.h-card:hover{box-shadow:var(--shadow);transform:translateY(-1px)}
.h-card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.h-card-head strong{font-size:15px;line-height:1.3}
.h-meter{display:grid;gap:5px}.h-meter-row{display:flex;justify-content:space-between;font-size:12px;color:var(--muted)}.h-meter-row b{color:var(--ink);font-weight:750}
.h-track{height:6px;background:#eef0f4;border-radius:99px;overflow:hidden}.h-track b{display:block;height:100%;border-radius:99px;background:var(--green)}
.h-track b.mid{background:#f79009}.h-track b.low{background:var(--red)}
.h-notes{display:flex;flex-wrap:wrap;gap:6px}
.h-note{font-size:11.5px;font-weight:650;color:#475467;background:#f2f4f7;border-radius:7px;padding:3px 8px}
.h-card-foot{display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--line);padding-top:10px;font-size:12px;font-weight:750}
.h-card-foot span{color:var(--muted);font-weight:600}
.h-pill{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:4px 10px;font-size:11.5px;font-weight:800;white-space:nowrap}
.h-pill:before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.h-pill.red{color:var(--red);background:var(--redbg)}.h-pill.amber{color:var(--amber);background:var(--amberbg)}.h-pill.green{color:var(--green);background:var(--greenbg)}.h-pill.gray{color:#475467;background:#f2f4f7}
.h-panel{background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.h-panel-head{display:flex;justify-content:space-between;align-items:center;padding:14px 18px;border-bottom:1px solid var(--line)}
.h-panel-head h2{margin:0;font-size:15px}.h-count{font-size:12px;font-weight:800;color:var(--muted);background:#f2f4f7;border-radius:999px;padding:3px 9px}
.h-call{display:grid;grid-template-columns:auto 1fr auto;gap:14px;padding:16px 18px;border-top:1px solid var(--line);align-items:start}
.h-call:first-of-type{border-top:0}.h-call.done{opacity:.72}
.h-av{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;font-weight:800;font-size:14px;color:#fff;background:#98a2b3}
.h-av.red{background:linear-gradient(135deg,#f04438,#d92d20)}.h-av.amber{background:linear-gradient(135deg,#fdb022,#f79009)}.h-av.done{background:#d0d5dd}
.h-who{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.h-who strong{font-size:15px}
.h-meta{font-size:12.5px;color:var(--muted);margin-top:2px}
.h-probs{display:grid;gap:5px;margin:9px 0 0;padding:0;list-style:none}
.h-probs li{display:flex;gap:8px;font-size:13.5px;line-height:1.4}.h-probs li:before{content:"";flex:none;width:6px;height:6px;border-radius:50%;margin-top:7px;background:var(--red)}
.h-call.amber .h-probs li:before{background:#f79009}.h-call.done .h-probs li:before{background:#98a2b3}
.h-say{margin-top:9px;font-size:12.5px;color:#475467;background:#f8fafc;border-left:3px solid #c7d2fe;border-radius:0 8px 8px 0;padding:7px 10px}
.h-last{margin-top:8px;font-size:12px;color:var(--muted)}.h-last b{color:#344054}
.h-acts{display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap;justify-content:flex-end}
.h-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 13px;border-radius:10px;border:1px solid #d0d5dd;background:#fff;font-weight:750;font-size:13px;cursor:pointer;color:var(--ink)}
.h-btn:hover{background:#f8fafc}.h-btn.primary{background:var(--brand);border-color:var(--brand);color:#fff}.h-btn.primary:hover{background:#4338ca}
.h-btn.wa{color:#067647;border-color:#abefc6;background:#f6fef9}.h-btn.ghost{border-color:transparent;color:var(--muted)}
.h-done{grid-column:2/-1}.h-done summary{list-style:none;display:inline-flex}.h-done summary::-webkit-details-marker{display:none}
.h-done form{margin-top:10px;display:grid;grid-template-columns:200px 1fr auto;gap:8px;align-items:start;background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px}
.h-done select,.h-done textarea,.h-skip select{border:1px solid #d0d5dd;border-radius:9px;padding:8px 10px;background:#fff;width:100%;font-size:13px}
.h-done textarea{min-height:36px;height:36px;resize:vertical}
.h-empty{padding:34px 18px;text-align:center;color:var(--muted)}.h-empty b{display:block;font-size:22px;margin-bottom:4px}
.h-fix{display:flex;gap:10px;align-items:center;padding:11px 18px;border-top:1px solid var(--line);font-size:13.5px}.h-fix:first-of-type{border-top:0}
.h-fix i{font-style:normal;width:26px;height:26px;border-radius:8px;display:grid;place-items:center;background:var(--amberbg);font-size:13px}
.h-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;border-top:1px solid var(--line)}.h-row:first-of-type{border-top:0}
.h-person{display:flex;align-items:center;gap:11px;min-width:0}.h-person .h-av{width:34px;height:34px;border-radius:10px;font-size:12px}
.h-person strong{display:block;font-size:14px}.h-person span{display:block;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.h-head{background:linear-gradient(135deg,#fff,#f7f7ff);border:1px solid var(--line);border-radius:16px;padding:20px 22px;display:grid;gap:14px}
.h-head-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
.h-head h1{margin:6px 0 4px;font-size:26px;letter-spacing:-.025em}.h-back{font-size:12.5px;font-weight:700;color:var(--muted)}
.h-skip summary{list-style:none}.h-skip summary::-webkit-details-marker{display:none}
.h-skip form{margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}.h-skip select{width:auto}
.h-banner{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#f5f3ff;border:1px solid #ddd6fe;border-radius:12px;padding:12px 14px;font-size:13.5px}
.h-grid2{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(280px,1fr);gap:18px;align-items:start}
.h-table{width:100%;border-collapse:collapse}.h-table th{padding:10px 18px;text-align:left;color:var(--muted);background:#fafbfc;font-size:11px;text-transform:uppercase;letter-spacing:.05em}
.h-table td{padding:11px 18px;border-top:1px solid var(--line);vertical-align:middle;font-size:13.5px}
.h-seen{font-size:12px;font-weight:750;border-radius:7px;padding:3px 8px;background:var(--greenbg);color:var(--green);white-space:nowrap}
.h-seen.mid{background:var(--amberbg);color:var(--amber)}.h-seen.low{background:var(--redbg);color:var(--red)}
.h-chart{display:flex;align-items:flex-end;gap:10px;height:150px;padding:18px 18px 8px}
.h-col{flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end}
.h-bars{display:flex;gap:3px;align-items:flex-end;height:100%;width:100%;justify-content:center}
.h-bars b{width:40%;max-width:14px;border-radius:4px 4px 2px 2px;background:var(--brand);min-height:3px}.h-bars b.att{background:#a5b4fc}
.h-col span{font-size:10.5px;color:var(--muted);font-weight:700}
.h-legend{display:flex;gap:14px;padding:0 18px 14px;font-size:11.5px;color:var(--muted)}.h-legend i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:5px;background:var(--brand)}.h-legend i.att{background:#a5b4fc}
.h-feats{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;padding:14px 18px}
.h-feat{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:13px;font-weight:650}
.h-feat i{font-style:normal;width:20px;height:20px;border-radius:6px;display:grid;place-items:center;font-size:11px;background:var(--greenbg);color:var(--green)}
.h-feat.off{color:var(--muted);border-style:dashed;background:#fcfcfd}.h-feat.off i{background:#f2f4f7;color:#98a2b3}
.h-chips{display:flex;flex-wrap:wrap;gap:5px}.h-chip{font-size:11.5px;font-weight:700;border-radius:7px;padding:3px 8px;background:#eef2ff;color:#3730a3}
.h-score{display:flex;align-items:center;gap:14px}
.h-ring{--p:0;--c:var(--green);flex:none;width:64px;height:64px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--c) calc(var(--p)*1%),#eef0f4 0)}
.h-ring div{width:50px;height:50px;border-radius:50%;background:#fff;display:grid;place-items:center;font-weight:850;font-size:17px;letter-spacing:-.02em}
.h-ring.big{width:92px;height:92px}.h-ring.big div{width:74px;height:74px;font-size:26px}
.h-ring.none{background:#eef0f4}.h-ring.none div{font-size:12px;color:var(--muted);font-weight:700}
.h-delta{font-size:11.5px;font-weight:800;border-radius:6px;padding:2px 6px}.h-delta.up{color:var(--green);background:var(--greenbg)}.h-delta.down{color:var(--red);background:var(--redbg)}.h-delta.flat{color:#475467;background:#f2f4f7}
.h-score-side{display:grid;gap:6px;min-width:0;flex:1}.h-score-side .h-meta{margin:0}
.h-parts{display:grid;gap:12px;padding:16px 18px}
.h-part{display:grid;gap:5px}.h-part-top{display:flex;justify-content:space-between;gap:10px;font-size:13px}.h-part-top b{font-variant-numeric:tabular-nums}
.h-part small{font-size:11.5px;color:var(--muted)}
.h-setup-item{display:grid;grid-template-columns:22px 1fr auto;gap:10px;align-items:center;padding:10px 18px;border-top:1px solid var(--line);font-size:13px}.h-setup-item:first-of-type{border-top:0}
.h-setup-item i{font-style:normal;width:22px;height:22px;border-radius:7px;display:grid;place-items:center;font-size:11px;background:var(--greenbg);color:var(--green)}
.h-setup-item i.part{background:var(--amberbg);color:var(--amber)}.h-setup-item i.no{background:var(--redbg);color:var(--red)}
.h-setup-item small{display:block;font-size:11.5px;color:var(--muted)}.h-setup-item b{font-variant-numeric:tabular-nums;font-size:12.5px}
@media(max-width:1200px){.h-grid2{grid-template-columns:1fr}}
@media(max-width:980px){.h-kpis{grid-template-columns:repeat(2,1fr)}}
@media(max-width:720px){.h-call{grid-template-columns:auto 1fr}.h-acts{grid-column:1/-1;justify-content:stretch}.h-acts>*{flex:1}.h-acts .h-btn,.h-done summary{width:100%}.h-done{grid-column:1/-1}.h-done form{grid-template-columns:1fr}.h-table th:nth-child(4),.h-table td:nth-child(4){display:none}.h-head h1{font-size:22px}}
</style>`;

const HEALTH_OP_LABELS: Record<string, string> = {
  markAttendance: "Class attendance",
  assignStudentFees: "Fees assign",
  collectFee: "Fees collect",
  collectPartialFees: "Fees collect",
  issueFeeReceipt: "Fee receipt",
  createAdhocInvoice: "Invoice",
  createStudent: "Admission",
  updateStudent: "Student update",
  markStudentLeft: "Student left",
  saveExpense: "Expense",
  saveTimetableSlot: "Timetable",
  copyTimetableDay: "Timetable",
  markStaffAttendance: "Staff attendance (office se)",
  adminSetPassword: "Password reset",
  "POST /api/v1/support/login-as": "Teacher ke account se login",
  publishNotice: "Notice",
  decideLeave: "Leave approve",
  issueDocument: "Document",
  sendFeeReminders: "Fee reminder",
  saveStaffPayroll: "Payroll",
};

const TONE_LABEL = { red: "Call karo", amber: "Dhyan do", green: "Theek" } as const;

function healthPill(tone: "red" | "amber" | "green" | "gray", label?: string) {
  return `<span class="h-pill ${tone}">${escapeHtml(label || (tone === "gray" ? "" : TONE_LABEL[tone]))}</span>`;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return escapeHtml(((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] || "")).toUpperCase() || "?");
}

function daysAgoLabel(day: string, today: string) {
  if (!day) return "Kabhi nahi";
  if (day === today) return "Aaj";
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  return diff === 1 ? "Kal" : `${diff} din pehle`;
}

function seenClass(day: string, today: string) {
  if (!day) return "low";
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  return diff <= 1 ? "" : diff <= 3 ? "mid" : "low";
}

function meter(label: string, a: number, b: number) {
  const pct = b ? Math.round((a / b) * 100) : 0;
  const cls = pct >= 80 ? "" : pct >= 50 ? "mid" : "low";
  return `<div class="h-meter"><div class="h-meter-row"><span>${escapeHtml(label)}</span><b>${a}/${b}</b></div><div class="h-track"><b class="${cls}" style="width:${pct}%"></b></div></div>`;
}

function scoreColor(v: number) {
  return v >= 80 ? "var(--green)" : v >= 60 ? "#f79009" : "var(--red)";
}

function scoreRing(score: HealthScore | null, big = false) {
  if (!score) return `<div class="h-ring none${big ? " big" : ""}"><div>—</div></div>`;
  return `<div class="h-ring${big ? " big" : ""}" style="--p:${score.value};--c:${scoreColor(score.value)}"><div>${score.value}</div></div>`;
}

function scoreDelta(score: HealthScore | null) {
  if (!score || score.prev == null) return "";
  const d = score.value - score.prev;
  return `<span class="h-delta ${d > 0 ? "up" : d < 0 ? "down" : "flat"}">${d > 0 ? "▲" : d < 0 ? "▼" : "•"} ${Math.abs(d)} pichhle hafte se</span>`;
}

function partBar(got: number, points: number) {
  const pct = points ? Math.round((got / points) * 100) : 0;
  const cls = pct >= 80 ? "" : pct >= 50 ? "mid" : "low";
  return `<div class="h-track"><b class="${cls}" style="width:${pct}%"></b></div>`;
}

function healthCallRow(basePath: string, session: SaasAdminSession, c: CallItem, showSchool: boolean) {
  const detail = c.person.detail === c.person.role ? "" : c.person.detail;
  const meta = [c.person.role, detail, showSchool ? c.school : ""].filter(Boolean).map(escapeHtml).join(" · ");
  const tone = c.snoozed ? "done" : c.tone;
  const last = c.lastCall
    ? `<div class="h-last">Pichhli call ${escapeHtml(dateLabel(c.lastCall.at))}: <b>${escapeHtml(c.lastCall.outcome)}</b>${c.lastCall.note ? ` · “${escapeHtml(c.lastCall.note)}”` : ""}</div>`
    : "";
  const contact = c.person.phone
    ? `<a class="h-btn primary" href="tel:+91${c.person.phone}">📞 Call</a><a class="h-btn wa" href="https://wa.me/91${c.person.phone}" target="_blank" rel="noopener">WhatsApp</a>`
    : `<span class="h-pill red">Phone number nahi</span>`;
  const outcomes = CALL_OUTCOMES.map((o) => `<option>${escapeHtml(o)}</option>`).join("");
  return `<div class="h-call ${tone}">
    <div class="h-av ${tone}">${initials(c.person.name)}</div>
    <div>
      <div class="h-who"><strong>${escapeHtml(c.person.name)}</strong>${c.snoozed ? healthPill("gray", "Call ho chuki") : healthPill(c.tone)}</div>
      <div class="h-meta">${meta}</div>
      <ul class="h-probs">${c.problems.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>
      ${c.snoozed ? "" : `<div class="h-say">💬 ${escapeHtml(c.say)}</div>`}
      ${last}
    </div>
    <div class="h-acts">${contact}</div>
    <details class="h-done"><summary class="h-btn${c.snoozed ? " ghost" : ""}">✓ ${c.snoozed ? "Phir se call note" : "Call ho gaya"}</summary>
      <form method="post" action="${basePath}/health/call">${csrfField(session)}
        <input type="hidden" name="orgId" value="${escapeHtml(c.orgId)}"><input type="hidden" name="userId" value="${escapeHtml(c.person.userId)}"><input type="hidden" name="name" value="${escapeHtml(c.person.name)}">
        <select name="outcome" required><option value="">Kya hua?</option>${outcomes}</select>
        <textarea name="note" placeholder="Note: jaise phone kharab tha, Monday training"></textarea>
        <button class="h-btn primary">Save</button>
      </form>
    </details>
  </div>`;
}

function healthCallsPanel(basePath: string, session: SaasAdminSession, title: string, calls: CallItem[], showSchool: boolean, emptyText: string) {
  return `<section class="h-panel"><div class="h-panel-head"><h2>${escapeHtml(title)}</h2><span class="h-count">${calls.length}</span></div>${
    calls.length ? calls.map((c) => healthCallRow(basePath, session, c, showSchool)).join("") : `<div class="h-empty"><b>🎉</b>${escapeHtml(emptyText)}</div>`
  }</section>`;
}

function healthFixesPanel(fixes: FixItem[], showSchool: boolean) {
  if (!fixes.length) return "";
  return `<section class="h-panel"><div class="h-panel-head"><h2>Data theek karo</h2><span class="h-count">${fixes.length}</span></div>${fixes
    .map((f) => `<div class="h-fix"><i>🛠</i><div>${showSchool ? `<strong>${escapeHtml(f.school)}</strong> · ` : ""}${escapeHtml(f.problem)}</div></div>`)
    .join("")}</section>`;
}

function healthSkipForm(basePath: string, session: SaasAdminSession, orgId: string, kind: string, label: string, primary = false) {
  return `<form method="post" action="${basePath}/health/skip" style="display:inline">${csrfField(session)}<input type="hidden" name="orgId" value="${escapeHtml(orgId)}"><input type="hidden" name="kind" value="${escapeHtml(kind)}"><button class="h-btn${primary ? " primary" : ""}">${escapeHtml(label)}</button></form>`;
}

function healthSkipMenu(basePath: string, session: SaasAdminSession, orgId: string) {
  const options = Object.entries(HEALTH_SKIP_KINDS).map(([k, v]) => `<option value="${escapeHtml(k)}">${escapeHtml(v)}</option>`).join("");
  return `<details class="h-skip"><summary class="h-btn ghost">🧪 Test / Internal?</summary><form method="post" action="${basePath}/health/skip">${csrfField(session)}<input type="hidden" name="orgId" value="${escapeHtml(orgId)}"><select name="kind" required>${options}</select><button class="h-btn primary">Health se hatao</button></form></details>`;
}

function healthSkippedPanel(basePath: string, session: SaasAdminSession, skipped: HealthSkip[]) {
  if (!skipped.length) return "";
  return `<section class="h-panel"><div class="h-panel-head"><h2>🧪 Test / Internal schools</h2><span class="muted small">Health inhe check nahi karta</span></div>${skipped
    .map(
      (k) => `<div class="h-row"><a class="h-person" href="${baseUrl(basePath, { view: "health", id: k.orgId })}"><div class="h-av">${initials(k.name)}</div><div><strong>${escapeHtml(k.name)}</strong><span>${escapeHtml(k.label)} · ${escapeHtml(k.by)}, ${escapeHtml(dateLabel(k.at))}</span></div></a>${healthSkipForm(basePath, session, k.orgId, "", "Wapas lao")}</div>`
    )
    .join("")}</section>`;
}

const HEALTH_CSS2 = `<style>
.h-tabs{display:inline-flex;gap:4px;background:#eef0f4;border-radius:12px;padding:4px}
.h-tabs a{display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:9px;font-weight:750;font-size:13.5px;color:#475467}
.h-tabs a.on{background:#fff;color:var(--ink);box-shadow:0 1px 3px rgba(16,24,40,.12)}
.h-tabs a span{font-size:11.5px;font-weight:800;border-radius:999px;padding:1px 7px;background:#dfe3ea;color:#344054}.h-tabs a.on span{background:#eef2ff;color:#3730a3}
.h-steps{display:flex;gap:3px;margin-top:2px}.h-steps b{flex:1;height:6px;border-radius:3px;background:#eef0f4}.h-steps b.on{background:var(--green)}.h-steps b.man{background:#7c3aed}
.h-todo{display:grid;gap:4px;margin:0;padding:0;list-style:none}.h-todo li{display:flex;gap:8px;align-items:center;font-size:12.5px;color:#475467}.h-todo li:before{content:"";width:6px;height:6px;border-radius:50%;background:#f79009;flex:none}
.h-golive{display:flex;gap:8px;align-items:center;justify-content:space-between;border-top:1px solid var(--line);padding-top:10px}
.h-golive form{margin:0}.h-btn.go{background:var(--green);border-color:var(--green);color:#fff}.h-btn.go:hover{background:#05603a}
.h-check{display:grid;grid-template-columns:28px 1fr auto;gap:12px;align-items:center;padding:12px 18px;border-top:1px solid var(--line)}.h-check:first-of-type{border-top:0}
.h-check>i{font-style:normal;width:28px;height:28px;border-radius:9px;display:grid;place-items:center;font-size:13px;font-weight:800;background:#f2f4f7;color:#98a2b3}
.h-check.done>i{background:var(--greenbg);color:var(--green)}.h-check.man>i{background:#f5f3ff;color:#7c3aed}
.h-check strong{display:block;font-size:14px}.h-check small{display:block;font-size:12px;color:var(--muted);margin-top:2px}
.h-src{font-size:10.5px;font-weight:800;border-radius:6px;padding:2px 6px;margin-left:6px;vertical-align:1px}.h-src.auto{background:#ecfdf3;color:var(--green)}.h-src.manual{background:#f5f3ff;color:#6d28d9}.h-src.wait{background:#fffaeb;color:var(--amber)}
.h-check form{margin:0}
.h-ob-hero{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.h-ob-hero .h-score-side{min-width:220px}
</style>`;

function goLiveForm(basePath: string, session: SaasAdminSession, s: SchoolHealth, label = "🚀 Live karo") {
  const pending = s.onboarding.items.filter((i) => !i.done).map((i) => i.label);
  const warn = s.onboarding.percent < 80 ? `Onboarding sirf ${s.onboarding.percent}% hua hai. Baaki: ${pending.slice(0, 5).join(", ")}. Phir bhi Live karein?` : "";
  return `<form method="post" action="${basePath}/health/stage"${warn ? ` onsubmit="return confirm(${escapeHtml(JSON.stringify(warn))})"` : ""}>${csrfField(session)}<input type="hidden" name="orgId" value="${escapeHtml(s.orgId)}"><input type="hidden" name="stage" value="LIVE"><button class="h-btn go">${escapeHtml(label)}</button></form>`;
}

function onboardingSteps(s: SchoolHealth) {
  return `<div class="h-steps" title="${s.onboarding.items.filter((i) => i.done).length}/${s.onboarding.items.length} steps">${s.onboarding.items.map((i) => `<b class="${i.done ? (i.source === "manual" ? "man" : "on") : ""}"></b>`).join("")}</div>`;
}

function onboardingRing(percent: number, big = false) {
  return `<div class="h-ring${big ? " big" : ""}" style="--p:${percent};--c:${percent >= 80 ? "var(--green)" : percent >= 50 ? "#f79009" : "var(--brand)"}"><div>${percent}</div></div>`;
}

function onboardingCard(basePath: string, session: SaasAdminSession, s: SchoolHealth) {
  const pending = s.onboarding.items.filter((i) => !i.done);
  const pendingCalls = s.calls.filter((c) => !c.snoozed).length;
  return `<div class="h-card">
    <a class="h-card-head" href="${baseUrl(basePath, { view: "health", id: s.orgId })}"><strong>${escapeHtml(s.name)}</strong>${healthPill(s.tone, s.tone === "red" ? "Atka hua" : s.tone === "green" ? "Taiyar" : "Chal raha")}</a>
    <a class="h-score" href="${baseUrl(basePath, { view: "health", id: s.orgId })}">${onboardingRing(s.onboarding.percent)}<div class="h-score-side"><div class="h-meta">Onboarding · ${s.onboarding.days} din se</div>${onboardingSteps(s)}<div class="h-meta">${s.onboarding.items.filter((i) => i.done).length}/${s.onboarding.items.length} steps ho gaye</div></div></a>
    ${pending.length ? `<ul class="h-todo">${pending.slice(0, 3).map((i) => `<li>${escapeHtml(i.label)}</li>`).join("")}${pending.length > 3 ? `<li>+${pending.length - 3} aur</li>` : ""}</ul>` : `<div class="h-meta">Saare steps ho gaye. Live karne ka time!</div>`}
    <div class="h-golive"><span class="small muted">${pendingCalls ? `${pendingCalls} call baaki` : "Koi call baaki nahi"}</span>${goLiveForm(basePath, session, s)}</div>
  </div>`;
}

function liveCard(basePath: string, s: SchoolHealth, today: string) {
  const pending = s.calls.filter((c) => !c.snoozed).length;
  const y = s.trend[0];
  const meters = s.liveFrom === today ? meter("Teachers aaj aaye", s.teachersToday, s.teachers.length) : y ? `${meter("Teachers ne kaam kiya (kal)", y.teachersActive, y.teachersTotal)}${meter("Attendance lagi (kal)", y.classesMarked, y.classesTotal)}` : "";
  return `<a class="h-card" href="${baseUrl(basePath, { view: "health", id: s.orgId })}">
    <div class="h-card-head"><strong>${escapeHtml(s.name)}</strong>${!s.score && s.tone === "green" ? healthPill("gray", "Naya live") : healthPill(s.tone)}</div>
    <div class="h-score">${scoreRing(s.score)}<div class="h-score-side"><div class="h-meta">${s.score ? `Health score${s.score.loss ? ` · sabse kam: ${escapeHtml(s.score.loss)}` : ""}` : "Naya live: score 2 school-din baad"}</div>${scoreDelta(s.score)}${meter("Setup", s.setup.value, 100)}</div></div>
    ${meters}
    ${s.summary.length ? `<div class="h-notes">${s.summary.map((x) => `<span class="h-note">${escapeHtml(x)}</span>`).join("")}</div>` : ""}
    <div class="h-card-foot">${pending ? `<span>${pending} call baaki</span>` : `<span>Koi call baaki nahi</span>`}<span style="color:var(--brand);font-weight:800">Dekho →</span></div>
  </a>`;
}

function healthOverviewHtml(basePath: string, session: SaasAdminSession, data: Awaited<ReturnType<typeof healthOverview>>, tab: string) {
  const onboardingSchools = data.schools.filter((s) => s.stage.stage === "ONBOARDING");
  const liveSchools = data.schools.filter((s) => s.stage.stage === "LIVE");
  const isOnboarding = tab === "onboarding";
  const schools = isOnboarding ? onboardingSchools : liveSchools;
  const all = schools.flatMap((s) => s.calls);
  const open = all.filter((c) => !c.snoozed).sort((a, b) => (a.tone === b.tone ? 0 : a.tone === "red" ? -1 : 1));
  const done = all.filter((c) => c.snoozed);
  const reds = open.filter((c) => c.tone === "red").length;
  const weekday = new Date(`${data.today}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
  const tabs = `<nav class="h-tabs"><a class="${isOnboarding ? "" : "on"}" href="${baseUrl(basePath, { view: "health" })}">🟢 Live <span>${liveSchools.length}</span></a><a class="${isOnboarding ? "on" : ""}" href="${baseUrl(basePath, { view: "health", tab: "onboarding" })}">🚀 Onboarding <span>${onboardingSchools.length}</span></a></nav>`;
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((t, x) => t + x, 0) / xs.length) : 0);
  const kpis = isOnboarding
    ? `<div class="h-kpi"><i>🚀</i><div><b>${onboardingSchools.length}</b><span>Onboarding · avg ${avg(onboardingSchools.map((s) => s.onboarding.percent))}%</span></div></div>
      <div class="h-kpi green"><i>✓</i><div><b>${onboardingSchools.filter((s) => s.onboarding.percent >= 80).length}</b><span>Live ke liye taiyar (80%+)</span></div></div>
      <div class="h-kpi red"><i>⏳</i><div><b>${onboardingSchools.filter((s) => s.tone === "red").length}</b><span>14+ din se atke</span></div></div>
      <div class="h-kpi amber"><i>📞</i><div><b>${open.length}</b><span>Call baaki</span></div></div>`
    : `<div class="h-kpi"><i>🏫</i><div><b>${liveSchools.length}</b><span>Live schools${liveSchools.some((s) => s.score) ? ` · avg ${avg(liveSchools.filter((s) => s.score).map((s) => s.score!.value))}%` : ""}</span></div></div>
      <div class="h-kpi red"><i>📞</i><div><b>${reds}</b><span>Zaroori calls</span></div></div>
      <div class="h-kpi amber"><i>👀</i><div><b>${open.length - reds}</b><span>Dhyan do</span></div></div>
      <div class="h-kpi green"><i>✓</i><div><b>${done.length}</b><span>Call ho chuki (7 din)</span></div></div>`;
  const cards = schools.map((s) => (isOnboarding ? onboardingCard(basePath, session, s) : liveCard(basePath, s, data.today))).join("");
  const emptyText = isOnboarding ? "Koi school onboarding me nahi. Naye school ke page par \"Wapas onboarding me\" se yahan la sakte ho." : "Abhi koi school live nahi. Onboarding tab se \"Live karo\" dabao.";
  const sync = isOnboarding
    ? `<form method="post" action="${basePath}/health/sync">${csrfField(session)}<button class="h-btn">↻ Abhi check karo</button></form>`
    : "";
  return `${HEALTH_CSS}${HEALTH_CSS2}<div class="h-wrap">
    <div class="h-top"><div><h1>Health</h1><p>${isOnboarding ? "Setup kitna hua, kya baaki hai. Checklist har raat 4 baje data se apne aap bharti hai." : "Aaj kisko call karna hai, aur kyun. Sirf school-din gine jaate hain."}</p></div><div class="actions" style="align-items:center">${sync}<span class="h-date">${escapeHtml(weekday)}</span></div></div>
    ${tabs}
    <div class="h-kpis">${kpis}</div>
    ${schools.length ? `<div class="h-cards">${cards}</div>` : `<section class="h-panel"><div class="h-empty"><b>${isOnboarding ? "🚀" : "🏫"}</b>${escapeHtml(emptyText)}</div></section>`}
    ${healthCallsPanel(basePath, session, isOnboarding ? "Onboarding calls" : "Aaj call karo", open, true, isOnboarding ? "Koi onboarding call baaki nahi." : "Aaj kisi ko call karne ki zaroorat nahi.")}
    ${done.length ? healthCallsPanel(basePath, session, "Call ho chuki (7 din)", done, true, "") : ""}
    ${healthFixesPanel(schools.flatMap((s) => s.fixes), true)}
    ${isOnboarding ? "" : healthSkippedPanel(basePath, session, data.skipped)}
  </div>`;
}

function onboardingChecklist(basePath: string, session: SaasAdminSession, s: SchoolHealth) {
  const rows = s.onboarding.items
    .map((i) => {
      const cls = i.done ? (i.source === "manual" ? "done man" : "done") : "";
      const src = i.done
        ? `<span class="h-src ${i.source}">${i.source === "manual" ? "✋ haath se" : "🤖 auto"}${i.doneAt ? ` · ${escapeHtml(dateLabel(i.doneAt))}` : ""}</span>`
        : i.auto && i.pass
          ? `<span class="h-src wait">Data me ho gaya · raat ko tick hoga</span>`
          : i.auto
            ? ""
            : `<span class="h-src manual">✋ manual step</span>`;
      const action = `<form method="post" action="${basePath}/health/step">${csrfField(session)}<input type="hidden" name="orgId" value="${escapeHtml(s.orgId)}"><input type="hidden" name="key" value="${escapeHtml(i.key)}"><input type="hidden" name="done" value="${i.done ? "0" : "1"}"><button class="h-btn${i.done ? " ghost" : ""}">${i.done ? "Undo" : "✓ Ho gaya"}</button></form>`;
      return `<div class="h-check ${cls}"><i>${i.done ? "✓" : ""}</i><div><strong>${escapeHtml(i.label)}${src}</strong><small>${escapeHtml(i.hint)}</small></div>${action}</div>`;
    })
    .join("");
  return `<section class="h-panel"><div class="h-panel-head"><h2>Onboarding checklist</h2><form method="post" action="${basePath}/health/sync">${csrfField(session)}<input type="hidden" name="orgId" value="${escapeHtml(s.orgId)}"><button class="h-btn ghost">↻ Abhi check karo</button></form></div>${rows}</section>`;
}

function healthDetailHtml(basePath: string, session: SaasAdminSession, s: SchoolHealth, today: string) {
  const onboardingStage = s.stage.stage === "ONBOARDING";
  const y = s.trend[0];
  const days = [...s.trend].reverse();
  const chart = days.length
    ? `<div class="h-chart">${days
        .map((d) => {
          const t = d.teachersTotal ? Math.round((d.teachersActive / d.teachersTotal) * 100) : 0;
          const c = d.classesTotal ? Math.round((d.classesMarked / d.classesTotal) * 100) : 0;
          return `<div class="h-col" title="${escapeHtml(dateLabel(d.day))}: teachers ${d.teachersActive}/${d.teachersTotal}, classes ${d.classesMarked}/${d.classesTotal}"><div class="h-bars"><b style="height:${t}%"></b><b class="att" style="height:${c}%"></b></div><span>${escapeHtml(d.day.slice(8))}</span></div>`;
        })
        .join("")}</div><div class="h-legend"><span><i></i>Teachers ka kaam</span><span><i class="att"></i>Attendance lagi</span></div>`
    : `<div class="h-empty">${onboardingStage ? "Live hone ke baad yahan roz ka kaam dikhega" : "Naya live: 2 school-din baad dikhega"}</div>`;
  const teachers = s.teachers
    .map((t) => {
      const unmarked = t.unmarkedLastDay.length ? `<span class="h-pill amber">${escapeHtml(t.unmarkedLastDay.join(", "))}</span>` : `<span class="muted">—</span>`;
      const checkin = t.selfCheckins || t.officeCheckins ? `${t.selfCheckins} khud · ${t.officeCheckins} office` : `<span class="muted">—</span>`;
      const call = t.phone ? `<a class="h-btn" href="tel:+91${t.phone}" aria-label="Call ${escapeHtml(t.name)}">📞</a>` : `<span class="h-pill red">No phone</span>`;
      return `<tr><td><div class="h-person"><div class="h-av">${initials(t.name)}</div><div><strong>${escapeHtml(t.name)}</strong><span>${escapeHtml(t.classes.join(", ") || "Koi class nahi")}</span></div></div></td><td><span class="h-seen ${seenClass(t.lastActive, today)}">${escapeHtml(daysAgoLabel(t.lastActive, today))}</span></td><td>${unmarked}</td><td class="small">${checkin}</td><td style="text-align:right">${call}</td></tr>`;
    })
    .join("");
  const admins = s.admins
    .map((a) => {
      const work = new Map<string, number>();
      for (const [op, n] of Object.entries(a.ops7)) {
        const label = HEALTH_OP_LABELS[op];
        if (label) work.set(label, (work.get(label) || 0) + n);
      }
      const chips =
        [...work.entries()]
          .sort((x, z) => z[1] - x[1])
          .slice(0, 6)
          .map(([k, n]) => `<span class="h-chip">${escapeHtml(k)} · ${n}</span>`)
          .join("") || `<span class="muted small">Is hafte kuch nahi kiya</span>`;
      const call = a.phone ? `<a class="h-btn" href="tel:+91${a.phone}" aria-label="Call ${escapeHtml(a.name)}">📞</a>` : "";
      return `<div class="h-row"><div class="h-person"><div class="h-av">${initials(a.name)}</div><div><strong>${escapeHtml(a.name)}</strong><span>${escapeHtml(a.role)} · <span class="h-seen ${seenClass(a.lastActive, today)}" style="display:inline">${escapeHtml(daysAgoLabel(a.lastActive, today))}</span></span></div></div><div class="actions" style="align-items:center;justify-content:flex-end"><div class="h-chips">${chips}</div>${call}</div></div>`;
    })
    .join("");
  const features = s.features.map((f) => `<div class="h-feat ${f.used ? "" : "off"}"><i>${f.used ? "✓" : "–"}</i>${escapeHtml(f.label)}</div>`).join("");
  const used = s.features.filter((f) => f.used).length;
  const pill = s.skip
    ? healthPill("gray", s.skip.label)
    : onboardingStage
      ? healthPill(s.tone, `Onboarding · ${s.onboarding.percent}%`)
      : !s.score && s.tone === "green"
        ? healthPill("gray", "Naya live")
        : healthPill(s.tone);
  const stats = onboardingStage
    ? [
        ["Onboarding", `${s.onboarding.days} din se`],
        ["Steps", `${s.onboarding.items.filter((i) => i.done).length}/${s.onboarding.items.length}`],
        ["Teachers aaj", `${s.teachersToday}/${s.teachers.length}`],
        ["Aakhri fees entry", s.lastFeeDay ? daysAgoLabel(s.lastFeeDay, today) : "Kabhi nahi"],
      ]
    : [
        s.liveFrom ? (s.liveFrom === today ? ["Live", "Aaj se"] : ["Live since", dateLabel(s.liveFrom)]) : ["Live", "—"],
        y ? ["Teachers ne kaam kiya (kal)", `${y.teachersActive}/${y.teachersTotal}`] : ["Teachers aaj", `${s.teachersToday}/${s.teachers.length}`],
        y ? ["Attendance lagi (kal)", `${y.classesMarked}/${y.classesTotal}`] : ["Classes", "—"],
        ["Aakhri fees entry", s.lastFeeDay ? daysAgoLabel(s.lastFeeDay, today) : "Kabhi nahi"],
      ];
  const stageMenu = s.skip
    ? ""
    : onboardingStage
      ? `<div class="actions" style="align-items:flex-start">${goLiveForm(basePath, session, s)}${healthSkipMenu(basePath, session, s.orgId)}</div>`
      : `<div class="actions" style="align-items:flex-start"><form method="post" action="${basePath}/health/stage" onsubmit="return confirm('Is school ko wapas onboarding me bhejein? Health score ruk jaayega.')">${csrfField(session)}<input type="hidden" name="orgId" value="${escapeHtml(s.orgId)}"><input type="hidden" name="stage" value="ONBOARDING"><button class="h-btn ghost">↩ Wapas onboarding me</button></form>${healthSkipMenu(basePath, session, s.orgId)}</div>`;
  const scorePanel = `<section class="h-panel"><div class="h-panel-head"><h2>Health score</h2><span class="muted small">Pichhle 7 school-din ka kaam</span></div>
        <div class="h-parts"><div class="h-score">${scoreRing(s.score, true)}<div class="h-score-side"><strong>${s.score ? `${s.score.value}%` : "Naya live: 2 school-din baad score banega"}</strong>${scoreDelta(s.score)}${s.score?.loss ? `<div class="h-meta">Sabse zyada point yahan kate: <b>${escapeHtml(s.score.loss)}</b></div>` : ""}</div></div>
        ${(s.score?.parts || [])
          .filter((p) => p.points)
          .map((p) => `<div class="h-part"><div class="h-part-top"><span>${escapeHtml(p.label)}</span><b>${p.got}/${p.points}</b></div>${partBar(p.got, p.points)}<small>${escapeHtml(p.detail)}</small></div>`)
          .join("")}${s.score?.parts.some((p) => !p.points) ? `<small class="muted">Staff attendance app me nahi lagti, isliye uske points baaki hisson me baant diye.</small>` : ""}</div>
      </section>`;
  const setupPanel = `<section class="h-panel"><div class="h-panel-head"><h2>Setup</h2><span class="h-count">${s.setup.value}%</span></div>
        ${s.setup.items
          .map((i) => `<div class="h-setup-item"><i class="${i.got >= i.points ? "" : i.got > 0 ? "part" : "no"}">${i.got >= i.points ? "✓" : i.got > 0 ? "½" : "✕"}</i><div>${escapeHtml(i.label)}<small>${escapeHtml(i.hint)}</small></div><b>${i.got}/${i.points}</b></div>`)
          .join("")}
      </section>`;
  const onboardingHero = `<section class="h-panel"><div class="h-parts"><div class="h-ob-hero">${onboardingRing(s.onboarding.percent, true)}<div class="h-score-side"><strong>Onboarding ${s.onboarding.percent}% complete</strong>${onboardingSteps(s)}<div class="h-meta">${s.onboarding.items.filter((i) => !i.done).length ? `Baaki: ${escapeHtml(s.onboarding.items.filter((i) => !i.done).map((i) => i.label).join(", "))}` : "Saare steps ho gaye. Ab Live karo!"}</div><div class="h-meta">🤖 auto step raat 4 baje data se tick hote hain · ✋ haath se tick kiya step cron nahi hatata</div></div></div></div></section>`;
  return `${HEALTH_CSS}${HEALTH_CSS2}<div class="h-wrap">
    <div class="h-head">
      <div class="h-head-top">
        <div><a class="h-back" href="${baseUrl(basePath, onboardingStage ? { view: "health", tab: "onboarding" } : { view: "health" })}">← Saare schools</a><h1>${escapeHtml(s.name)}</h1>${pill}</div>
        ${stageMenu}
      </div>
      ${s.skip ? `<div class="h-banner"><span>🧪 <strong>${escapeHtml(s.skip.label)}</strong>: Health is school ko check nahi karta <span class="muted small">(${escapeHtml(s.skip.by)}, ${escapeHtml(dateLabel(s.skip.at))})</span></span>${healthSkipForm(basePath, session, s.orgId, "", "Wapas Health me lao", true)}</div>` : ""}
      <div class="detail-stats">${stats.map(([k, v]) => `<div><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`).join("")}</div>
    </div>
    ${onboardingStage ? `${onboardingHero}<div class="h-grid2" style="grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)">${onboardingChecklist(basePath, session, s)}${setupPanel}</div>` : `<div class="h-grid2" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)">${scorePanel}${setupPanel}</div>`}
    ${healthCallsPanel(basePath, session, "Call list", s.calls, false, "Is school me kisi ko call karne ki zaroorat nahi.")}
    <div class="h-grid2">
      <section class="h-panel"><div class="h-panel-head"><h2>Teachers</h2><span class="h-count">${s.teachers.length}</span></div><div class="table-wrap"><table class="h-table"><thead><tr><th>Teacher</th><th>Aakhri kaam</th><th>Attendance nahi lagi</th><th>Check-in (5 din)</th><th></th></tr></thead><tbody>${teachers || `<tr><td colspan="5" class="muted">Abhi koi teacher nahi</td></tr>`}</tbody></table></div></section>
      <div class="h-wrap">
        <section class="h-panel"><div class="h-panel-head"><h2>Pichhle 7 school-din</h2></div>${chart}</section>
        <section class="h-panel"><div class="h-panel-head"><h2>Features</h2><span class="h-count">${used}/${s.features.length}</span></div><div class="h-feats">${features}</div></section>
      </div>
    </div>
    <section class="h-panel"><div class="h-panel-head"><h2>Admins</h2><span class="muted small">Is hafte kya kiya</span></div>${admins || `<div class="h-empty">Koi admin nahi</div>`}</section>
    ${healthFixesPanel(s.fixes, false)}
  </div>`;
}

type FormPricing = { perStudentMonthly: number; minimumYearly: number };

/** Saved yearly price → how the box shows it: 0 = website price; a whole ₹ (or ½ ₹) per student = per student; else flat. */
function priceModeOf(org: any): { mode: "WEBSITE" | "PER_STUDENT" | "FLAT"; rate: string; flat: string } {
  const yearly = Number(org?.monthlyPrice || 0);
  if (!org || yearly <= 0) return { mode: "WEBSITE", rate: "", flat: "" };
  const students = Number(org.studentCount || 0);
  const rate = students > 0 ? yearly / (students * 12) : 0;
  if (rate > 0 && Math.abs(rate * 2 - Math.round(rate * 2)) < 1e-9) return { mode: "PER_STUDENT", rate: String(rate), flat: String(yearly) };
  return { mode: "FLAT", rate: "", flat: String(yearly) };
}

/** One plan, three ways to price it for a school: website price, a per-student rate, or a flat yearly price. */
function priceBox(org: any, pricing: FormPricing) {
  const { mode, rate, flat } = priceModeOf(org);
  const radio = (value: string, label: string, extra = "") =>
    `<label class="price-opt"><input type="radio" name="priceMode" value="${value}"${mode === value ? " checked" : ""}> <span>${label}</span>${extra}</label>`;
  return `<input type="hidden" name="plan" value="${escapeHtml(org?.plan || "Launch")}"><div class="field full"><label>Price for this school</label><div class="price-box" data-rate="${pricing.perStudentMonthly}" data-min="${pricing.minimumYearly}">${radio(
    "WEBSITE",
    `Website price <span class="muted small">· ₹${pricing.perStudentMonthly} / student / month, minimum ${money(pricing.minimumYearly)} a year</span>`
  )}${radio(
    "PER_STUDENT",
    "Per student",
    ` <span class="price-in">₹ <input name="pricePerStudent" type="number" min="0" step="0.5" value="${escapeHtml(rate)}" placeholder="${pricing.perStudentMonthly}"> / student / month</span>`
  )}${radio(
    "FLAT",
    "Flat price",
    ` <span class="price-in">₹ <input name="priceFlat" type="number" min="0" step="1" value="${escapeHtml(flat)}" placeholder="30000"> / year</span>`
  )}<div class="price-preview" id="price-preview"></div><span class="muted small">Locked: the school renews at this yearly price from its app, even if its student count changes later.</span></div></div>
<style>.price-box{display:flex;flex-direction:column;gap:8px;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px}.price-opt{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:500}.price-opt input[type=radio]{width:auto}.price-in{display:inline-flex;align-items:center;gap:6px}.price-in input{width:110px}.price-preview{margin-top:4px;padding:10px 12px;border-radius:10px;background:#f1f5ff;color:#1e3a8a;font-weight:600}</style>
<script>(function(){var box=document.querySelector(".price-box");if(!box)return;var form=box.closest("form"),st=form.querySelector("[name=studentCount]"),pv=document.getElementById("price-preview"),r=form.querySelector("[name=pricePerStudent]"),f=form.querySelector("[name=priceFlat]"),site=Number(box.dataset.rate),min=Number(box.dataset.min);function inr(n){return "₹"+Math.round(n).toLocaleString("en-IN");}function u(){var m=(form.querySelector("[name=priceMode]:checked")||{}).value,n=Number(st&&st.value)||0;r.required=m==="PER_STUDENT";f.required=m==="FLAT";if(m==="PER_STUDENT"){var rate=Number(r.value)||0;pv.textContent=n&&rate?n+" students × ₹"+rate+" × 12 = "+inr(n*rate*12)+" / year (locked)":"Enter the students and the price per student.";}else if(m==="FLAT"){var v=Number(f.value)||0;pv.textContent=v?inr(v)+" / year (locked)"+(n?" · ≈ ₹"+(v/n/12).toFixed(1)+" / student / month":""):"Enter the flat price per year.";}else{pv.textContent=n?"Website price today: "+inr(Math.max(min,n*site*12))+" / year (changes with the student count)":"Website price: from "+inr(min)+" / year";}}form.addEventListener("input",u);form.addEventListener("change",u);u();})();</script>`;
}

/** Students: typed for a lead (an estimate); for a school it comes from its roll, in slabs of 50, and is not edited here. */
function studentsField(org: any, seatsInfo?: { active: number }) {
  if (!org || !seatsInfo) {
    return `<div class="field"><label>Students</label><input name="studentCount" type="number" min="0" value="${escapeHtml(org?.studentCount ?? "")}"></div>`;
  }
  const paid = paidSeats(org);
  const trial = onFreeTrial(org);
  // A free trial is priced for the students it has now; a paid plan keeps the seats it bought.
  const seats = trial ? seatSlab(seatsInfo.active) : paid || seatSlab(seatsInfo.active);
  return `<div class="field"><label>Students</label><input type="hidden" name="studentCount" value="${seats}"><div class="seat-line"><strong>${seatsInfo.active} on the roll</strong> · ${
    trial ? `free trial, no limit · would be priced for ${seatSlab(seatsInfo.active)}` : paid ? `plan covers ${paid}` : `priced for ${seats}`
  }</div><span class="muted small">Counted from the school's students, in groups of ${SEAT_STEP}. The school upgrades from its app.</span></div><style>.seat-line{padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc}</style>`;
}

function orgForm(basePath: string, session: SaasAdminSession, org?: any, asLead = false, pricing: FormPricing = { perStudentMonthly: 5, minimumYearly: 12000 }, seatsInfo?: { active: number }) {
  const action = org ? `${basePath}/orgs/${encodeURIComponent(org.id)}` : `${basePath}/orgs`;
  const value = (key: string) => escapeHtml(org?.[key] ?? "");
  const selected = (key: string, option: string) => (String(org?.[key] || (key === "subscriptionStatus" ? "LEAD" : key === "pipelineStage" ? "NEW" : "LEAD")) === option ? " selected" : "");
  return `<form method="post" action="${action}">${csrfField(session)}<input type="hidden" name="lifecycle" value="${asLead && !org ? "LEAD" : escapeHtml(org?.lifecycle || "LEAD")}"><div class="form-grid"><div class="field"><label>School name *</label><input name="schoolName" required value="${value("schoolName")}"></div><div class="field"><label>City</label><input name="city" value="${value("city")}"></div><div class="field"><label>Primary contact *</label><input name="ownerName" required value="${value("ownerName")}"></div><div class="field"><label>Phone *</label><input name="ownerPhone" required inputmode="tel" value="${value("ownerPhone")}"></div><div class="field"><label>Email *</label><input name="ownerEmail" required type="email" value="${value("ownerEmail")}"></div><div class="field"><label>Account manager</label><input name="assignedOwner" value="${value("assignedOwner")}" placeholder="Who owns this account?"></div><div class="field"><label>Source</label><select name="source">${["MANUAL", "WEBSITE_DEMO", "WEBSITE_TRIAL", "REFERRAL"].map((x) => `<option${selected("source", x)}>${x}</option>`).join("")}</select></div><div class="field"><label>Interested in</label><input name="interestedIn" value="${value("interestedIn")}" placeholder="Full ERP"></div>${studentsField(org, seatsInfo)}<div class="field"><label>Teachers</label><input name="teacherCount" type="number" min="0" value="${value("teacherCount")}"></div><div class="field"><label>Pipeline</label><select name="pipelineStage">${PIPELINE_STAGES.map((x) => `<option${selected("pipelineStage", x)}>${x}</option>`).join("")}</select></div><div class="field"><label>Lifecycle</label><select name="subscriptionStatus">${["LEAD", "TRIAL", "ACTIVE", "PAUSED", "CANCELLED", "CLOSED"].map((x) => `<option${selected("subscriptionStatus", x)}>${x}</option>`).join("")}</select></div>${priceBox(org, pricing)}<div class="field"><label>Renewal date</label><input name="renewalOn" type="date" value="${dateInput(org?.renewalOn)}"></div><div class="field"><label>Next follow-up</label><input name="nextFollowUpOn" type="date" value="${dateInput(org?.nextFollowUpOn)}"></div><div class="field"><label>GSTIN</label><input name="gstin" maxlength="15" value="${value("gstin")}"></div><div class="field"><label>State</label><input name="billingState" value="${value("billingState")}"></div><div class="field full"><label>Billing address</label><textarea name="billingAddress">${value("billingAddress")}</textarea></div><div class="field full"><label>Internal notes</label><textarea name="notes">${value("notes")}</textarea></div></div><div class="form-actions"><a class="btn" href="${baseUrl(basePath, { view: asLead ? "leads" : "organisations" })}">Cancel</a><button class="btn primary" type="submit">${org ? "Save changes" : asLead ? "Add lead" : "Add organisation"}</button></div></form>`;
}

function commaList(values: unknown) {
  return Array.isArray(values) ? values.map((value) => String(value || "").trim()).filter(Boolean).join(", ") : "";
}

function deliveryRoute(delivery: SaasEmailDeliveryLogRow) {
  const parts = [`To: ${commaList(delivery.to) || "—"}`];
  if (delivery.cc.length) parts.push(`CC: ${commaList(delivery.cc)}`);
  if (delivery.bcc.length) parts.push(`BCC: ${commaList(delivery.bcc)}`);
  if (delivery.replyTo.length) parts.push(`Reply-to: ${commaList(delivery.replyTo)}`);
  return parts.map(escapeHtml).join("<br>");
}

function emailDeliveryHistory(deliveries: SaasEmailDeliveryLogRow[]) {
  const rows = deliveries
    .map((delivery) => {
      const isProblem = ["FAILED", "BLOCKED", "SKIPPED"].includes(delivery.status);
      const attempts = delivery.attemptCount === 1 ? "1 provider attempt" : `${delivery.attemptCount} provider attempts`;
      return `<tr>
        <td><strong>${escapeHtml(delivery.schoolName || delivery.orgId)}</strong><div class="muted small">${escapeHtml(delivery.ownerEmail)}</div></td>
        <td>${badge(delivery.audience)}<div class="muted small">${escapeHtml(delivery.environment)}</div></td>
        <td>${badge(delivery.status)}<div class="muted small">${attempts}</div></td>
        <td class="small">${deliveryRoute(delivery)}</td>
        <td><strong>${escapeHtml(delivery.subject || "No subject")}</strong>${delivery.errorMessage ? `<div class="small ${isProblem ? "due-hot" : "muted"}">${escapeHtml(delivery.errorMessage)}</div>` : ""}${delivery.resendMessageId ? `<div class="muted small">Resend message id saved</div>` : ""}</td>
        <td>${dateTimeLabel(delivery.createdAt)}<div class="muted small">updated ${dateTimeLabel(delivery.updatedAt)}</div></td>
      </tr>`;
    })
    .join("");
  return `<section class="panel"><div class="panel-head"><div><h2>Recent delivery attempts</h2><p class="muted small" style="margin:5px 0 0">Saved for every demo email route so failures are visible even when Resend rejects before sending.</p></div></div><div class="table-wrap">${
    deliveries.length
      ? `<table><thead><tr><th>Lead</th><th>Route</th><th>Status</th><th>Recipients</th><th>Subject / issue</th><th>Created</th></tr></thead><tbody>${rows}</tbody></table>`
      : empty("No delivery attempts", "Submit a website demo request to see email delivery results here.")
  }</div></section>`;
}

function emailRuleForm(basePath: string, session: SaasAdminSession, rule: any, defaultFrom: string) {
  const value = (key: string) => escapeHtml(rule?.[key] ?? "");
  const recipientValue = (key: string) => escapeHtml(commaList(rule?.[key]));
  const audience = String(rule?.audience || "INTERNAL");
  const isInternal = audience === "INTERNAL";
  const system = ["LOGIN_CODE", "PASSWORD_RESET", "FEE_REMINDER"].includes(String(rule?.event));
  const names: Record<string, string> = { DEMO_BOOKED: "Demo booking", TRIAL_STARTED: "Trial started", LOGIN_CODE: "Sign-in code", PASSWORD_RESET: "Password reset", FEE_REMINDER: "Fee reminder / payment link" };
  const source: Record<string, string> = { DEMO_BOOKED: "Public demo form", TRIAL_STARTED: "Trial sign-up", LOGIN_CODE: "Sign-in screen", PASSWORD_RESET: "Forgot password", FEE_REMINDER: "School fees" };
  const label = `${names[String(rule?.event)] || rule?.event} · ${isInternal ? "Internal" : "Recipient"}`;
  const example = { schoolName: "Example School", ownerName: "Priya", ownerEmail: "priya@example.com", ownerPhone: "9000000000", city: "Delhi", topic: "School management", demoSlotLabel: "12 Oct, 11:00 AM", demoScheduledAt: "12 Oct, 11:00 AM", trialDays: "7", loginUrl: "https://app.anekio.com/login", passwordResetUrl: "https://app.anekio.com/reset-password?token=example", resetUrl: "https://app.anekio.com/reset-password?token=example", leadUrl: "https://admin.anekio.com/lead/example", code: "123456", studentName: "Aarav", title: "October tuition", amount: "2,000", payUrl: "https://anekio.com/pay/example" };
  const preview = renderSaasEmailTemplate(String(rule?.htmlTemplate || ""), example, "html");
  const previewSubject = renderSaasEmailTemplate(String(rule?.subjectTemplate || ""), example, "subject");
  return `<details class="panel" style="margin-bottom:14px"><summary class="panel-head" style="cursor:pointer;list-style:none"><div><h2>${escapeHtml(label)}</h2><p class="muted small" style="margin:5px 0 0">${escapeHtml(source[String(rule?.event)] || "Configured event")} · From ${escapeHtml(rule?.fromEmail || defaultFrom)} · ${escapeHtml(previewSubject)}</p></div>${badge(rule?.enabled ? "ENABLED" : "DISABLED")}</summary><div class="panel-body">
    <form method="post" action="${basePath}/settings/email/rules">${csrfField(session)}
      <input type="hidden" name="event" value="${escapeHtml(String(rule?.event || "DEMO_BOOKED"))}">
      <input type="hidden" name="audience" value="${escapeHtml(audience)}">
      <div class="form-grid">
        <div class="field"><label>Send this message</label><select name="enabled"><option value="true"${rule?.enabled ? " selected" : ""}>Enabled</option><option value="false"${rule?.enabled ? "" : " selected"}>Disabled</option></select></div>
        <div class="field"><label>Sender name override</label><input name="fromName" value="${value("fromName")}" placeholder="Use delivery profile"></div>
        <div class="field"><label>From address override</label><input name="fromEmail" type="email" value="${value("fromEmail")}" placeholder="Use delivery profile"><span class="muted small">Must be verified in Resend. Blank uses the shared sender.</span></div>
        ${system ? `<div class="field full"><label>Recipient</label><input readonly value="${rule?.event === "FEE_REMINDER" ? "Parent email from the fee action" : "Account email from the sign-in action"}"><span class="muted small">Fixed by the sending action; templates cannot redirect account or parent messages.</span></div>` : `<div class="field full"><label>To</label><input name="to" required value="${recipientValue("to")}" placeholder="support@anekio.com"><span class="muted small">Separate multiple addresses with commas.</span></div><div class="field"><label>CC</label><input name="cc" value="${recipientValue("cc")}"></div><div class="field"><label>BCC</label><input name="bcc" value="${recipientValue("bcc")}"></div>`}
        <div class="field full"><label>Reply-to</label><input name="replyTo" value="${recipientValue("replyTo")}" placeholder="support@anekio.com"><span class="muted small">Replies to customer messages go to your existing Zoho inbox. Resend receiving stays off.</span></div>
        <div class="field full"><label>Subject</label><input name="subjectTemplate" required value="${value("subjectTemplate")}" placeholder="New demo request from {{schoolName}}"></div>
        <div class="field full"><label>Plain-text message</label><textarea name="textTemplate" placeholder="A school has requested a demo.">${value("textTemplate")}</textarea></div>
        <div class="field full"><label>HTML message</label><textarea name="htmlTemplate" placeholder="&lt;p&gt;A school has requested a demo.&lt;/p&gt;">${value("htmlTemplate")}</textarea><span class="muted small">HTML is stored as entered. Lead values are safely escaped when an email is rendered.</span></div>
      </div>
      <p class="muted small" style="margin:18px 0 0"><strong>Variables:</strong> {{schoolName}}, {{ownerName}}, {{ownerEmail}}, {{ownerPhone}}, {{city}}, {{topic}}, {{demoSlotLabel}}, {{trialDays}}, {{loginUrl}}, {{passwordResetUrl}}, {{code}}, {{resetUrl}}, {{studentName}}, {{title}}, {{amount}}, {{payUrl}}, {{leadUrl}}</p>
      <div class="form-actions"><button class="btn primary" type="submit">Save ${label.toLowerCase()}</button></div>
    </form>
    <div style="margin-top:22px;border-top:1px solid #e5e7eb;padding-top:18px"><strong>HTML preview</strong><p class="muted small">Sample values only. Save changes to refresh this preview; no email is sent.</p><p class="small"><strong>Subject:</strong> ${escapeHtml(previewSubject)}</p><iframe title="${escapeHtml(label)} HTML preview" sandbox="" srcdoc="${escapeHtml(preview || "<p>No HTML template yet.</p>")}" style="width:100%;height:340px;border:1px solid #d0d5dd;border-radius:10px;background:white"></iframe></div>
  </div></details>`;
}

function pipelineBar(orgs: { pipelineStage: string }[]) {
  return `<div class="pipeline">${PIPELINE_STAGES.map((stage) => `<div class="pipe"><strong>${orgs.filter((o) => o.pipelineStage === stage).length}</strong><span>${stage.replaceAll("_", " ")}</span></div>`).join("")}</div>`;
}

function orgTabs(basePath: string, id: string, tab: string, isLead: boolean) {
  const view = isLead ? "lead" : "org";
  const tabs = isLead
    ? [["overview", "Overview"], ["pipeline", "Pipeline"], ["activity", "Activity"], ["notes", "Notes"]]
    : [["overview", "Overview"], ["users", "Users"], ["subscription", "Subscription"], ["billing", "Billing"], ["onboarding", "Onboarding"], ["activity", "Activity"], ["notes", "Notes"]];
  return `<nav class="tabs">${tabs.map(([key, label]) => `<a class="${tab === key ? "active" : ""}" href="${baseUrl(basePath, { view, id, tab: key })}">${label}</a>`).join("")}</nav>`;
}

export function adminLoginHtml(basePath: string, error = "") {
  const configured = googleAdminAuthConfigured();
  const localLogin = localAdminLoginAvailable();
  return `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Sign in · Anekio Admin</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at top left,#ede9fe,transparent 38%),#f7f8fc;color:#182033;font-family:Inter,system-ui,sans-serif}.card{width:min(430px,100%);background:#fff;border:1px solid #e5e7eb;border-radius:20px;padding:32px;box-shadow:0 24px 60px rgba(17,24,39,.12)}.mark{width:46px;height:46px;border-radius:13px;display:grid;place-items:center;background:linear-gradient(135deg,#4f46e5,#7c3aed);color:#fff;font-size:22px;font-weight:900}h1{font-size:27px;margin:22px 0 8px}p{color:#667085;line-height:1.6}.btn{width:100%;display:flex;align-items:center;justify-content:center;border:0;border-radius:10px;padding:12px 16px;background:#4f46e5;color:#fff;text-decoration:none;font-weight:800;margin-top:16px;cursor:pointer}.note,.error{border-radius:10px;padding:12px;margin-top:16px;font-size:13px}.note{background:#f2f4f7;color:#475467}.error{background:#fef3f2;color:#b42318}.fine{font-size:12px;margin-top:18px}.local{display:grid;gap:12px;margin-top:20px;padding-top:20px;border-top:1px solid #e5e7eb}.local label{display:grid;gap:6px;font-size:12px;font-weight:750}.local input{width:100%;border:1px solid #d0d5dd;border-radius:9px;padding:11px;font:inherit}.local input:focus{outline:0;border-color:#4f46e5;box-shadow:0 0 0 3px #e0e7ff}.divider{text-align:center;color:#98a2b3;font-size:12px;margin-top:16px}</style></head><body><main class="card"><div class="mark">A</div><h1>Sign in to Anekio Admin</h1><p>Manage leads, organisations, subscriptions, invoices, payments, and onboarding.</p>${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}${localLogin ? `<form class="local" method="post" action="${basePath}/login"><strong>Local testing</strong><label>Allowed email<input name="email" type="email" required autocomplete="username" value="buildtogether.tech@gmail.com"></label><label>Password<input name="password" type="password" required autocomplete="current-password"></label><button class="btn" type="submit">Sign in locally</button></form>` : ""}${configured ? `${localLogin ? `<div class="divider">OR</div>` : ""}<a class="btn" href="${basePath}/auth/google">Continue with Google</a>` : localLogin ? "" : `<div class="note"><strong>Google sign-in needs configuration.</strong><br>Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, then register this portal's callback URL in Google Cloud.</div>`}<p class="fine">Access is limited to buildtogether.tech@gmail.com and verified @anekio.com / @anekio.in accounts.${localLogin ? " Local password sign-in is disabled automatically in production." : ""}</p></main></body></html>`;
}

export type SupportCodeResult = {
  code: string;
  userName: string;
  roleName: string;
  codeExpiresAt: Date;
  webUrl: string;
  appUrl: string;
};

const PORTAL_LABEL: Record<string, string> = { OFFICE: "Office", TEACHER: "Teacher", PARENT: "Parent", STUDENT: "Student" };

async function supportUsersPanel(input: { basePath: string; session: SaasAdminSession; orgId: string; userQ: string; result?: SupportCodeResult }) {
  const [users, sessions] = await Promise.all([supportUsersForOrg(input.orgId, input.userQ), recentSupportSessions(input.orgId)]);
  let resultHtml = "";
  if (input.result) {
    const qr = await QRCode.toDataURL(input.result.appUrl, { errorCorrectionLevel: "M", margin: 2, width: 220 });
    resultHtml = `<section class="panel" style="border-color:#c7d2fe"><div class="panel-head"><h2>Support login ready · ${escapeHtml(input.result.userName)}</h2>${badge("ACTIVE")}</div><div class="panel-body" style="display:flex;gap:24px;flex-wrap:wrap;align-items:center"><img alt="Scan with the phone camera to open the Anekio app" src="${qr}" width="180" height="180" style="border:1px solid var(--line);border-radius:12px"><div class="stack"><div class="muted small">One-time code · ${escapeHtml(input.result.roleName)} · expires ${dateTimeLabel(input.result.codeExpiresAt)}</div><div style="font:700 34px ui-monospace,Menlo,monospace;letter-spacing:4px">${escapeHtml(input.result.code)}</div><div class="muted small">Phone: scan the QR, or long-press the Anekio logo on the login screen and enter the code.<br>Web: open the link below. The code works once and expires in 5 minutes; the session lasts 60 minutes.</div><div class="actions"><a class="btn primary" target="_blank" rel="noopener" href="${escapeHtml(input.result.webUrl)}">Open on web</a></div></div></div></section>`;
  }
  const rows = users
    .map(
      (u) =>
        `<tr><td><strong>${escapeHtml(u.name)}</strong><div class="muted small">${escapeHtml(u.role.name)}</div></td><td>${badge(PORTAL_LABEL[u.role.portal] || u.role.portal)}</td><td>${escapeHtml(u.email || "—")}<div class="muted small">${escapeHtml(u.phone || "")}</div></td><td><form method="post" action="${input.basePath}/orgs/${encodeURIComponent(input.orgId)}/support-code" style="display:flex;gap:8px">${csrfField(input.session)}<input type="hidden" name="userId" value="${escapeHtml(u.id)}"><input name="reason" required maxlength="300" placeholder="Reason / ticket" style="min-width:150px"><button class="btn" type="submit">Log in as</button></form></td></tr>`
    )
    .join("");
  const searchForm = `<form method="get" action="${input.basePath || "/"}" style="display:flex;gap:8px"><input type="hidden" name="view" value="org"><input type="hidden" name="id" value="${escapeHtml(input.orgId)}"><input type="hidden" name="tab" value="users"><input name="uq" value="${escapeHtml(input.userQ)}" placeholder="Search name, email, phone"><button class="btn">Search</button></form>`;
  const usersHtml = `<section class="panel"><div class="panel-head"><h2>Users</h2>${searchForm}</div>${users.length ? `<div class="table-wrap"><table><thead><tr><th>User</th><th>Portal</th><th>Contact</th><th>Support login</th></tr></thead><tbody>${rows}</tbody></table></div>${users.length >= 200 ? `<div class="panel-body muted small">Showing the first 200. Search to narrow down.</div>` : ""}` : empty("No users found", input.userQ ? "Try a different search." : "This school has no users yet.")}</section>`;
  const sessionsHtml = `<section class="panel"><div class="panel-head"><h2>Recent support logins</h2></div><div class="panel-body"><ul class="activity">${sessions
    .map((x) => {
      const state = x.endedAt ? "Ended" : x.redeemedAt ? (x.expiresAt && x.expiresAt > new Date() ? "Active" : "Expired") : x.codeExpiresAt > new Date() ? "Code issued" : "Code unused";
      return `<li><strong>${escapeHtml(x.targetUser.name)}</strong> · ${escapeHtml(state)}<div class="muted small">${dateTimeLabel(x.createdAt)} · ${escapeHtml(x.adminEmail)} · ${escapeHtml(x.reason)}</div></li>`;
    })
    .join("") || "<li class=muted>No support logins yet.</li>"}</ul></div></section>`;
  return `${resultHtml}${usersHtml}${sessionsHtml}`;
}

/** Billing → Pricing: sellable plans used by payment links. */
const PRICING_CSS = `<style>
.pr-wrap{display:grid;gap:18px}
.pr-sec{background:#fff;border:1px solid var(--line);border-radius:16px;overflow:hidden}
.pr-sec-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:18px 20px;border-bottom:1px solid var(--line)}
.pr-sec-head h2{margin:0;font-size:17px;display:flex;align-items:center;gap:10px}.pr-sec-head h2 i{font-style:normal;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:#eef2ff;font-size:17px}
.pr-sec-head p{margin:4px 0 0 44px;color:var(--muted);font-size:13px;max-width:620px}
.pr-body{padding:18px 20px}
.pr-site{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:22px;align-items:start}
.pr-big{font-size:34px;font-weight:850;letter-spacing:-.03em;line-height:1}.pr-big small{font-size:15px;font-weight:650;color:var(--muted);letter-spacing:0}
.pr-min{margin-top:8px;color:#475467;font-size:13.5px}
.pr-calc{background:#f8fafc;border:1px solid var(--line);border-radius:14px;padding:16px;display:grid;gap:10px}
.pr-calc label{font-size:12px;font-weight:750;color:#344054}.pr-calc input{width:100%;border:1px solid #d0d5dd;border-radius:10px;padding:10px 12px;font-size:15px}
.pr-calc-out{font-size:24px;font-weight:850;letter-spacing:-.02em}.pr-calc-out small{display:block;font-size:12px;font-weight:600;color:var(--muted);letter-spacing:0;margin-top:2px}
.pr-chips{display:flex;flex-wrap:wrap;gap:6px}.pr-chips span{font-size:12px;font-weight:700;border-radius:8px;padding:4px 9px;background:#fff;border:1px solid var(--line);color:#475467}
.pr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
.pr-card{border:1px solid var(--line);border-radius:14px;padding:16px;display:grid;gap:8px;align-content:start;background:#fff}
.pr-card.off{background:#fafbfc;opacity:.7}
.pr-card-top{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}.pr-card-top strong{font-size:15px}
.pr-price{font-size:22px;font-weight:850;letter-spacing:-.02em}.pr-price small{font-size:12.5px;font-weight:650;color:var(--muted);letter-spacing:0}
.pr-meta{font-size:12.5px;color:var(--muted);line-height:1.5}
.pr-tag{font-size:11px;font-weight:800;border-radius:999px;padding:3px 8px;background:#f2f4f7;color:#475467;white-space:nowrap}.pr-tag.on{background:var(--greenbg);color:var(--green)}.pr-tag.trial{background:#f5f3ff;color:#6d28d9}.pr-tag.once{background:#fff7ed;color:#c2410c}
.pr-card form{margin:0}.pr-card .btn{padding:7px 11px;font-size:12.5px}
.pr-new{border:1.5px dashed #c7d2fe;background:#fafaff;display:grid;place-items:center;text-align:center;min-height:150px;cursor:pointer;color:var(--brand);font-weight:800}
.pr-new summary{list-style:none;cursor:pointer;width:100%;padding:12px}.pr-new summary::-webkit-details-marker{display:none}
.pr-new[open]{place-items:stretch;text-align:left;color:var(--ink);cursor:auto;grid-column:1/-1;background:#fff;border-style:solid;border-color:var(--line)}
.pr-new[open] summary{font-size:15px;padding:0 0 10px}
.pr-edit summary{list-style:none;cursor:pointer;display:inline-flex}.pr-edit summary::-webkit-details-marker{display:none}
.pr-edit[open] summary{margin-bottom:14px}
.pr-flow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:13px;color:#475467;background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.pr-flow b{background:#fff;border:1px solid var(--line);border-radius:8px;padding:3px 8px;color:var(--ink)}
.pl-addons{display:grid;gap:8px}.pl-addon{display:flex;align-items:center;gap:10px;border:1px solid var(--line);border-radius:10px;padding:9px 11px;font-size:13.5px}
.pl-addon input[type=checkbox]{width:17px;height:17px}.pl-addon .qty{width:70px;border:1px solid #d0d5dd;border-radius:8px;padding:5px 7px;margin-left:auto}
.pl-addon em{font-style:normal;font-weight:800;margin-left:auto}.pl-addon .qty+em{margin-left:8px}
@media(max-width:820px){.pr-site{grid-template-columns:1fr}.pr-sec-head p{margin-left:0}}
</style>`;

async function pricingPageHtml(basePath: string, session: SaasAdminSession) {
  const [p, plans, addons] = await Promise.all([getSitePricing(), listPlans(), listAddons()]);
  const examples = [100, 300, 500, 1000].map((n) => ({ n, q: quotePrice(p, n) }));
  const minStudents = p.perStudentMonthly ? Math.ceil(p.minimumYearly / (p.perStudentMonthly * 12)) : 0;
  const planCard = (pl: (typeof plans)[number]) => {
    const trial = pl.trialDays > 0;
    const toggle = `<form method="post" action="${basePath}/settings/plans">${csrfField(session)}<input type="hidden" name="action" value="toggle"><input type="hidden" name="id" value="${escapeHtml(pl.id)}"><input type="hidden" name="active" value="${pl.active ? "false" : "true"}"><button class="btn" type="submit">${pl.active ? "Switch off" : "Switch on"}</button></form>`;
    return `<div class="pr-card${pl.active ? "" : " off"}">
      <div class="pr-card-top"><strong>${escapeHtml(pl.name)}</strong><span class="pr-tag ${trial ? "trial" : pl.active ? "on" : ""}">${trial ? "Free trial" : pl.active ? "Active" : "Off"}</span></div>
      <div class="pr-price">${trial ? `Free <small>for ${pl.trialDays} days</small>` : `₹${pl.perStudentMonthly} <small>/ student / month</small>`}</div>
      <div class="pr-meta">${trial ? "No payment. The link creates the school straight away." : `Runs for <b>${escapeHtml(validityLabel(pl.validityMonths))}</b> per payment · minimum ${money(pl.minimumYearly)}`}</div>
      ${toggle}
    </div>`;
  };
  const addonCard = (a: (typeof addons)[number]) => {
    const toggle = `<form method="post" action="${basePath}/settings/addons">${csrfField(session)}<input type="hidden" name="action" value="toggle"><input type="hidden" name="id" value="${escapeHtml(a.id)}"><input type="hidden" name="active" value="${a.active ? "false" : "true"}"><button class="btn" type="submit">${a.active ? "Switch off" : "Switch on"}</button></form>`;
    return `<div class="pr-card${a.active ? "" : " off"}">
      <div class="pr-card-top"><strong>${escapeHtml(a.name)}</strong><span class="pr-tag once">${a.perUnit ? "Per piece" : "One-time"}</span></div>
      <div class="pr-price">${money(a.amount)} <small>${a.perUnit ? "each" : "once"}</small></div>
      <div class="pr-meta">${a.note ? escapeHtml(a.note) : "GST included. Paid once, never on renewal."}</div>
      ${toggle}
    </div>`;
  };
  return `${PRICING_CSS}${pageHead("Pricing", "Three things: the price on the website, the plans you sell on payment links, and one-time add-ons.")}
  <div class="pr-wrap">
    <div class="pr-flow">How a sale works: <b>Plan</b> + <b>Add-ons</b> (optional) + <b>Discount</b> (optional) → <a class="btn" href="${baseUrl(basePath, { view: "payment-links" })}">Make a payment link →</a></div>

    <section class="pr-sec">
      <div class="pr-sec-head"><div><h2><i>🌐</i>Website price</h2><p>What a new school sees on anekio.com and pays if it signs up by itself. Discounts never show here.</p></div></div>
      <div class="pr-body pr-site">
        <div>
          <div class="pr-big">₹${p.perStudentMonthly} <small>per student per month</small></div>
          <div class="pr-min">Billed yearly · minimum <b>${money(p.minimumYearly)}</b> a year${minStudents ? ` (schools under ${minStudents} students pay the minimum)` : ""}</div>
          <div class="pr-chips" style="margin-top:14px">${examples.map(({ n, q }) => `<span>${n} students → ${money(q.total)}/yr</span>`).join("")}</div>
          <details class="pr-edit" style="margin-top:16px"><summary class="btn">✏️ Change website price</summary>
            <form method="post" action="${basePath}/settings/pricing">${csrfField(session)}
              <input type="hidden" name="listPrice" value="${p.minimumYearly}"><input type="hidden" name="discountOn" value="false"><input type="hidden" name="discountType" value="AMOUNT"><input type="hidden" name="discountValue" value="0"><input type="hidden" name="billingPeriod" value="year"><input type="hidden" name="trialDays" value="${p.trialDays}">
              <div class="form-grid">
                <div class="field"><label>₹ per student per month</label><input name="perStudentMonthly" type="number" min="0" required value="${p.perStudentMonthly}"></div>
                <div class="field"><label>Minimum per year (₹)</label><input name="minimumYearly" type="number" min="0" required value="${p.minimumYearly}"></div>
                <div class="field"><label>Plan name on the website</label><input name="planName" required value="${escapeHtml(p.planName)}"></div>
                <div class="field"><label>Offer label (optional)</label><input name="offerLabel" value="${escapeHtml(p.offerLabel)}" placeholder="Early bird"></div>
              </div>
              <div class="form-actions"><button class="btn primary" type="submit">Publish on website</button></div>
            </form>
          </details>
        </div>
        <div class="pr-calc">
          <label for="pr-n">Try it: how many students?</label>
          <input id="pr-n" type="number" min="1" value="250" inputmode="numeric">
          <div class="pr-calc-out" id="pr-out"></div>
        </div>
      </div>
      <script>(function(){var n=document.getElementById("pr-n"),o=document.getElementById("pr-out"),r=${p.perStudentMonthly},m=${p.minimumYearly};function inr(x){return "₹"+Math.round(x).toLocaleString("en-IN");}function u(){var s=Math.max(0,Math.floor(+n.value||0)),y=Math.max(m,s*r*12);o.innerHTML=inr(y)+" / year<small>"+(s*r*12<m?"Minimum applies":s+" × ₹"+r+" × 12 months")+" · about "+inr(y/12)+" a month</small>";}n.addEventListener("input",u);u();})();</script>
    </section>

    <section class="pr-sec">
      <div class="pr-sec-head"><div><h2><i>📦</i>Plans</h2><p>What you sell on a payment link. Each payment keeps the school active for the plan's period; a 1-month plan renews month by month.</p></div><span class="pr-tag on">${plans.filter((x) => x.active).length} active</span></div>
      <div class="pr-body pr-grid">
        ${plans.map(planCard).join("")}
        <details class="pr-card pr-new"><summary>＋ New plan</summary>
          <form method="post" action="${basePath}/settings/plans">${csrfField(session)}
            <div class="form-grid">
              <div class="field"><label>Type</label><select name="planType" id="plan-type"><option value="PAID">Paid plan</option><option value="TRIAL">Free trial (no payment)</option></select></div>
              <div class="field"><label>Name</label><input name="name" required maxlength="60" placeholder="Monthly / Yearly / Onboarding month"></div>
              <div class="field plan-paid"><label>₹ per student per month</label><input name="perStudentMonthly" type="number" min="0" placeholder="15"></div>
              <div class="field plan-paid"><label>Runs for</label><select name="validityMonths"><option value="12">1 year</option><option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="24">2 years</option><option value="36">3 years</option></select></div>
              <div class="field plan-paid"><label>Minimum for that period (₹)</label><input name="minimumYearly" type="number" min="0" placeholder="12000"><span class="muted small">For a 1-month plan, the minimum for one month.</span></div>
              <div class="field plan-trial" style="display:none"><label>Trial length (days)</label><input name="trialDays" type="number" min="1" max="90" value="30"></div>
            </div>
            <script>(function(){var t=document.getElementById("plan-type");function u(){var tr=t.value==="TRIAL";document.querySelectorAll(".plan-paid").forEach(function(e){e.style.display=tr?"none":"";});document.querySelectorAll(".plan-trial").forEach(function(e){e.style.display=tr?"":"none";});var r=document.querySelector("[name=perStudentMonthly]");if(r)r.required=!tr;}t.addEventListener("change",u);u();})();</script>
            <div class="form-actions"><button class="btn primary" type="submit">Add plan</button></div>
          </form>
        </details>
      </div>
    </section>

    <section class="pr-sec">
      <div class="pr-sec-head"><div><h2><i>➕</i>Add-ons</h2><p>One-time charges you can put on a payment link: onboarding, a training visit, beacon devices. Paid once with the first payment, never again on renewal. Prices include GST.</p></div><span class="pr-tag once">${addons.filter((x) => x.active).length} active</span></div>
      <div class="pr-body pr-grid">
        ${addons.map(addonCard).join("")}
        <details class="pr-card pr-new"${addons.length ? "" : " open"}><summary>＋ New add-on</summary>
          <form method="post" action="${basePath}/settings/addons">${csrfField(session)}
            <div class="form-grid">
              <div class="field"><label>Name</label><input name="name" required maxlength="60" placeholder="Onboarding charge"></div>
              <div class="field"><label>Price (₹, GST included)</label><input name="amount" type="number" min="1" required placeholder="5000"></div>
              <div class="field"><label>Charged</label><select name="perUnit"><option value="0">Once</option><option value="1">Per piece (you set the quantity on the link)</option></select></div>
              <div class="field"><label>Note (optional)</label><input name="note" maxlength="120" placeholder="Setup, data import and staff training"></div>
            </div>
            <div class="form-actions"><button class="btn primary" type="submit">Add add-on</button></div>
          </form>
        </details>
      </div>
    </section>
  </div>`;
}


export async function adminPortalHtml(input: {
  basePath: string;
  session: SaasAdminSession;
  userQ?: string;
  supportCode?: SupportCodeResult;
  view?: string;
  id?: string;
  q?: string;
  tab?: string;
  flash?: string;
  error?: string;
  /** Marketing-site origin, for payment links. */
  publicOrigin?: string;
  /** Token of a payment link just created (highlighted in the list). */
  newLink?: string;
}) {
  const view = input.view === "coupons" ? "payment-links" : input.view || "dashboard";
  const tab = input.tab || "overview";
  const orgs = await prisma.saasOrg.findMany({
    where: input.q
      ? { OR: [{ schoolName: { contains: input.q } }, { ownerName: { contains: input.q } }, { ownerEmail: { contains: input.q } }, { ownerPhone: { contains: input.q } }] }
      : undefined,
    orderBy: { updatedAt: "desc" },
    include: {
      invoices: { orderBy: { createdAt: "desc" } },
      payments: { orderBy: { createdAt: "desc" }, take: 5 },
      subscriptions: { orderBy: { createdAt: "desc" } },
      followUps: { where: { status: "OPEN" }, orderBy: { dueOn: "asc" } },
      onboardingTasks: { orderBy: { sortOrder: "asc" } },
    },
  });
  const leads = orgs.filter((o) => !isCustomerOrg(o));
  const customers = orgs.filter((o) => isCustomerOrg(o));
  const allInvoices = await prisma.saasInvoice.findMany({ orderBy: { createdAt: "desc" }, include: { org: true }, take: 100 });
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const weekStart = new Date();
  weekStart.setUTCDate(weekStart.getUTCDate() - 7);
  const monthPayments = await prisma.saasPayment.aggregate({ where: { status: "PAID", paidAt: { gte: monthStart } }, _sum: { amount: true } });
  const demosThisWeek = await prisma.saasDemo.count({ where: { scheduledAt: { gte: weekStart } } });
  const openFollowUps = await prisma.saasFollowUp.findMany({ where: { status: "OPEN" }, include: { org: true }, orderBy: { dueOn: "asc" }, take: 50 });
  const subscriptions = await prisma.saasSubscription.findMany({ orderBy: { createdAt: "desc" }, include: { org: true }, take: 100 });
  let body = "";

  if (view === "dashboard") {
    const paymentDue = orgs.filter((o) => o.pipelineStage === "PAYMENT" || o.paymentStatus === "PENDING" || o.invoices.some((i) => !["DRAFT", "PAID", "VOID"].includes(i.status)));
    const onboardingQueue = customers.filter((o) => o.onboardingStatus !== "COMPLETE");
    const followOrgIds = new Set(openFollowUps.map((f) => f.orgId));
    const attention = orgs.filter((o) => paymentDue.some((p) => p.id === o.id) || o.lifecycle === "TRIAL" || followOrgIds.has(o.id)).slice(0, 8);
    const recentCustomers = customers.slice(0, 8);
    const newestPaid = customers.find((o) => o.paymentStatus === "PAID" && o.lifecycle === "CUSTOMER");
    body = `<div class="hello"><h1>${greetingFor()}, ${escapeHtml(firstName(input.session.email))}</h1><p class="muted">Here's what needs your attention today.</p></div>
      <section class="grid4">
        <div class="metric"><span>Total schools</span><strong>${orgs.length}</strong></div>
        <div class="metric"><span>Active subscriptions</span><strong>${orgs.filter((o) => o.subscriptionStatus === "ACTIVE").length}</strong></div>
        <div class="metric"><span>Trials</span><strong>${orgs.filter((o) => o.lifecycle === "TRIAL" || o.subscriptionStatus === "TRIAL").length}</strong></div>
        <div class="metric"><span>New leads</span><strong>${leads.filter((o) => o.pipelineStage === "NEW").length}</strong></div>
        <div class="metric"><span>Demos this week</span><strong>${demosThisWeek}</strong></div>
        <div class="metric"><span>Revenue</span><strong>${money(monthPayments._sum.amount || 0)}</strong></div>
        <div class="metric"><span>Payment due</span><strong>${paymentDue.length}</strong></div>
        <div class="metric"><span>Onboarding</span><strong>${onboardingQueue.length}</strong></div>
      </section>
      ${newestPaid ? `<section class="panel"><div class="panel-head"><h2>New customer 🎉</h2>${badge("PAID")}</div><div class="panel-body"><strong>${escapeHtml(newestPaid.schoolName)}</strong><div class="form-grid" style="margin-top:12px"><div><span class="muted small">Plan</span><div>${escapeHtml(newestPaid.plan)}</div></div><div><span class="muted small">Amount</span><div>${money(newestPaid.monthlyPrice)} / year</div></div><div><span class="muted small">Subscription</span><div>${badge(newestPaid.subscriptionStatus)}</div></div><div><span class="muted small">Onboarding</span><div>${badge(newestPaid.onboardingStatus)}</div></div><div><span class="muted small">Account manager</span><div>${escapeHtml(newestPaid.assignedOwner || "Unassigned")}</div></div></div><div class="actions" style="margin-top:14px"><a class="btn primary" href="${baseUrl(input.basePath, { view: "org", id: newestPaid.id, tab: "onboarding" })}">Start onboarding →</a></div></div></section>` : ""}
      <section class="panel"><div class="panel-head"><h2>Sales pipeline</h2><a class="small muted" href="${baseUrl(input.basePath, { view: "deals" })}">Open board →</a></div><div class="panel-body">${pipelineBar(orgs)}</div></section>
      <div class="split">
        <section class="panel"><div class="panel-head"><h2>Needs attention</h2></div>${attention.length ? `<div class="table-wrap"><table><thead><tr><th>School</th><th>Why</th><th>Next action</th></tr></thead><tbody>${attention
          .map((o) => `<tr><td><a href="${baseUrl(input.basePath, { view: isCustomerOrg(o) ? "org" : "lead", id: o.id })}"><strong>${escapeHtml(o.schoolName)}</strong></a></td><td>${badge(o.pipelineStage || o.subscriptionStatus)}</td><td>${escapeHtml(o.followUps?.[0]?.nextAction || o.followUpStatus.replaceAll("_", " "))}</td></tr>`)
          .join("")}</tbody></table></div>` : empty("Everything is clear", "No schools need attention right now.")}</section>
        <div>
          <section class="panel"><div class="panel-head"><h2>Onboarding</h2><a class="small muted" href="${baseUrl(input.basePath, { view: "onboarding" })}">View all →</a></div>${onboardingQueue.length ? `<div class="panel-body stack">${onboardingQueue
            .slice(0, 5)
            .map((o) => {
              const total = o.onboardingTasks.length || 8;
              const done = o.onboardingTasks.filter((t) => t.done).length;
              const pct = Math.round((done / total) * 100);
              return `<a href="${baseUrl(input.basePath, { view: "org", id: o.id, tab: "onboarding" })}"><strong>${escapeHtml(o.schoolName)}</strong><div class="progress" style="margin-top:6px"><b style="width:${pct}%"></b></div><div class="muted small">${pct}%</div></a>`;
            })
            .join("")}</div>` : empty("No onboarding queue", "New customers appear here after payment.")}</section>
        </div>
      </div>
      <section class="panel"><div class="panel-head"><h2>Recent customers</h2></div>${recentCustomers.length ? `<div class="table-wrap"><table><thead><tr><th>School</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead><tbody>${recentCustomers
        .map((o) => `<tr><td><a href="${baseUrl(input.basePath, { view: "org", id: o.id })}"><strong>${escapeHtml(o.schoolName)}</strong></a></td><td>${escapeHtml(o.plan)}</td><td class="num">${o.monthlyPrice ? money(o.monthlyPrice) : "—"}</td><td>${badge(o.subscriptionStatus)}</td></tr>`)
        .join("")}</tbody></table></div>` : empty("No customers yet", "Won deals become organisations here.")}</section>`;
  } else if (view === "leads" || view === "new-lead") {
    if (view === "new-lead") body = `${pageHead("Add lead", "Capture a school before they become a paying organisation.")}<section class="panel"><div class="panel-body">${orgForm(input.basePath, input.session, undefined, true, await getSitePricing())}</div></section>`;
    else
      body = `${pageHead("Leads", input.q ? `Search results for “${input.q}”` : "Website demos and outbound schools still in CRM. Schools on a trial move to Organisations.", `<a class="btn primary" href="${baseUrl(input.basePath, { view: "new-lead" })}">＋ Add lead</a>`)}<section class="panel"><div class="table-wrap">${leads.length ? `<table><thead><tr><th>School</th><th>Contact</th><th>Source</th><th>Stage</th><th>Students</th><th>Owner</th></tr></thead><tbody>${leads
        .map(
          (o) =>
            `<tr><td><a href="${baseUrl(input.basePath, { view: "lead", id: o.id })}"><strong>${escapeHtml(o.schoolName)}</strong><div class="muted small">${escapeHtml(o.city || "")}</div></a></td><td>${escapeHtml(o.ownerName)}<div class="muted small">${escapeHtml(o.ownerPhone)}</div></td><td>${escapeHtml(o.source.replaceAll("_", " "))}</td><td>${badge(o.pipelineStage)}</td><td>${o.studentCount ?? "—"}</td><td>${escapeHtml(o.assignedOwner || "Unassigned")}</td></tr>`
        )
        .join("")}</tbody></table>` : empty("No leads yet", "Book Demo and Start Trial on the website land here.", `<a class="btn primary" href="${baseUrl(input.basePath, { view: "new-lead" })}">Add lead</a>`)}</div></section>`;
  } else if (view === "deals") {
    const stages = PIPELINE_STAGES.filter((s) => s !== "WON");
    body = `${pageHead("Deals", "Move schools through New → Contacted → Demo → Qualified → Proposal → Payment.")}<section class="panel"><div class="kanban">${stages
      .map((stage) => `<div class="kanban-col"><h3>${stage} · ${orgs.filter((o) => o.pipelineStage === stage).length}</h3>${orgs
        .filter((o) => o.pipelineStage === stage)
        .map(
          (o) =>
            `<a class="card-mini" href="${baseUrl(input.basePath, { view: isCustomerOrg(o) ? "org" : "lead", id: o.id })}"><strong>${escapeHtml(o.schoolName)}</strong><div class="muted small">${escapeHtml(o.ownerName)}</div><form method="post" action="${input.basePath}/crm/${o.id}/stage" style="margin-top:8px">${csrfField(input.session)}<select name="stage" onchange="this.form.submit()">${PIPELINE_STAGES.map((s) => `<option${s === o.pipelineStage ? " selected" : ""}>${s}</option>`).join("")}</select></form></a>`
        )
        .join("")}</div>`)
      .join("")}</div></section>`;
  } else if (view === "demos") {
    const demos = await prisma.saasDemo.findMany({ orderBy: { scheduledAt: "desc" }, include: { org: true }, take: 80 });
    body = `${pageHead("Demos", "Scheduled and completed product demos.")}<section class="panel"><div class="table-wrap">${demos.length ? `<table><thead><tr><th>When</th><th>School</th><th>Owner</th><th>Status</th><th></th></tr></thead><tbody>${demos
      .map(
        (d) =>
          `<tr><td>${dateTimeLabel(d.scheduledAt)}</td><td><a href="${baseUrl(input.basePath, { view: "lead", id: d.orgId })}">${escapeHtml(d.org.schoolName)}</a></td><td>${escapeHtml(d.assignedTo || d.org.assignedOwner || "Unassigned")}</td><td>${badge(d.status)}</td><td>${d.status === "SCHEDULED" ? `<form method="post" action="${input.basePath}/crm/demos/${d.id}/complete">${csrfField(input.session)}<button class="btn">Mark completed</button></form>` : ""}</td></tr>`
      )
      .join("")}</tbody></table>` : empty("No demos yet", "Schedule a demo from a lead page.")}</div></section>`;
  } else if (view === "partners") {
    const status = PARTNER_STATUSES.includes((input.tab || "") as never) ? input.tab : "";
    const rows = await listPartnerApplications(status);
    const counts = await prisma.partnerApplication.groupBy({ by: ["status"], _count: { _all: true } });
    const count = (s: string) => counts.find((c) => c.status === s)?._count._all || 0;
    const total = counts.reduce((n, c) => n + c._count._all, 0);
    const filterLink = (s: string, label: string, n: number) =>
      `<a class="btn${status === s ? " primary" : ""}" href="${baseUrl(input.basePath, s ? { view: "partners", tab: s } : { view: "partners" })}">${label} · ${n}</a>`;
    const roleLabel = (r: string) => PARTNER_ROLES.find(([k]) => k === r)?.[1] || r;
    body = `${pageHead("Partners", "Applications from anekio.com/partners. Call them, then approve and give a code.", `<a class="btn" href="/partners" target="_blank" rel="noopener">Open partner page ↗</a>`)}<div class="actions" style="margin-bottom:14px">${filterLink("", "All", total)}${PARTNER_STATUSES.map((s) => filterLink(s, s.charAt(0) + s.slice(1).toLowerCase(), count(s))).join("")}</div><section class="panel"><div class="table-wrap">${rows.length ? `<table><thead><tr><th>Applied</th><th>Partner</th><th>Who</th><th>Reach</th><th>Status & notes</th></tr></thead><tbody>${rows
      .map(
        (p) =>
          `<tr><td class="small muted">${dateTimeLabel(p.createdAt)}</td><td><strong>${escapeHtml(p.name)}</strong><div class="small"><a href="https://wa.me/91${escapeHtml(p.phone)}" target="_blank" rel="noopener">${escapeHtml(p.phone)}</a>${p.email ? ` · ${escapeHtml(p.email)}` : ""}</div><div class="muted small">${escapeHtml(p.city || "City not given")}</div></td><td>${escapeHtml(roleLabel(p.role))}${p.schoolName ? `<div class="muted small">${escapeHtml(p.schoolName)}</div>` : ""}</td><td>${escapeHtml(p.schoolsKnown || "—")}${p.firstSchools ? `<div class="muted small" style="max-width:260px;white-space:pre-wrap">${escapeHtml(p.firstSchools)}</div>` : ""}</td><td><form method="post" action="${input.basePath}/partners/${encodeURIComponent(p.id)}" class="stack" style="min-width:240px">${csrfField(input.session)}<input type="hidden" name="tab" value="${escapeHtml(status || "")}"><div class="actions">${badge(p.status)}<select name="status">${PARTNER_STATUSES.map((s) => `<option${s === p.status ? " selected" : ""}>${s}</option>`).join("")}</select><input name="code" placeholder="Code e.g. RAHUL25" value="${escapeHtml(p.code)}" style="max-width:150px"></div><textarea name="notes" placeholder="Notes" rows="2">${escapeHtml(p.notes)}</textarea><button class="btn">Save</button></form></td></tr>`
      )
      .join("")}</tbody></table>` : empty("No partner applications yet", "Share anekio.com/partners. Applications show up here.")}</div></section>`;
  } else if (view === "organisations" || view === "new-org") {
    if (view === "new-org") body = `${pageHead("Add organisation", "Create the customer record. Subscription stays a separate object.")}<section class="panel"><div class="panel-body">${orgForm(input.basePath, input.session, undefined, false, await getSitePricing())}</div></section>`;
    else
      body = `${pageHead("Organisations", input.q ? `Search results for “${input.q}”` : "Trial, paying, and onboarded schools. The organisation stays the same when the plan changes.", `<a class="btn primary" href="${baseUrl(input.basePath, { view: "new-org" })}">＋ Add organisation</a>`)}<section class="panel"><div class="table-wrap">${customers.length || input.q ? `<table><thead><tr><th>Organisation</th><th>Contact</th><th>Subscription</th><th>Plan</th><th>Onboarding</th></tr></thead><tbody>${(input.q ? orgs : customers)
        .map(
          (o) =>
            `<tr><td><a href="${baseUrl(input.basePath, { view: isCustomerOrg(o) ? "org" : "lead", id: o.id })}"><strong>${escapeHtml(o.schoolName)}</strong><div class="muted small">${escapeHtml(o.city || "City not added")}</div></a></td><td>${escapeHtml(o.ownerName)}<div class="muted small">${escapeHtml(o.ownerEmail)}</div></td><td>${badge(o.subscriptionStatus)}</td><td>${escapeHtml(o.plan)}<div class="muted small">${money(o.monthlyPrice)}</div></td><td>${badge(o.onboardingStatus)}</td></tr>`
        )
        .join("")}</tbody></table>` : empty("No organisations yet", "Leads convert here after payment.", `<a class="btn primary" href="${baseUrl(input.basePath, { view: "new-org" })}">Add organisation</a>`)}</div></section>`;
  } else if (view === "org" || view === "edit-org" || view === "lead") {
    const org = await prisma.saasOrg.findUnique({
      where: { id: input.id || "" },
      include: {
        invoices: { orderBy: { createdAt: "desc" } },
        payments: { orderBy: { createdAt: "desc" } },
        auditEvents: { orderBy: { createdAt: "desc" }, take: 40 },
        subscriptions: { orderBy: { createdAt: "desc" } },
        demos: { orderBy: { scheduledAt: "desc" } },
        followUps: { orderBy: { dueOn: "asc" } },
        onboardingTasks: { orderBy: { sortOrder: "asc" } },
      },
    });
    if (!org) body = pageHead("Not found", "The requested school is unavailable.");
    else if (view === "edit-org") body = `${pageHead(`Edit ${org.schoolName}`, "Update contact, commercial, billing, and follow-up information.")}<section class="panel"><div class="panel-body">${orgForm(input.basePath, input.session, org, !isCustomerOrg(org), await getSitePricing(), isCustomerOrg(org) ? { active: await activeStudents(org.id) } : undefined)}</div></section>`;
    else {
      const isLead = view === "lead";
      const currentSub = org.subscriptions.find((s) => ["ACTIVE", "TRIAL"].includes(s.status)) || org.subscriptions[0];
      const tasks = org.onboardingTasks;
      const pct = tasks.length ? Math.round((tasks.filter((t) => t.done).length / tasks.length) * 100) : 0;
      const header = `<section class="detail-head"><div><div class="muted small">${isLead ? "LEAD" : "ORGANISATION"} · Customer since ${dateLabel(org.customerSince || org.createdAt)}</div><h1>${escapeHtml(org.schoolName)}</h1><div class="actions">${badge(isLead ? "LEAD" : org.subscriptionStatus)} ${badge(org.pipelineStage)}</div></div><div class="detail-stats"><div><span>Plan</span><strong>${escapeHtml(org.plan || "—")}</strong></div><div><span>Price</span><strong>${org.monthlyPrice ? `${money(org.monthlyPrice)} / ${validityLabel(monthsForCycle(currentSub?.cycle)).replace(/^1 /, "")} · locked` : "Website price"}</strong></div><div><span>Manager</span><strong>${escapeHtml(org.assignedOwner || "Unassigned")}</strong></div></div><div class="actions"><a class="btn" href="${baseUrl(input.basePath, { view: "edit-org", id: org.id })}">Edit</a>${isLead ? `<form method="post" action="${input.basePath}/crm/${org.id}/stage">${csrfField(input.session)}<input type="hidden" name="stage" value="PAYMENT"><button class="btn">Convert to payment</button></form>` : `<a class="btn primary" href="${baseUrl(input.basePath, { view: "new-invoice", id: org.id })}">Create invoice</a>`}</div></section>${orgTabs(input.basePath, org.id, tab, isLead)}`;
      let panel = "";
      if (tab === "users" && !isLead) {
        panel = await supportUsersPanel({ basePath: input.basePath, session: input.session, orgId: org.id, userQ: input.userQ || "", result: input.supportCode });
      } else if (tab === "subscription") {
        panel = `<section class="panel"><div class="panel-head"><h2>Subscription</h2></div><div class="panel-body">${currentSub ? `<strong>${escapeHtml(currentSub.plan)}</strong><p>${money(currentSub.amount)} / ${escapeHtml(currentSub.cycle.toLowerCase())}</p><div class="form-grid"><div><span class="muted small">Status</span><div>${badge(currentSub.status)}</div></div><div><span class="muted small">Started</span><div>${dateLabel(currentSub.startedAt)}</div></div><div><span class="muted small">Renews</span><div>${dateLabel(currentSub.renewsAt)}</div></div><div><span class="muted small">Payment</span><div>${badge(currentSub.paymentStatus)}</div></div></div><div class="actions" style="margin-top:16px"><form method="post" action="${input.basePath}/crm/${org.id}/plan">${csrfField(input.session)}<div class="form-grid"><div class="field"><label>Change plan</label><input name="plan" value="${escapeHtml(currentSub.plan)}"></div><div class="field"><label>Amount</label><input name="amount" type="number" value="${currentSub.amount}"></div><div class="field"><label>${currentSub.status === "TRIAL" ? "Trial ends on" : "Expires on"}</label><input name="endsOn" type="date" value="${dateInput(currentSub.renewsAt || org.renewalOn)}"><span class="muted small">Move it to extend or shorten. The app locks ${RENEWAL_GRACE_DAYS} days after this date.</span></div></div><button class="btn" style="margin-top:10px">Save plan</button></form><form method="post" action="${input.basePath}/crm/${org.id}/cancel" onsubmit="return confirm('Cancel this subscription?')">${csrfField(input.session)}<button class="btn danger">Cancel subscription</button></form></div>` : empty("No subscription", "A subscription is created when a trial starts or payment succeeds.")}<h3 style="margin-top:24px">History</h3><div class="stepper">${org.subscriptions.map((s) => `<div class="on"><strong>${escapeHtml(s.plan)}</strong> ${badge(s.status)}<div class="muted small">${escapeHtml(s.history || dateLabel(s.startedAt))}</div></div>`).join("") || "<div>No history yet.</div>"}</div></div></section>`;
      } else if (tab === "billing") {
        panel = `<section class="panel"><div class="panel-head"><h2>Invoices</h2><a class="btn" href="${baseUrl(input.basePath, { view: "new-invoice", id: org.id })}">＋ New invoice</a></div>${org.invoices.length ? `<div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>${org.invoices.map((i) => `<tr><td><a href="${baseUrl(input.basePath, { view: "invoice", id: i.id })}"><strong>${escapeHtml(i.number)}</strong></a></td><td>${dateLabel(i.issueDate)}</td><td class="num">${money(i.total)}</td><td>${badge(i.status)}</td></tr>`).join("")}</tbody></table></div>` : empty("No invoices", "Create an invoice when commercial terms are ready.")}</section>`;
      } else if (tab === "onboarding") {
        panel = `<section class="panel"><div class="panel-head"><h2>Onboarding ${pct}%</h2><form method="post" action="${input.basePath}/crm/${org.id}/onboarding/start">${csrfField(input.session)}<button class="btn primary">Start onboarding</button></form></div><div class="panel-body"><div class="progress"><b style="width:${pct}%"></b></div><div class="stack" style="margin-top:16px">${(tasks.length ? tasks : []).map((t) => `<form class="check" method="post" action="${input.basePath}/crm/${org.id}/onboarding/${encodeURIComponent(t.key)}">${csrfField(input.session)}<button class="btn" type="submit">${t.done ? "✓" : "○"}</button><span>${escapeHtml(t.label)}</span></form>`).join("") || empty("Not started", "Start onboarding after payment.")}<div class="muted" style="margin-top:16px">Account manager: ${escapeHtml(org.assignedOwner || "Unassigned")}</div></div></div></section>`;
      } else if (tab === "activity") {
        panel = `<section class="panel"><div class="panel-head"><h2>Activity</h2></div><div class="panel-body"><ul class="activity">${org.auditEvents.map((e) => `<li>${activityIcon(e.action)} <strong>${escapeHtml(e.action.replaceAll("_", " "))}</strong><div class="muted small">${dateTimeLabel(e.createdAt)} · ${escapeHtml(e.actorEmail)}</div>${e.detail ? `<div class="small">${escapeHtml(e.detail)}</div>` : ""}</li>`).join("") || "<li class=muted>No activity yet.</li>"}</ul></div></section>`;
      } else if (tab === "notes" || tab === "pipeline") {
        panel = `<div class="split"><section class="panel"><div class="panel-head"><h2>${isLead ? "Pipeline" : "Notes"}</h2></div><div class="panel-body">${isLead ? `<div class="stepper">${PIPELINE_STAGES.map((s) => `<div class="${PIPELINE_STAGES.indexOf(s as (typeof PIPELINE_STAGES)[number]) <= PIPELINE_STAGES.indexOf(org.pipelineStage as (typeof PIPELINE_STAGES)[number]) ? "on" : ""}">${badge(s)}</div>`).join("")}</div><form method="post" action="${input.basePath}/crm/${org.id}/stage" style="margin-top:16px">${csrfField(input.session)}<div class="field"><label>Move stage</label><select name="stage">${PIPELINE_STAGES.map((s) => `<option${s === org.pipelineStage ? " selected" : ""}>${s}</option>`).join("")}</select></div><button class="btn primary" style="margin-top:10px">Update pipeline</button></form>` : ""}<form method="post" action="${input.basePath}/crm/${org.id}/notes" style="margin-top:18px">${csrfField(input.session)}<div class="field"><label>Add note</label><textarea name="note" required></textarea></div><button class="btn" style="margin-top:8px">Save note</button></form><pre class="muted" style="white-space:pre-wrap;margin-top:16px">${escapeHtml(org.notes || "No notes yet.")}</pre></div></section><section class="panel"><div class="panel-head"><h2>Next action</h2></div><div class="panel-body stack"><div><strong>${escapeHtml(org.followUps.find((f) => f.status === "OPEN")?.title || "No open follow-up")}</strong><div class="muted small">${dateLabel(org.followUps.find((f) => f.status === "OPEN")?.dueOn)} · ${escapeHtml(org.assignedOwner || "Unassigned")}</div></div><form method="post" action="${input.basePath}/crm/${org.id}/demos">${csrfField(input.session)}<div class="field"><label>Schedule demo</label><input name="scheduledAt" type="datetime-local" required></div><button class="btn" style="margin-top:8px">Open demo</button></form><form method="post" action="${input.basePath}/crm/${org.id}/followups">${csrfField(input.session)}<div class="field"><label>Add follow-up</label><input name="title" required placeholder="Call principal"></div><div class="field"><label>Due</label><input name="dueOn" type="date" required></div><button class="btn" style="margin-top:8px">Add follow-up</button></form></div></section></div>`;
      } else {
        panel = `<div class="split"><div><section class="panel"><div class="panel-head"><h2>School information</h2></div><div class="panel-body form-grid"><div><span class="muted small">School name</span><strong>${escapeHtml(org.schoolName)}</strong></div><div><span class="muted small">Contact</span><strong>${escapeHtml(org.ownerName)}</strong></div><div><span class="muted small">Phone</span><div>${escapeHtml(org.ownerPhone)}</div></div><div><span class="muted small">Email</span><div>${escapeHtml(org.ownerEmail)}</div></div><div><span class="muted small">City</span><div>${escapeHtml(org.city || "—")}</div></div><div><span class="muted small">State</span><div>${escapeHtml(org.billingState || "—")}</div></div><div><span class="muted small">Students</span><div>${org.studentCount ?? "—"}</div></div><div><span class="muted small">Teachers</span><div>${org.teacherCount ?? "—"}</div></div><div><span class="muted small">Source</span><div>${escapeHtml(org.source.replaceAll("_", " "))}</div></div><div><span class="muted small">Interested in</span><div>${escapeHtml(org.interestedIn || "—")}</div></div></div></section><section class="panel"><div class="panel-head"><h2>Account status</h2></div><div class="panel-body form-grid"><div><span class="muted small">Subscription</span><div>${badge(org.subscriptionStatus)}</div></div><div><span class="muted small">Plan</span><div>${escapeHtml(org.plan)}</div></div><div><span class="muted small">Started</span><div>${dateLabel(org.subscriptionStart)}</div></div><div><span class="muted small">Expires</span><div>${dateLabel(org.renewalOn)}</div></div><div><span class="muted small">Onboarding</span><div>${pct}%</div></div><div><span class="muted small">Account manager</span><div>${escapeHtml(org.assignedOwner || "Unassigned")}</div></div></div></section>${featuresPanel(input.basePath, input.session, org.id, org.features)}</div><section class="panel"><div class="panel-head"><h2>Activity</h2></div><div class="panel-body"><ul class="activity">${org.auditEvents.slice(0, 8).map((e) => `<li>${activityIcon(e.action)} <strong>${escapeHtml(e.action.replaceAll("_", " "))}</strong><div class="muted small">${dateTimeLabel(e.createdAt)}</div></li>`).join("") || "<li class=muted>No activity yet.</li>"}</ul></div></section></div>`;
      }
      body = `${header}${panel}`;
    }
  } else if (view === "subscriptions") {
    body = `${pageHead("Subscriptions", "Plans live on the organisation. Changing plan does not create a new school.")}<section class="panel"><div class="table-wrap">${subscriptions.length ? `<table><thead><tr><th>School</th><th>Plan</th><th>Amount</th><th>Status</th><th>Renews</th></tr></thead><tbody>${subscriptions.map((s) => `<tr><td><a href="${baseUrl(input.basePath, { view: "org", id: s.orgId, tab: "subscription" })}">${escapeHtml(s.org.schoolName)}</a></td><td>${escapeHtml(s.plan)}</td><td class="num">${money(s.amount)}</td><td>${badge(s.status)}</td><td>${dateLabel(s.renewsAt)}</td></tr>`).join("")}</tbody></table>` : empty("No subscriptions", "Trials and paid plans appear here.")}</div></section>`;
  } else if (view === "new-invoice") {
    const org = await prisma.saasOrg.findUnique({ where: { id: input.id || "" } });
    const today = new Date();
    const due = new Date(today);
    due.setDate(due.getDate() + 7);
    body = org
      ? `${pageHead("Create invoice", `Draft a new invoice for ${org.schoolName}.`)}<section class="panel"><div class="panel-body"><form method="post" action="${input.basePath}/orgs/${encodeURIComponent(org.id)}/invoices">${csrfField(input.session)}<div class="form-grid"><div class="field"><label>Invoice date *</label><input name="issueDate" type="date" required value="${dateInput(today)}"></div><div class="field"><label>Due date *</label><input name="dueDate" type="date" required value="${dateInput(due)}"></div><div class="field full"><label>Description *</label><input name="description" required placeholder="Anekio school ERP subscription"></div><div class="field"><label>Quantity *</label><input name="quantity" type="number" min="1" required value="1"></div><div class="field"><label>Unit price (₹) *</label><input name="unitPrice" type="number" min="1" required value="${org.monthlyPrice || 14999}"></div><div class="field"><label>GST rate (%)</label><select name="taxPercent"><option value="0">No GST</option><option value="18" selected>18%</option></select></div><div class="field full"><label>Invoice note</label><textarea name="notes"></textarea></div></div><div class="form-actions"><a class="btn" href="${baseUrl(input.basePath, { view: "org", id: org.id, tab: "billing" })}">Cancel</a><button class="btn primary" type="submit">Save draft</button></div></form></div></section>`
      : pageHead("Organisation not found", "Choose an organisation before creating an invoice.");
  } else if (view === "invoice") {
    const invoice = await prisma.saasInvoice.findUnique({ where: { id: input.id || "" }, include: { org: true, payments: { orderBy: { createdAt: "desc" } } } });
    if (!invoice) body = pageHead("Invoice not found", "The requested invoice is unavailable.");
    else {
      const balance = invoice.total - invoice.paidAmount;
      body = `${pageHead(invoice.number, `${invoice.org.schoolName} · ${dateLabel(invoice.issueDate)}`, `<div class="actions"><a class="btn" target="_blank" href="${input.basePath}/invoices/${invoice.id}/print">Download invoice</a>${invoice.status === "DRAFT" ? `<form method="post" action="${input.basePath}/invoices/${invoice.id}/issue">${csrfField(input.session)}<button class="btn primary">Issue invoice</button></form>` : ""}</div>`)}<div class="split"><section class="panel"><div class="panel-head"><h2>Invoice</h2>${badge(invoice.status)}</div><div class="panel-body"><p><span class="muted">School</span><br><strong>${escapeHtml(invoice.org.schoolName)}</strong></p><p><span class="muted">Plan</span><br>${escapeHtml(invoice.description)}</p><div class="stack" style="width:min(320px,100%);margin-left:auto"><div style="display:flex;justify-content:space-between"><span class="muted">Subtotal</span><strong>${money(invoice.subtotal)}</strong></div><div style="display:flex;justify-content:space-between"><span class="muted">GST</span><strong>${money(invoice.taxAmount)}</strong></div><div style="display:flex;justify-content:space-between;font-size:18px"><span>Total</span><strong>${money(invoice.total)}</strong></div><div style="display:flex;justify-content:space-between"><span class="muted">Payment</span><strong>${badge(invoice.status)}</strong></div>${invoice.payments[0]?.paymentId ? `<div class="muted small">Transaction ${escapeHtml(invoice.payments[0].paymentId)}</div>` : ""}</div></div></section><div>${!["DRAFT", "PAID", "VOID"].includes(invoice.status) ? `<section class="panel" style="margin-top:0"><div class="panel-head"><h2>Record payment</h2></div><div class="panel-body"><form method="post" action="${input.basePath}/invoices/${invoice.id}/payments">${csrfField(input.session)}<div class="stack"><div class="field"><label>Amount (₹)</label><input name="amount" type="number" min="1" max="${balance}" required value="${balance}"></div><div class="field"><label>Payment date</label><input name="paidAt" type="date" required value="${dateInput(new Date())}"></div><div class="field"><label>Method</label><select name="method"><option>BANK_TRANSFER</option><option>UPI</option><option>RAZORPAY</option></select></div><div class="field"><label>Reference / UTR</label><input name="reference"></div><button class="btn primary" type="submit">Record payment</button></div></form></div></section>` : ""}<section class="panel"><div class="panel-head"><h2>Payments</h2></div>${invoice.payments.length ? `<div class="panel-body stack">${invoice.payments.map((p) => `<div><strong>${money(p.amount)}</strong> ${badge(p.status)}<div class="muted small">${dateLabel(p.paidAt)} · ${escapeHtml(p.provider)}</div></div>`).join("")}</div>` : empty("No payments", "Payments recorded against this invoice appear here.")}</section></div></div>`;
    }
  } else if (view === "invoices") {
    body = `${pageHead("Invoices", "Track draft, issued, paid, and overdue invoices.")}<section class="panel"><div class="table-wrap">${allInvoices.length ? `<table><thead><tr><th>Invoice</th><th>Organisation</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>${allInvoices.map((i) => `<tr><td><a href="${baseUrl(input.basePath, { view: "invoice", id: i.id })}"><strong>${escapeHtml(i.number)}</strong></a></td><td>${escapeHtml(i.org.schoolName)}</td><td>${dateLabel(i.issueDate)}</td><td class="num">${money(i.total)}</td><td>${badge(i.status)}</td></tr>`).join("")}</tbody></table>` : empty("No invoices", "Create an invoice from an organisation.")}</div></section>`;
  } else if (view === "payments") {
    const payments = await prisma.saasPayment.findMany({ orderBy: { createdAt: "desc" }, include: { org: true, invoice: true }, take: 100 });
    body = `${pageHead("Payments", "Online and manually received payments.")}<section class="panel"><div class="table-wrap">${payments.length ? `<table><thead><tr><th>Date</th><th>Organisation</th><th>Invoice</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead><tbody>${payments.map((p) => `<tr><td>${dateLabel(p.paidAt || p.createdAt)}</td><td>${escapeHtml(p.org.schoolName)}</td><td>${p.invoice ? `<a href="${baseUrl(input.basePath, { view: "invoice", id: p.invoice.id })}">${escapeHtml(p.invoice.number)}</a>` : "—"}</td><td>${escapeHtml(p.provider)}</td><td class="num"><strong>${money(p.amount)}</strong></td><td>${badge(p.status)}</td></tr>`).join("")}</tbody></table>` : empty("No payments", "Payments appear after checkout or manual recording.")}</div></section>`;
  } else if (view === "onboarding") {
    const queue = customers.filter((o) => o.onboardingStatus !== "COMPLETE");
    body = `${pageHead("Onboarding", "Payment success does not mean the school is live. This is the internal go-live queue.")}<section class="panel"><div class="table-wrap">${queue.length ? `<table><thead><tr><th>School</th><th>Progress</th><th>Manager</th><th>Status</th></tr></thead><tbody>${queue
      .map((o) => {
        const total = o.onboardingTasks.length || 8;
        const done = o.onboardingTasks.filter((t) => t.done).length;
        const pct = Math.round((done / total) * 100);
        return `<tr><td><a href="${baseUrl(input.basePath, { view: "org", id: o.id, tab: "onboarding" })}"><strong>${escapeHtml(o.schoolName)}</strong></a></td><td><div class="progress"><b style="width:${pct}%"></b></div><span class="small">${pct}%</span></td><td>${escapeHtml(o.assignedOwner || "Unassigned")}</td><td>${badge(o.onboardingStatus)}</td></tr>`;
      })
      .join("")}</tbody></table>` : empty("Queue is clear", "New customers land here automatically after payment.")}</div></section>`;
  } else if (view === "followups") {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const tomorrow = new Date(start);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dayAfter = new Date(start);
    dayAfter.setDate(dayAfter.getDate() + 2);
    const today = openFollowUps.filter((f) => f.dueOn < tomorrow);
    const next = openFollowUps.filter((f) => f.dueOn >= tomorrow && f.dueOn < dayAfter);
    const later = openFollowUps.filter((f) => f.dueOn >= dayAfter);
    const block = (title: string, cls: string, rows: typeof openFollowUps) =>
      `<section class="panel"><div class="panel-head"><h2 class="${cls}">${title}</h2></div>${rows.length ? `<div class="panel-body stack">${rows
        .map(
          (f) =>
            `<div><strong>${escapeHtml(f.org.schoolName)}</strong><div class="muted small">${escapeHtml(f.title)}</div><div>Next action: ${escapeHtml(f.nextAction || "Follow up")}</div><div class="actions" style="margin-top:8px"><a class="btn" href="tel:${escapeHtml(f.org.ownerPhone)}">Call</a><a class="btn" href="${baseUrl(input.basePath, { view: isCustomerOrg(f.org) ? "org" : "lead", id: f.orgId, tab: "notes" })}">Add note</a><form method="post" action="${input.basePath}/crm/followups/${f.id}/done">${csrfField(input.session)}<button class="btn">Done</button></form></div></div>`
        )
        .join("")}</div>` : empty("Nothing here", "Your follow-up queue is clear.")}</section>`;
    body = `${pageHead("Follow-ups", "Automatically created after demos, proposals, failed payments, and trial endings.")}${block("Today", "due-hot", today)}${block("Tomorrow", "due-soon", next)}${block("Later", "", later)}`;
  } else if (view === "support") {
    const tickets = await prisma.saasSupportTicket.findMany({ orderBy: { createdAt: "desc" }, include: { org: true }, take: 80 });
    body = `${pageHead("Support", "Internal tickets against customer organisations.")}<section class="panel"><div class="panel-body"><form method="post" action="${input.basePath}/crm/support" class="form-grid">${csrfField(input.session)}<div class="field"><label>Organisation</label><select name="orgId">${customers.map((o) => `<option value="${o.id}">${escapeHtml(o.schoolName)}</option>`).join("")}</select></div><div class="field"><label>Subject</label><input name="subject" required></div><div class="field full"><label>Details</label><textarea name="body"></textarea></div><div class="form-actions"><button class="btn primary">Open ticket</button></div></form></div></section><section class="panel"><div class="table-wrap">${tickets.length ? `<table><thead><tr><th>School</th><th>Subject</th><th>Status</th><th>Opened</th></tr></thead><tbody>${tickets.map((t) => `<tr><td>${escapeHtml(t.org.schoolName)}</td><td>${escapeHtml(t.subject)}</td><td>${badge(t.status)}</td><td>${dateLabel(t.createdAt)}</td></tr>`).join("")}</tbody></table>` : empty("No tickets", "Open a ticket for a customer school.")}</div></section>`;
  } else if (view === "health") {
    if (input.id) {
      const school = await schoolHealthDetail(input.id);
      body = school ? healthDetailHtml(input.basePath, input.session, school, istDay()) : empty("School nahi mila", "Ye school ab nahi hai.");
    } else {
      body = healthOverviewHtml(input.basePath, input.session, await healthOverview(), input.tab || "");
    }
  } else if (view === "usage") {
    const u = await usageSummary();
    const peak = Math.max(1, ...u.daily.map((d) => d.users));
    const chips = (counts: Record<string, number>) =>
      Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `<span class="badge">${escapeHtml(k)} ${n}</span>`)
        .join(" ") || '<span class="muted small">—</span>';
    const health = (s: (typeof u.schools)[number]) =>
      s.week ? badge("ACTIVE") : s.month ? `<span class="badge warning">Quiet this week</span>` : `<span class="badge danger">No use in 30 days</span>`;
    body = `${pageHead("Usage", "Who is using Anekio. Counted per person per day (IST); support logins are not counted. Updates every 5 minutes.")}
      <div class="grid4">
        <div class="metric"><span>Active schools today</span><strong>${u.activeSchoolsToday}</strong></div>
        <div class="metric"><span>Active schools · 7 days</span><strong>${u.activeSchoolsWeek}</strong></div>
        <div class="metric"><span>Active users today / 7 days</span><strong>${u.usersToday} / ${u.usersWeek}</strong></div>
        <div class="metric"><span>Active users · 30 days</span><strong>${u.usersMonth}</strong></div>
      </div>
      <section class="panel"><div class="panel-head"><h2>Daily active users · last 14 days</h2><span class="muted small">${u.requestsToday} requests today</span></div>
        <div class="panel-body stack">${u.daily
          .map((d) => `<div style="display:grid;grid-template-columns:92px 1fr 120px;gap:10px;align-items:center"><span class="muted small">${escapeHtml(dateLabel(d.day))}</span><div class="progress"><b style="width:${Math.round((d.users / peak) * 100)}%"></b></div><span class="small num">${d.users} users · ${d.schools} schools</span></div>`)
          .join("")}</div></section>
      <section class="panel"><div class="panel-head"><h2>Schools</h2><span class="muted small">Users = different people who opened the app</span></div>
        ${u.schools.length ? `<div class="table-wrap"><table><thead><tr><th>School</th><th>Status</th><th class="num">Today</th><th class="num">7 days</th><th class="num">30 days</th><th>Last seen</th><th>Roles · 7 days</th><th>Platform · 7 days</th></tr></thead><tbody>${u.schools
          .map((s) => `<tr><td><a href="${baseUrl(input.basePath, { view: "org", id: s.orgId })}"><b>${escapeHtml(s.name)}</b></a></td><td>${health(s)}</td><td class="num">${s.today}</td><td class="num">${s.week}</td><td class="num">${s.month}</td><td class="small">${s.lastSeenAt ? escapeHtml(dateTimeLabel(s.lastSeenAt)) : '<span class="muted">Never</span>'}</td><td>${chips(s.roles)}</td><td>${chips(s.platforms)}</td></tr>`)
          .join("")}</tbody></table></div>` : empty("No schools yet", "Customer schools show here once they exist.")}
      </section>
      <section class="panel"><div class="panel-head"><h2>Most used actions · 7 days</h2></div>
        ${u.topOps.length ? `<div class="table-wrap"><table><thead><tr><th>Action</th><th class="num">Times</th></tr></thead><tbody>${u.topOps
          .map((o) => `<tr><td><code>${escapeHtml(o.op)}</code></td><td class="num">${o.count}</td></tr>`)
          .join("")}</tbody></table></div>` : empty("No activity yet", "Actions appear after people use the app.")}
      </section>`;
  } else if (view === "app-version") {
    const rules = await getAppVersionRules("android", true);
    const state = rules.minBuild ? `FORCING BELOW BUILD ${rules.minBuild}` : rules.latestBuild ? `SUGGESTING BUILD ${rules.latestBuild}` : "OFF";
    body = `${pageHead("App version", "Make Android users update. Use the build number from Play Console (e.g. Release “11 (0.1.0)” = build 11).")}
      <section class="panel"><div class="panel-head"><h2>Android · Google Play</h2>${badge(state)}</div>
      <div class="panel-body">
        <div class="form-grid" style="margin-bottom:18px">
          <div><span class="muted small">Force update below build</span><strong style="display:block;font-size:26px">${rules.minBuild || "Off"}</strong></div>
          <div><span class="muted small">Suggest update below build</span><strong style="display:block;font-size:26px">${rules.latestBuild || "Off"}</strong></div>
        </div>
        <form method="post" action="${input.basePath}/settings/app-version">${csrfField(input.session)}
          <input type="hidden" name="platform" value="android">
          <div class="form-grid">
            <div class="field"><label>Force update — minimum build</label><input name="minBuild" type="number" min="0" value="${rules.minBuild}"><span class="muted small">Apps below this build are blocked until they update from Play. 0 = off. Only set this after the new build is live on Play.</span></div>
            <div class="field"><label>Suggest update — latest build</label><input name="latestBuild" type="number" min="0" value="${rules.latestBuild}"><span class="muted small">Apps below this see a “New version available” banner they can dismiss. 0 = off.</span></div>
            <div class="field full"><label>Message shown to users</label><textarea name="message" maxlength="300" placeholder="${escapeHtml("We fixed an important problem. Please update Anekio to continue.")}">${escapeHtml(rules.message)}</textarea></div>
            <div class="field full"><label>What's new (optional)</label><textarea name="whatsNew" maxlength="260" placeholder="${escapeHtml("Faster exam marks\nFixed attendance QR\nInvoices open inside the app")}">${escapeHtml(rules.whatsNew.join("\n"))}</textarea><span class="muted small">Up to 3 short lines, one per line. Shown as bullets on the update screen. Leave empty to hide.</span></div>
            <div class="field"><label>Help phone (optional)</label><input name="supportPhone" value="${escapeHtml(rules.supportPhone)}" placeholder="+91 98xxxxxxxx"><span class="muted small">Adds “Need help? Contact us” (WhatsApp) on the update screen.</span></div>
            <div class="field full"><label>Play Store link</label><input name="storeUrl" value="${escapeHtml(rules.storeUrl)}"></div>
          </div>
          <p class="muted small">${rules.updatedAt ? `Last changed ${escapeHtml(dateTimeLabel(rules.updatedAt))}${rules.updatedBy ? ` by ${escapeHtml(rules.updatedBy)}` : ""}.` : "Not changed yet."} Apps check when they open and when they come back to the screen.</p>
          <div class="form-actions"><button class="btn primary" type="submit">Save update rules</button></div>
        </form>
      </div></section>`;
  } else if (view === "pricing") {
    body = await pricingPageHtml(input.basePath, input.session);
  } else if (view === "payment-links") {
    const [links, plans, addonRows] = await Promise.all([listCoupons(), listPlans(), listAddons()]);
    const activeAddons = addonRows.filter((a) => a.active);
    const planById = new Map(plans.map((pl) => [pl.id, pl]));
    const activePlans = plans.filter((pl) => pl.active);
    const origin = (input.publicOrigin || "").replace(/\/$/, "");
    const linkUrl = (code: string) => `${origin}/anekio/pay/${encodeURIComponent(code)}`;
    const discountText = (c: { kind: string; value: number }) => (c.kind === "NONE" ? "No discount" : escapeHtml(couponLabel({ code: "", kind: c.kind, value: c.value })));
    const priceText = (c: { kind: string; value: number; students: number | null; minimumYearly: number | null; planId: string | null; addonsJson: string }) => {
      const lines = parseAddons(c.addonsJson);
      const extra = lines.length ? `<div class="muted small">+ ${money(addonsTotal(lines))} one-time: ${escapeHtml(lines.map(addonLineLabel).join(", "))}</div>` : "";
      return priceTextBase(c) + extra;
    };
    const priceTextBase = (c: { kind: string; value: number; students: number | null; minimumYearly: number | null; planId: string | null }) => {
      const pl = c.planId ? planById.get(c.planId) : null;
      const base = pl || { perStudentMonthly: 5, minimumYearly: 12000, validityMonths: 12 };
      const q = quotePrice(base, c.students || 0, { code: "", kind: c.kind, value: c.value, minimumYearly: c.minimumYearly });
      if (pl && pl.trialDays > 0) return `Free trial<div class="muted small">${escapeHtml(pl.name)} · ${pl.trialDays} days · creates the school on submit</div>`;
      const planLine = pl ? `${escapeHtml(pl.name)} · ${validityLabel(pl.validityMonths)}` : "Plan not set";
      if (c.kind === "FIXED" || c.students) return `${money(q.total)}<div class="muted small">${planLine} · ${discountText(c)}${c.students ? ` · ${c.students} students` : ""}</div>`;
      return `${planLine}<div class="muted small">${discountText(c)} · school enters student count</div>`;
    };
    const planOptions = activePlans.map((pl) => `<option value="${escapeHtml(pl.id)}" data-rate="${pl.perStudentMonthly}" data-min="${pl.minimumYearly}" data-months="${pl.validityMonths}" data-trial="${pl.trialDays || 0}">${escapeHtml(pl.name)} — ${pl.trialDays > 0 ? `free trial · ${pl.trialDays} days` : `₹${pl.perStudentMonthly}/student/month · ${validityLabel(pl.validityMonths)}`}</option>`).join("");
    body = `${PRICING_CSS}${pageHead("Payment links", "Pick a plan, tick any one-time add-ons, add a discount if you agreed one, and send the link. The plan sets the price and how long the school stays active — no dates to fill. The public website never shows discounts.")}
      <section class="panel"><div class="panel-head"><h2>New payment link</h2></div><div class="panel-body">
        <form method="post" action="${input.basePath}/settings/payment-links">${csrfField(input.session)}
          <div class="form-grid">
            <div class="field"><label>Link type</label><select name="purpose" id="pl-purpose"><option value="NEW">New school — signs up and pays</option><option value="RENEWAL">Renewal — existing school (incl. trial)</option></select><span class="muted small" id="pl-purpose-hint">The school fills basic details; the organisation is created when they pay.</span></div>
            <div class="field" id="pl-school-field"><label>School</label><input name="schoolName" id="pl-school" required maxlength="120" placeholder="VidyaPith Public School, Pune"><span class="muted small">Shown on the link page and pre-filled in the form.</span></div>
            <div class="field" id="pl-org-field" style="display:none"><label>School to renew</label><select name="orgId" id="pl-org"><option value="">Choose a school…</option>${[...orgs]
              .sort((a, b) => a.schoolName.localeCompare(b.schoolName))
              .map((o) => `<option value="${escapeHtml(o.id)}" data-students="${o.studentCount || ""}">${escapeHtml(o.schoolName)}${o.ownerEmail ? ` · ${escapeHtml(o.ownerEmail)}` : ""} · ${escapeHtml(o.subscriptionStatus || "")}${o.renewalOn ? ` · ends ${o.renewalOn.toISOString().slice(0, 10)}` : ""}</option>`)
              .join("")}</select><span class="muted small">The plan period starts when their current paid plan ends, or today if it has lapsed or they are on a trial.</span></div>
            <div class="field"><label>Plan</label><select name="planId" id="pl-plan" required>${planOptions}</select><span class="muted small">Add or change plans in <a href="${baseUrl(input.basePath, { view: "pricing" })}">Billing → Pricing</a>.</span></div>
            <div class="field"><label>Students</label><input name="students" type="number" min="1" placeholder="e.g. 600"><span class="muted small">Fills in for renewals. Leave empty on a new-school link and the school enters it.</span></div>
            <div class="field"><label>Discount</label><select name="kind" id="pl-kind"><option value="NONE">No discount — plan price</option><option value="RATE">Special ₹ per student per month</option><option value="PERCENT">% off</option><option value="AMOUNT">₹ off</option><option value="FIXED">Fixed total price</option></select></div>
            <div class="field" id="pl-value-field"><label id="pl-value-label">Value</label><input name="value" id="pl-value" type="number" min="0.01" step="0.01" placeholder="2"><span class="muted small" id="pl-value-hint"></span></div>
            <div class="field"><label>Can be paid</label><select name="maxUses"><option value="1">Once</option><option value="0">Any number of times</option></select></div>
            <div class="field"><label>Internal note (optional)</label><input name="note" maxlength="200" placeholder="Agreed on call with principal, 1 Nov"></div>
            <div class="field full" id="pl-addons-field"><label>Add-ons (one-time, optional)</label>${
              activeAddons.length
                ? `<div class="pl-addons">${activeAddons
                    .map(
                      (a) => `<label class="pl-addon"><input type="checkbox" name="addon_${escapeHtml(a.id)}" value="1" data-amount="${a.amount}" data-unit="${a.perUnit ? 1 : 0}"><span><b>${escapeHtml(a.name)}</b>${a.note ? ` <span class="muted small">${escapeHtml(a.note)}</span>` : ""}</span>${a.perUnit ? `<input class="qty" type="number" min="1" max="500" value="1" name="addonQty_${escapeHtml(a.id)}" aria-label="Quantity">` : ""}<em>${money(a.amount)}${a.perUnit ? " each" : ""}</em></label>`
                    )
                    .join("")}</div><span class="muted small">Paid once with this link, on top of the plan. Renewals never charge them again.</span>`
                : `<span class="muted small">No add-ons yet. Add them in <a href="${baseUrl(input.basePath, { view: "pricing" })}">Billing → Pricing → Add-ons</a>.</span>`
            }</div>
          </div>
          <p class="muted" id="pl-preview" style="margin:6px 0 0"></p>
          <div class="form-actions"><button class="btn primary" type="submit">Create payment link</button></div>
        </form>
        <script>(function(){var p=document.getElementById("pl-purpose"),sf=document.getElementById("pl-school-field"),si=document.getElementById("pl-school"),of=document.getElementById("pl-org-field"),os=document.getElementById("pl-org"),ph=document.getElementById("pl-purpose-hint"),st=document.querySelector("[name=students]");function v(){var r=p.value==="RENEWAL";sf.style.display=r?"none":"";si.required=!r;of.style.display=r?"":"none";os.required=r;ph.textContent=r?"No sign-up form: the school sees its plan period and pays. The subscription is extended automatically.":"The school fills basic details; the organisation is created when they pay.";}p.addEventListener("change",v);os.addEventListener("change",function(){var o=os.options[os.selectedIndex];if(o&&o.dataset.students){st.value=o.dataset.students;st.dispatchEvent(new Event("input"));}});v();})();</script>
        <script>(function(){var k=document.getElementById("pl-kind"),vf=document.getElementById("pl-value-field"),vi=document.getElementById("pl-value"),l=document.getElementById("pl-value-label"),h=document.getElementById("pl-value-hint"),pl=document.getElementById("pl-plan"),st=document.querySelector("[name=students]"),pv=document.getElementById("pl-preview");
          function plan(){var o=pl.options[pl.selectedIndex]||{dataset:{}};return {rate:+o.dataset.rate||0,min:+o.dataset.min||0,months:+o.dataset.months||12,trial:+o.dataset.trial||0};}
          function dur(m){return m%12===0?(m===12?"1 year":(m/12)+" years"):(m===1?"1 month":m+" months");}
          function inr(n){return "₹"+Math.round(n).toLocaleString("en-IN");}
          function adds(){var t=0;document.querySelectorAll(".pl-addons input[type=checkbox]").forEach(function(c){if(!c.checked)return;var q=1;if(c.dataset.unit==="1"){var qi=c.parentNode.querySelector(".qty");q=Math.max(1,Math.floor(+(qi&&qi.value)||1));}t+=(+c.dataset.amount||0)*q;});return t;}
          function u(){var x=plan();var af=document.getElementById("pl-addons-field");if(af)af.style.display=x.trial?"none":"";
            var pu=document.getElementById("pl-purpose"),kf=k.closest(".field"),sf2=st.closest(".field");
            if(x.trial){if(pu.value!=="NEW"){pu.value="NEW";pu.dispatchEvent(new Event("change"));}pu.disabled=true;kf.style.display="none";vf.style.display="none";vi.required=false;sf2.style.display="none";pv.textContent="Free trial for "+x.trial+" days — the school fills its details and clicks “Create my school”. No payment.";return;}
            pu.disabled=false;kf.style.display="";sf2.style.display="";
            var t={NONE:["",""],RATE:["₹ per student per month","Plan price is ₹"+x.rate+"."],PERCENT:["% off","20 = 20% off the plan price."],AMOUNT:["₹ off","2000 = ₹2,000 off the plan price."],FIXED:["Total price (₹)","The school pays exactly this for "+dur(x.months)+"."]}[k.value];
            vf.style.display=k.value==="NONE"?"none":"";vi.required=k.value!=="NONE";l.textContent=t[0];h.textContent=t[1];
            var n=Math.floor(+st.value||0),val=+vi.value||0,rate=k.value==="RATE"&&val?val:x.rate,base=Math.max(x.min,n*rate*x.months),tot=base;
            if(k.value==="PERCENT")tot=base-Math.round(base*Math.min(100,val)/100);if(k.value==="AMOUNT")tot=Math.max(0,base-val);if(k.value==="FIXED")tot=val;
            var ad=adds(),adt=ad?" + "+inr(ad)+" one-time add-ons":"";
            pv.textContent=(k.value==="FIXED"||n)?"School pays "+inr(tot)+" for "+dur(x.months)+(n?" ("+n+" students)":"")+adt+(ad?" = "+inr(tot+ad)+" today":"")+".":"Valid for "+dur(x.months)+" from payment (or from the end of the current plan on renewals)."+(ad?adt.replace(" + ","  Plus ")+".":"");}
          [k,vi,pl,st].concat([].slice.call(document.querySelectorAll(".pl-addons input"))).forEach(function(e){e.addEventListener("input",u);e.addEventListener("change",u);});u();})();</script>
      </div></section>
      <section class="panel"><div class="panel-head"><h2>All payment links</h2>${badge(`${links.length}`)}</div><div class="panel-body">
        ${
          links.length
            ? `<table class="table"><thead><tr><th>School</th><th>Price</th><th>Link</th><th>Paid</th><th>Status</th><th></th></tr></thead><tbody>
          ${links
            .map((c) => {
              const problem = couponProblem(c);
              const url = linkUrl(c.code);
              const fresh = input.newLink && input.newLink === c.code;
              return `<tr${fresh ? ' style="background:#f0fdf4"' : ""}><td>${badge(c.purpose === "RENEWAL" ? "RENEWAL" : "NEW SCHOOL")} <strong>${escapeHtml(c.schoolName || c.code)}</strong>${c.note ? `<div class="muted small">${escapeHtml(c.note)}</div>` : ""}<div class="muted small">by ${escapeHtml(c.createdBy || "—")} · ${c.createdAt.toISOString().slice(0, 10)}</div></td>
                <td>${priceText(c)}</td>
                <td>${c.schoolName ? `<div style="display:flex;gap:6px;align-items:center"><input readonly value="${escapeHtml(url)}" style="min-width:220px;font-size:12px" onclick="this.select()"><button class="btn" type="button" data-copy="${escapeHtml(url)}">Copy</button></div>` : `<span class="muted small">Old code ${escapeHtml(c.code)} — no longer accepted on the website</span>`}</td>
                <td>${c.usedCount}${c.maxUses ? ` / ${c.maxUses}` : ""}</td>

                <td>${badge(problem ? (c.active ? (c.maxUses && c.usedCount >= c.maxUses ? "PAID" : "CLOSED") : "OFF") : "ACTIVE")}</td>
                <td><form method="post" action="${input.basePath}/settings/payment-links">${csrfField(input.session)}<input type="hidden" name="action" value="toggle"><input type="hidden" name="id" value="${escapeHtml(c.id)}"><input type="hidden" name="active" value="${c.active ? "false" : "true"}"><button class="btn" type="submit">${c.active ? "Switch off" : "Switch on"}</button></form></td></tr>`;
            })
            .join("")}
        </tbody></table>
        <script>document.querySelectorAll("[data-copy]").forEach(function(b){b.addEventListener("click",function(){var v=b.getAttribute("data-copy");(navigator.clipboard?navigator.clipboard.writeText(v):Promise.reject()).then(function(){b.textContent="Copied";setTimeout(function(){b.textContent="Copy"},1500)}).catch(function(){window.prompt("Copy this link",v)});});});</script>`
            : `<p class="muted">No payment links yet.</p>`
        }
      </div></section>`;
  } else if (view === "whatsapp") {
    body = await whatsappPageHtml(input.basePath, input.session, input.tab || "");
  } else if (view === "email") {
    const [settings, deliveries] = await Promise.all([getSaasEmailSettings(), listSaasEmailDeliveryLogs(25)]);
    const deliveryStatus = settings.enabled && settings.resendApiKeySet ? "ACTIVE" : settings.enabled ? "KEY REQUIRED" : "DISABLED";
    const rules = [...settings.rules].sort((left, right) => left.sortOrder - right.sortOrder);
    body = `${pageHead("Email delivery", "One Resend key for every Anekio email. Choose a message to inspect its trigger, sender, template, and HTML preview.")}
      <section class="panel"><div class="panel-head"><h2>Resend delivery profile</h2>${badge(deliveryStatus)}</div><div class="panel-body">
        <div class="form-grid" style="margin-bottom:18px">
          <div><span class="muted small">Resend API key</span><strong style="display:block;margin-top:5px">${settings.resendApiKeySet ? "Saved securely" : "Not added"}</strong></div>
          <div><span class="muted small">Production sender</span><strong style="display:block;margin-top:5px">${escapeHtml(settings.productionFromName || "Anekio Support")} &lt;${escapeHtml(settings.productionFromEmail || "support@anekio.com")}&gt;</strong></div>
          <div><span class="muted small">Staging sender</span><strong style="display:block;margin-top:5px">${escapeHtml(settings.stagingFromName || "Anekio Staging")} &lt;${escapeHtml(settings.stagingFromEmail || "support@mail.staging.anekio.com")}&gt;</strong></div>
          <div><span class="muted small">Staging allow-list</span><strong style="display:block;margin-top:5px">${settings.stagingSafeRecipients.length ? escapeHtml(commaList(settings.stagingSafeRecipients)) : "Not configured"}</strong></div>
        </div>
        <form method="post" action="${input.basePath}/settings/email">${csrfField(input.session)}
          <div class="form-grid">
            <div class="field"><label>Email delivery</label><select name="enabled"><option value="true"${settings.enabled ? " selected" : ""}>Enabled</option><option value="false"${settings.enabled ? "" : " selected"}>Disabled</option></select><span class="muted small">An environment-provided key can keep delivery active even if this database setting is disabled.</span></div>
            <div class="field"><label>Resend API key</label><input name="resendApiKey" type="password" autocomplete="new-password" placeholder="${settings.resendApiKeySet ? "Saved — enter a replacement only" : "re_…"}"><span class="muted small">${settings.resendApiKeySet ? "Leave blank to keep the saved key. It is never displayed again." : "Paste the Sending-access key from Resend."}</span></div>
            <div class="field"><label>Production sender name</label><input name="productionFromName" required value="${escapeHtml(settings.productionFromName)}" placeholder="Anekio Support"></div>
            <div class="field"><label>Production from address</label><input name="productionFromEmail" required type="email" value="${escapeHtml(settings.productionFromEmail)}" placeholder="support@anekio.com"></div>
            <div class="field"><label>Staging sender name</label><input name="stagingFromName" required value="${escapeHtml(settings.stagingFromName)}" placeholder="Anekio Staging"></div>
            <div class="field"><label>Staging from address</label><input name="stagingFromEmail" required type="email" value="${escapeHtml(settings.stagingFromEmail)}" placeholder="support@mail.staging.anekio.com"></div>
            <div class="field full"><label>Staging safe recipients</label><input name="stagingSafeRecipients" required value="${escapeHtml(commaList(settings.stagingSafeRecipients))}" placeholder="support@anekio.com"><span class="muted small"><strong>Safety rule:</strong> on a staging hostname, every recipient is redirected to this comma-separated allow-list. Never put a real school lead here unless you intend to test with them.</span></div>
          </div>
          <div class="form-actions"><button class="btn primary" type="submit">Save delivery profile</button></div>
        </form>
      </div></section>
      <section class="panel"><div class="panel-head"><h2>Email templates</h2><span class="muted small">${rules.length} configured messages · expand one to edit or preview</span></div></section>
      ${rules.map((rule) => emailRuleForm(input.basePath, input.session, rule, settings.productionFromEmail)).join("")}
      ${emailDeliveryHistory(deliveries)}`;
  } else {
    body = `${pageHead("Settings", "Security and portal configuration.")}<section class="panel"><div class="panel-body"><h3>Pricing</h3><p class="muted">Set the per-student price and yearly minimum from <a href="${baseUrl(input.basePath, { view: "pricing" })}"><strong>Billing → Pricing</strong></a>. Those values appear on the public website.</p><h3>Email delivery</h3><p class="muted">Configure the secure Resend sender, staging allow-list, recipients, and templates used when a school books a demo or starts a trial.</p><p><a class="btn" href="${baseUrl(input.basePath, { view: "email" })}">Configure email delivery</a></p><h3>Access policy</h3><p class="muted">Allowed: exact account <strong>buildtogether.tech@gmail.com</strong>, plus verified accounts at exactly <strong>anekio.com</strong> and <strong>anekio.in</strong>.</p><h3>Signed-in operator</h3><p>${escapeHtml(input.session.email)}</p><h3>Google OAuth</h3><p>${googleAdminAuthConfigured() ? badge("ACTIVE") : `${badge("CONFIGURATION_REQUIRED")} <span class="muted">Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.</span>`}</p></div></section>`;
  }

  return adminDocument({
    title: view === "dashboard" ? "Dashboard" : view.replaceAll("-", " "),
    basePath: input.basePath,
    session: input.session,
    view,
    body,
    flash: input.flash,
    error: input.error,
  });
}

export async function adminInvoicePrintHtml(id: string) {
  const invoice = await prisma.saasInvoice.findUnique({ where: { id }, include: { org: true } });
  if (!invoice) return null;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(invoice.number)}</title><style>body{font-family:Arial,sans-serif;color:#172033;margin:0}.invoice{max-width:820px;margin:30px auto;padding:40px;border:1px solid #ddd}.head,.row{display:flex;justify-content:space-between;gap:30px}.brand{font-size:26px;font-weight:800}.muted{color:#667085}.box{margin:30px 0;padding:20px;background:#f8fafc}.line{width:100%;border-collapse:collapse;margin-top:30px}.line th,.line td{padding:12px;border-bottom:1px solid #ddd;text-align:left}.line th:last-child,.line td:last-child{text-align:right}.totals{width:320px;margin:30px 0 0 auto}.totals div{display:flex;justify-content:space-between;padding:7px}.total{font-size:20px;font-weight:800;border-top:2px solid #172033}@media print{.invoice{border:0;margin:0;max-width:none}.no-print{display:none}}</style></head><body><main class="invoice"><button class="no-print" onclick="print()">Print / Save PDF</button><div class="head"><div><div class="brand">Anekio</div><div class="muted">Anekio SaaS</div></div><div><h1>INVOICE</h1><strong>${escapeHtml(invoice.number)}</strong></div></div><div class="box row"><div><span class="muted">BILL TO</span><h3>${escapeHtml(invoice.org.schoolName)}</h3><div>${escapeHtml(invoice.org.billingAddress || invoice.org.city)}<br>${escapeHtml(invoice.org.ownerEmail)}</div></div><div><span class="muted">INVOICE DATE</span><p>${dateLabel(invoice.issueDate)}</p><span class="muted">DUE DATE</span><p>${dateLabel(invoice.dueDate)}</p></div></div><table class="line"><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Tax</th><th>Amount</th></tr></thead><tbody><tr><td>${escapeHtml(invoice.description)}</td><td>${invoice.quantity}</td><td>${money(invoice.unitPrice)}</td><td>${invoice.taxPercent}%</td><td>${money(invoice.total)}</td></tr></tbody></table><div class="totals"><div><span>Subtotal</span><span>${money(invoice.subtotal)}</span></div><div><span>GST</span><span>${money(invoice.taxAmount)}</span></div><div class="total"><span>Total</span><span>${money(invoice.total)}</span></div></div></main></body></html>`;
}

const WA_CSS = `<style>
.wa-hero{display:flex;gap:22px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:22px 24px;border-radius:16px;background:linear-gradient(135deg,#075e54,#128c7e 60%,#25d366);color:#fff;box-shadow:var(--shadow)}
.wa-hero.off{background:linear-gradient(135deg,#334155,#475569)}
.wa-id{display:flex;gap:16px;align-items:center;min-width:0}
.wa-logo{width:54px;height:54px;border-radius:16px;background:rgba(255,255,255,.16);display:grid;place-items:center;flex:none}
.wa-logo svg{width:30px;height:30px}
.wa-num{font-size:24px;font-weight:800;letter-spacing:-.02em}
.wa-sub{opacity:.85;font-size:13px;margin-top:2px}
.wa-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}
.wa-chip{font-size:11px;font-weight:800;padding:4px 9px;border-radius:999px;background:rgba(255,255,255,.18)}
.wa-stats{display:grid;grid-template-columns:repeat(5,minmax(74px,1fr));gap:10px}
.wa-stat{background:rgba(255,255,255,.13);border-radius:12px;padding:10px 12px;text-align:center}
.wa-stat b{display:block;font-size:22px;line-height:1.1}
.wa-stat span{font-size:11px;opacity:.85;font-weight:700}
.wa-tabs{display:flex;gap:6px;margin:18px 0 4px;border-bottom:1px solid var(--line);overflow:auto}
.wa-tabs a{padding:10px 14px;font-weight:750;color:var(--muted);border-bottom:2px solid transparent;white-space:nowrap}
.wa-tabs a.on{color:#075e54;border-color:#25d366}
.wa-tabs .n{display:inline-block;min-width:18px;margin-left:6px;padding:1px 6px;border-radius:999px;background:#eef2f6;font-size:11px;color:var(--ink);text-align:center}
.wa-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:18px}
.pill{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:3px 9px;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.02em;background:#f2f4f7;color:#475467}
.pill.ok{background:#ecfdf3;color:#067647}.pill.wait{background:#fffaeb;color:#b54708}.pill.bad{background:#fef3f2;color:#b42318}.pill.info{background:#eff8ff;color:#175cd3}.pill.reply{background:#f4f3ff;color:#5925dc}
.wa-steps{list-style:none;margin:0;padding:0}
.wa-steps li{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--line)}
.wa-steps li:last-child{border:0}
.wa-dot{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:900;flex:none;background:#f2f4f7;color:#98a2b3}
.wa-dot.done{background:#25d366;color:#fff}
.wa-steps b{display:block}
.wa-bar{display:flex;height:10px;border-radius:999px;overflow:hidden;background:#f2f4f7;margin:10px 0 12px}
.wa-bar i{display:block;height:100%}
.wa-legend{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;color:var(--muted)}
.wa-legend b{color:var(--ink);font-size:18px;margin-right:4px}
.wa-tpl{border:1px solid var(--line);border-radius:12px;margin-bottom:10px;background:#fff}
.wa-tpl>summary{list-style:none;cursor:pointer;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:14px 16px}
.wa-tpl>summary::-webkit-details-marker{display:none}
.wa-tpl-name{font-weight:800;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
.wa-langs{display:flex;gap:6px;flex-wrap:wrap}
.wa-tpl-body{padding:0 16px 16px;display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.wa-bubble{background:#e7fed8;border-radius:12px 12px 12px 4px;padding:12px 14px;white-space:pre-wrap;font-size:13.5px;line-height:1.5;box-shadow:0 1px 1px rgba(0,0,0,.06)}
.wa-bubble-wrap{background:#efeae2;border-radius:12px;padding:12px}
.wa-bubble-meta{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:12px;color:var(--muted);font-weight:700}
.wa-var{background:#fff3c4;border-radius:4px;padding:0 3px;font-weight:700}
.wa-reason{margin-top:8px;font-size:12px;color:var(--red);font-weight:700}
.wa-toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;margin-bottom:14px}
.wa-send{display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,.9fr);gap:18px;align-items:start}
.wa-vars{display:grid;gap:10px;margin-top:12px}
.wa-vars label{font-size:12px;font-weight:750;color:#344054}
.wa-empty{padding:34px 20px;text-align:center;color:var(--muted)}
.wa-empty strong{display:block;color:var(--ink);font-size:16px;margin-bottom:6px}
.wa-act td{vertical-align:top}
.wa-note{padding:12px 14px;border-radius:10px;background:#f8fafc;border:1px solid var(--line);font-size:13px;color:var(--muted)}
@media(max-width:980px){.wa-grid,.wa-send{grid-template-columns:1fr}.wa-stats{grid-template-columns:repeat(3,1fr);width:100%}}
@media(max-width:720px){.wa-hero{padding:18px}.wa-num{font-size:20px}.wa-stats{grid-template-columns:repeat(3,1fr)}}
</style>`;

const WA_ICON = `<svg viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>`;

function waTone(status: string) {
  const s = status.toUpperCase();
  if (["APPROVED", "ACTIVE", "CONNECTED", "DELIVERED", "READ"].includes(s)) return "ok";
  if (["PENDING", "IN_REVIEW", "SENT", "IN APPEAL"].includes(s)) return s === "SENT" ? "info" : "wait";
  if (["REJECTED", "PAUSED", "DISABLED", "FAILED", "DISCONNECTED"].includes(s)) return "bad";
  return "";
}

function waPill(status: string, label = status) {
  const s = status.toUpperCase() === "APPROVED" ? "APPROVED" : status;
  return `<span class="pill ${waTone(s)}">${escapeHtml(label.replaceAll("_", " ").toLowerCase())}</span>`;
}

function waLanguage(code: string) {
  return ({ hi: "Hindi", en: "English", en_US: "English (US)", en_GB: "English (UK)" } as Record<string, string>)[code] || code;
}

/** Message text with {{n}} shown as highlighted chips. */
function waBubbleText(text: string) {
  return escapeHtml(text).replace(/\{\{(\d+)\}\}/g, '<span class="wa-var">{{$1}}</span>');
}

async function whatsappPageHtml(basePath: string, session: SaasAdminSession, tabInput: string) {
  const cfg = whatsappCloudConfig();
  const [connections, events, stats] = await Promise.all([listWhatsAppConnections(), recentWhatsAppEvents(50), whatsAppStats()]);
  const live = connections.filter((c) => c.status === "CONNECTED");
  const platform = live.find((c) => !c.orgId);
  const templatesOrError = platform ? await listWhatsAppTemplates(platform.id).catch((e) => (e instanceof Error ? e.message : "Could not load templates")) : [];
  const templates = typeof templatesOrError === "string" ? [] : templatesOrError;
  const templateError = typeof templatesOrError === "string" ? templatesOrError : "";
  const approved = templates.filter((t) => t.status === "APPROVED" && t.name !== "hello_world");
  const pending = templates.filter((t) => ["PENDING", "IN_REVIEW", "IN APPEAL"].includes(t.status));
  const rejected = templates.filter((t) => ["REJECTED", "PAUSED", "DISABLED"].includes(t.status));
  const tabs = ["overview", "templates", "send", "activity", "setup"] as const;
  const tab = (tabs as readonly string[]).includes(tabInput) ? tabInput : platform ? "overview" : "setup";
  const action = (path: string) => `${basePath}/settings/whatsapp/${path}`;
  const tabLink = (key: string) => baseUrl(basePath, { view: "whatsapp", tab: key });
  const hidden = (t: string) => `${csrfField(session)}<input type="hidden" name="tab" value="${t}">`;
  const missing = [!cfg.appId && "META_APP_ID", !cfg.configId && "META_WA_CONFIG_ID", !cfg.appSecret && "META_APP_SECRET", !cfg.verifyToken && "WHATSAPP_WEBHOOK_VERIFY_TOKEN"].filter(Boolean);

  const hero = platform
    ? `<section class="wa-hero"><div class="wa-id"><div class="wa-logo">${WA_ICON}</div><div><div class="wa-num">${escapeHtml(platform.displayPhone || platform.phoneNumberId)}</div><div class="wa-sub">${escapeHtml(platform.verifiedName || "Anekio")} · sends for every school without its own number</div><div class="wa-chips"><span class="wa-chip">● Connected</span>${platform.coexistence ? `<span class="wa-chip">Phone app + Anekio</span>` : `<span class="wa-chip">Anekio only</span>`}<span class="wa-chip">${approved.length} template${approved.length === 1 ? "" : "s"} ready</span></div></div></div>
      <div class="wa-stats">${[["Sent", stats.sent], ["Delivered", stats.delivered], ["Read", stats.read], ["Failed", stats.failed], ["Replies", stats.replies]].map(([k, v]) => `<div class="wa-stat"><b>${v}</b><span>${k}</span></div>`).join("")}</div></section>`
    : `<section class="wa-hero off"><div class="wa-id"><div class="wa-logo">${WA_ICON}</div><div><div class="wa-num">No number connected</div><div class="wa-sub">Connect Anekio's WhatsApp number to send fee reminders, receipts and alerts.</div></div></div><a class="btn" href="${tabLink("setup")}">Connect a number</a></section>`;

  const tabBar = `<nav class="wa-tabs">${[
    ["overview", "Overview", ""],
    ["templates", "Templates", String(templates.filter((t) => t.name !== "hello_world").length)],
    ["send", "Send test", ""],
    ["activity", "Activity", String(events.length)],
    ["setup", "Setup", ""],
  ]
    .map(([k, label, n]) => `<a class="${tab === k ? "on" : ""}" href="${tabLink(k)}">${label}${n ? `<span class="n">${n}</span>` : ""}</a>`)
    .join("")}</nav>`;

  const activityRows = (rows: typeof events) =>
    rows.length
      ? `<div class="table-wrap"><table class="wa-act"><thead><tr><th>When</th><th>What</th><th>Phone</th><th>Template / message</th></tr></thead><tbody>${rows
          .map((e) => {
            const label = e.kind === "MESSAGE" ? `<span class="pill reply">reply</span>` : e.kind === "SENT" ? waPill(e.status === "failed" ? "FAILED" : "SENT", e.status === "failed" ? "send failed" : "sent") : e.kind === "STATUS" ? waPill(e.status.toUpperCase(), e.status) : `<span class="pill">${escapeHtml(e.kind.toLowerCase())}</span>`;
            return `<tr><td class="small muted">${dateTimeLabel(e.createdAt)}</td><td>${label}</td><td>${escapeHtml(e.peerPhone ? `+${e.peerPhone}` : "")}</td><td>${escapeHtml(e.template || e.body || "")}${e.error ? `<div class="small" style="color:var(--red);margin-top:3px">${escapeHtml(e.error)}</div>` : ""}</td></tr>`;
          })
          .join("")}</tbody></table></div>`
      : `<div class="wa-empty"><strong>Nothing yet</strong>Sends, delivery ticks and parent replies show here.</div>`;

  let content = "";
  if (tab === "overview") {
    const total = Math.max(1, approved.length + pending.length + rejected.length);
    const webhookSeen = events.some((e) => e.kind === "STATUS" || e.kind === "MESSAGE");
    const steps: [boolean, string, string, string][] = [
      [Boolean(platform), "Number connected", platform ? `${platform.displayPhone} is linked to Anekio.` : "Connect a number in Setup.", "setup"],
      [approved.length > 0, "Templates approved", approved.length ? `${approved.length} ready to send.` : pending.length ? `${pending.length} waiting for Meta's review.` : "Send the standard fee templates to Meta.", "templates"],
      [stats.sent > 0, "First message sent", stats.sent ? `${stats.sent} sent in the last 30 days.` : "Send a test from an approved template.", "send"],
      [webhookSeen, "Delivery ticks arriving", webhookSeen ? "Meta's webhook reaches Anekio." : "Set the webhook in Meta → WhatsApp → Configuration.", "setup"],
    ];
    content = `<div class="wa-grid">
      <section class="panel"><div class="panel-head"><h2>Getting ready</h2><span class="muted small">${steps.filter((s) => s[0]).length} of ${steps.length} done</span></div><div class="panel-body"><ul class="wa-steps">${steps
        .map(([done, title, text, link], i) => `<li><span class="wa-dot ${done ? "done" : ""}">${done ? "✓" : i + 1}</span><div style="flex:1"><b>${title}</b><span class="muted small">${escapeHtml(text)}</span></div>${done ? "" : `<a class="btn" href="${tabLink(link)}">Open</a>`}</li>`)
        .join("")}</ul></div></section>
      <section class="panel"><div class="panel-head"><h2>Templates</h2><a class="small" style="color:var(--brand);font-weight:800" href="${tabLink("templates")}">See all →</a></div><div class="panel-body">
        ${templateError ? `<div class="flash error">${escapeHtml(templateError)}</div>` : ""}
        <div class="wa-bar"><i style="width:${(approved.length / total) * 100}%;background:#25d366"></i><i style="width:${(pending.length / total) * 100}%;background:#fdb022"></i><i style="width:${(rejected.length / total) * 100}%;background:#f04438"></i></div>
        <div class="wa-legend"><span><b>${approved.length}</b>approved</span><span><b>${pending.length}</b>in review</span><span><b>${rejected.length}</b>rejected</span></div>
        <p class="muted small" style="margin:14px 0 0">Meta reviews new templates, usually within minutes to a few hours. Only approved templates can be sent.</p>
      </div></section>
    </div>
    <section class="panel"><div class="panel-head"><h2>Latest activity</h2><a class="small" style="color:var(--brand);font-weight:800" href="${tabLink("activity")}">See all →</a></div>${activityRows(events.slice(0, 6))}</section>`;
  } else if (tab === "templates") {
    const groups = new Map<string, typeof templates>();
    for (const t of templates) groups.set(t.name, [...(groups.get(t.name) || []), t]);
    const cards = [...groups.entries()]
      .map(([name, rows]) => {
        const worst = rows.some((r) => waTone(r.status) === "bad") ? "REJECTED" : rows.some((r) => waTone(r.status) === "wait") ? "PENDING" : "APPROVED";
        return `<details class="wa-tpl"${worst === "REJECTED" ? " open" : ""}><summary><div><div class="wa-tpl-name">${escapeHtml(name)}</div><div class="muted small" style="margin-top:4px">${escapeHtml(rows[0].category.toLowerCase())}</div></div><div class="wa-langs">${rows
          .map((r) => `${waPill(r.status, `${waLanguage(r.language)} · ${r.status === "APPROVED" ? "approved" : r.status.toLowerCase().replaceAll("_", " ")}`)}`)
          .join("")}</div></summary><div class="wa-tpl-body">${rows
          .map((r) => `<div class="wa-bubble-wrap"><div class="wa-bubble-meta"><span>${escapeHtml(waLanguage(r.language))}</span>${waPill(r.status, r.status === "APPROVED" ? "approved" : r.status)}</div><div class="wa-bubble">${waBubbleText(r.text || "(no text)")}</div>${r.rejectedReason ? `<div class="wa-reason">Meta: ${escapeHtml(r.rejectedReason.replaceAll("_", " ").toLowerCase())}</div>` : ""}</div>`)
          .join("")}</div></details>`;
      })
      .join("");
    content = platform
      ? `<div class="wa-toolbar" style="margin-top:16px"><div class="wa-legend"><span><b>${approved.length}</b>approved</span><span><b>${pending.length}</b>in review</span><span><b>${rejected.length}</b>rejected</span></div><div class="actions">
          <form method="post" action="${action("templates")}">${hidden("templates")}<input type="hidden" name="id" value="${escapeHtml(platform.id)}"><button class="btn" type="submit">Send standard fee templates</button></form>
          <a class="btn primary" href="#new-template" onclick="document.getElementById('new-template').open=true">+ New template</a></div></div>
        ${templateError ? `<div class="flash error">${escapeHtml(templateError)}</div>` : ""}
        <details class="wa-tpl" id="new-template"><summary><div><div class="wa-tpl-name" style="font-family:inherit;font-size:15px">Create a template</div><div class="muted small" style="margin-top:4px">Sent to Meta for review. Use {{1}}, {{2}}… for values.</div></div><span class="pill info">new</span></summary>
          <div style="padding:0 16px 16px"><form method="post" action="${action("create-template")}">${hidden("templates")}<input type="hidden" name="id" value="${escapeHtml(platform.id)}"><div class="form-grid">
            <div class="field"><label>Template name</label><input name="name" required placeholder="school_notice" pattern="[a-z0-9_]{3,60}"><span class="muted small">Lowercase letters, numbers and _ only.</span></div>
            <div class="field"><label>Language</label><select name="language"><option value="en">English (en)</option><option value="hi">Hindi (hi)</option></select></div>
            <div class="field"><label>Category</label><select name="category"><option value="UTILITY">Utility · reminders, receipts, alerts</option><option value="MARKETING">Marketing · offers, admissions</option></select></div>
            <div class="field"><label>Sample values, in order</label><input name="samples" placeholder="Ramesh Kumar | Sri Ramakrishna School | School is closed tomorrow."><span class="muted small">One per {{1}}, {{2}}…, separated by |.</span></div>
            <div class="field full"><label>Message text</label><textarea name="body" required rows="5" placeholder="Dear {{1}},&#10;Notice from {{2}}: {{3}}&#10;Thank you."></textarea><span class="muted small">The text cannot start or end with a variable.</span></div>
          </div><div class="form-actions"><button class="btn primary" type="submit">Create template</button></div></form></div></details>
        ${cards || `<div class="panel"><div class="wa-empty"><strong>No templates yet</strong>Use “Send standard fee templates” to add Anekio's fee and attendance templates.</div></div>`}`
      : `<section class="panel"><div class="wa-empty"><strong>Connect a number first</strong>Templates live in the connected WhatsApp account. <a href="${tabLink("setup")}">Open Setup</a></div></section>`;
  } else if (tab === "send") {
    const options = approved.map((t) => ({ key: `${t.name}::${t.language}`, label: `${t.name} · ${waLanguage(t.language)}`, text: t.text }));
    const json = JSON.stringify(options).replace(/</g, "\\u003c");
    content = !platform
      ? `<section class="panel"><div class="wa-empty"><strong>Connect a number first</strong><a href="${tabLink("setup")}">Open Setup</a></div></section>`
      : !options.length
        ? `<section class="panel"><div class="wa-empty"><strong>No approved template yet</strong>${pending.length} template${pending.length === 1 ? " is" : "s are"} waiting for Meta's review. Real numbers can only send approved templates (hello_world works only from Meta's test number).</div></section>`
        : `<section class="panel"><div class="panel-head"><h2>Send a test message</h2><span class="muted small">From ${escapeHtml(platform.displayPhone)}</span></div><div class="panel-body"><div class="wa-send">
          <form method="post" action="${action("test")}" id="wa-send-form">${hidden("send")}<input type="hidden" name="template"><input type="hidden" name="language"><input type="hidden" name="params">
            <div class="field"><label>Send to (Indian mobile)</label><input name="phone" required inputmode="tel" placeholder="98765 43210"></div>
            <div class="field" style="margin-top:12px"><label>Template</label><select id="wa-pick">${options.map((o) => `<option value="${escapeHtml(o.key)}">${escapeHtml(o.label)}</option>`).join("")}</select></div>
            <div class="wa-vars" id="wa-vars"></div>
            <div class="form-actions"><button class="btn primary" type="submit">Send test</button></div>
          </form>
          <div><div class="wa-bubble-wrap"><div class="wa-bubble-meta"><span>Preview</span><span>WhatsApp</span></div><div class="wa-bubble" id="wa-preview"></div></div><p class="muted small">The message goes to the number above with these values. Delivery ticks show in Activity.</p></div>
        </div></div></section>
        <script>(function(){var T=${json};var pick=document.getElementById('wa-pick'),vars=document.getElementById('wa-vars'),prev=document.getElementById('wa-preview'),f=document.getElementById('wa-send-form');
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function cur(){return T.find(function(t){return t.key===pick.value})||T[0]}
function count(t){var m=t.text.match(/\\{\\{(\\d+)\\}\\}/g)||[];var n=0;m.forEach(function(x){n=Math.max(n,+x.replace(/\\D/g,''))});return n}
function vals(){return Array.prototype.map.call(vars.querySelectorAll('input'),function(i){return i.value})}
function draw(){var t=cur(),v=vals();prev.innerHTML=esc(t.text).replace(/\\{\\{(\\d+)\\}\\}/g,function(_,n){var x=v[n-1];return '<span class="wa-var">'+(x?esc(x):'{{'+n+'}}')+'</span>'})}
function build(){var t=cur(),n=count(t),h='';for(var i=1;i<=n;i++)h+='<div class="field"><label>Value {{'+i+'}}</label><input data-i="'+i+'" required></div>';vars.innerHTML=h;vars.querySelectorAll('input').forEach(function(i){i.addEventListener('input',draw)});draw()}
pick.addEventListener('change',build);f.addEventListener('submit',function(){var t=cur(),p=t.key.split('::');f.elements.namedItem('template').value=p[0];f.elements.namedItem('language').value=p[1];f.elements.namedItem('params').value=vals().join(' | ')});build()})();</script>`;
  } else if (tab === "activity") {
    content = `<section class="panel"><div class="panel-head"><h2>Activity</h2><span class="muted small">Last ${events.length} events · sends, delivery ticks and replies</span></div>${activityRows(events)}</section>`;
  } else {
    const setup = missing.length ? `<div class="flash error">Server setup needed: ${missing.map((m) => `<code>${m}</code>`).join(", ")}.</div>` : "";
    const rows = connections.length
      ? connections
          .map(
            (c) => `<tr><td><strong>${escapeHtml(c.displayPhone || c.phoneNumberId)}</strong><div class="muted small">${escapeHtml(c.verifiedName || "")} · account ${escapeHtml(c.wabaId)}</div></td><td>${c.orgId ? "One school" : "Anekio (all schools)"}</td><td>${c.coexistence ? "Phone app + Anekio" : "Anekio only"}</td><td>${waPill(c.status)}</td><td class="small muted">${dateTimeLabel(c.updatedAt)}</td><td>${
              c.status === "CONNECTED"
                ? `<form method="post" action="${action("disconnect")}" onsubmit="return confirm('Stop sending from this number? You can connect it again later.')">${hidden("setup")}<input type="hidden" name="id" value="${escapeHtml(c.id)}"><button class="btn danger" type="submit">Stop using</button></form>`
                : ""
            }</td></tr>`
          )
          .join("")
      : `<tr><td colspan="6"><div class="wa-empty"><strong>No number connected yet</strong></div></td></tr>`;
    content = `${setup}
      <section class="panel"><div class="panel-head"><h2>Connected numbers</h2><span class="muted small">${live.length} active</span></div><div class="table-wrap"><table><thead><tr><th>Number</th><th>Sends for</th><th>Works in</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>
      <div class="wa-grid">
        <section class="panel"><div class="panel-head"><h2>Connect with a token</h2><span class="pill ok">works now</span></div><div class="panel-body">
          <p class="muted small" style="margin-top:0">For a number already in Meta. Use a permanent system user token from Business Settings → System users.</p>
          <form method="post" action="${action("manual")}">${hidden("setup")}<div class="stack">
            <div class="field"><label>WhatsApp account ID</label><input name="wabaId" required inputmode="numeric" placeholder="4839425146276401" value="${escapeHtml(platform?.wabaId || "")}"></div>
            <div class="field"><label>Phone number ID <span class="muted">(optional)</span></label><input name="phoneNumberId" inputmode="numeric" placeholder="Blank = first number in the account"></div>
            <div class="field"><label>System user token</label><input name="token" type="password" required autocomplete="off" placeholder="${platform ? "Saved · paste a new one only to replace it" : "Paste the permanent token"}"><span class="muted small">Stored encrypted and never shown again.</span></div>
            <label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="coexistence" value="1" ${!platform || platform.coexistence ? "checked" : ""}> The number also stays on the WhatsApp Business app</label>
          </div><div class="form-actions"><button class="btn primary" type="submit">${platform ? "Update connection" : "Save connection"}</button></div></form>
        </div></section>
        <section class="panel"><div class="panel-head"><h2>Connect with Facebook</h2><span class="pill wait">after Tech Provider</span></div><div class="panel-body">
          <p class="muted small" style="margin-top:0">Meta's Embedded Signup. It needs Anekio's Tech Provider approval; until then use the token form.</p>
          <div class="stack"><button class="btn" type="button" onclick="waConnect('coexistence')"${cfg.signupReady ? "" : " disabled"}>Connect a WhatsApp Business app number</button><button class="btn" type="button" onclick="waConnect('new')"${cfg.signupReady ? "" : " disabled"}>Connect a new number</button></div>
          <p class="muted small" id="wa-status"></p>
          <form id="wa-connect-form" method="post" action="${action("connect")}" style="display:none">${hidden("setup")}<input name="code"><input name="wabaId"><input name="phoneNumberId"><input name="businessId"><input name="mode"><input name="signupEvent"><input name="pageUrl"></form>
          <div class="wa-note" style="margin-top:14px">Webhook for delivery ticks and replies: <code>https://admin.anekio.com/api/whatsapp/webhook</code> · field <code>messages</code></div>
        </div></section>
      </div>
      ${
        cfg.signupReady
          ? `<script>
window.fbAsyncInit=function(){FB.init({appId:${JSON.stringify(cfg.appId)},autoLogAppEvents:true,xfbml:false,version:${JSON.stringify(cfg.graphVersion)}});};
var waSession={},waEvent='';
window.addEventListener('message',function(e){var host='';try{host=new URL(e.origin).hostname}catch(_){return}if(!/(^|\\.)facebook\\.com$/.test(host))return;try{var d=typeof e.data==='string'?JSON.parse(e.data):e.data;if(d&&d.type==='WA_EMBEDDED_SIGNUP'){waEvent=String(d.event||'');if(d.data)waSession=d.data;if(d.event==='CANCEL')document.getElementById('wa-status').textContent='Signup was closed before it finished.';}}catch(_){}});
function waConnect(mode){if(!window.FB){document.getElementById('wa-status').textContent='Meta is still loading. Try again in a few seconds.';return}waSession={};var extras={setup:{},sessionInfoVersion:'3'};if(mode==='coexistence')extras.featureType='whatsapp_business_app_onboarding';
FB.login(function(r){var code=r&&r.authResponse&&r.authResponse.code;if(!code){document.getElementById('wa-status').textContent='Meta did not finish. Nothing was connected.';return}document.getElementById('wa-status').textContent='Saving the connection…';
setTimeout(function(){var f=document.getElementById('wa-connect-form'),set=function(n,v){f.elements.namedItem(n).value=v||''};set('code',code);set('wabaId',waSession.waba_id);set('phoneNumberId',waSession.phone_number_id);set('businessId',waSession.business_id);set('mode',mode);set('signupEvent',waEvent);set('pageUrl',location.href);f.submit()},800)},
{config_id:${JSON.stringify(cfg.configId)},response_type:'code',override_default_response_type:true,extras:extras});}
</script><script async defer crossorigin="anonymous" src="https://connect.facebook.net/en_US/sdk.js"></script>`
          : ""
      }`;
  }

  return `${WA_CSS}${pageHead("WhatsApp", "Fee reminders, receipts and alerts on WhatsApp, straight through Meta.")}${hero}${tabBar}${content}`;
}

/** Beta switches for one school. Off for every school unless turned on here. */
function featuresPanel(basePath: string, session: SaasAdminSession, orgId: string, raw: string) {
  const on = new Set<string>(parseOrgFeatures(raw));
  const rows = ORG_FEATURES.map((f) => {
    const enabled = on.has(f.key);
    return `<form class="check" method="post" action="${basePath}/orgs/${encodeURIComponent(orgId)}/features" style="justify-content:space-between;gap:12px">${csrfField(session)}<input type="hidden" name="feature" value="${f.key}"><input type="hidden" name="on" value="${enabled ? "0" : "1"}"><div><strong>${escapeHtml(f.label)}</strong> ${badge(enabled ? "ON" : "OFF")}<div class="muted small">${escapeHtml(f.hint)}</div></div><button class="btn${enabled ? "" : " primary"}" type="submit">${enabled ? "Turn off" : "Turn on"}</button></form>`;
  }).join("");
  return `<section class="panel"><div class="panel-head"><h2>Beta features</h2></div><div class="panel-body stack">${rows}</div></section>`;
}
