/**
 * Anekio partner program: the public page at /partners, its enrolment form, and the applications list.
 * Commission is a share of the school's first-year payment, by how many schools a partner brings in a month.
 */
import { prisma } from "./prisma";
import { normalizeMobile } from "./phone";
import { getSitePricing } from "./saas-pricing";
import { marketingCss, marketingFooter, marketingHead, marketingNav, marketingScript } from "./anekio-marketing";
import { sendPlatformSecurityNotice } from "./saas-email";

const SITE = (process.env.ANEKIO_PUBLIC_URL || "https://anekio.com").replace(/\/$/, "");

/** Slabs by schools brought in one calendar month (counted by the month their first payment clears). */
export const PARTNER_SLABS = [
  { from: 1, to: 2, percent: 10 },
  { from: 3, to: 4, percent: 25 },
  { from: 5, to: null as number | null, percent: 40 },
] as const;

export function partnerPercent(schoolsInMonth: number) {
  const n = Math.max(0, Math.floor(schoolsInMonth));
  if (n <= 0) return 0;
  return [...PARTNER_SLABS].reverse().find((s) => n >= s.from)!.percent;
}

export const PARTNER_ROLES = [
  ["TEACHER", "Teacher"],
  ["PRINCIPAL", "Principal or school owner"],
  ["SCHOOL_USER", "Our school already uses Anekio"],
  ["CONSULTANT", "Education consultant"],
  ["RESELLER", "IT or software seller"],
  ["OTHER", "Something else"],
] as const;

export const PARTNER_STATUSES = ["NEW", "CONTACTED", "APPROVED", "REJECTED"] as const;

function esc(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function inr(n: number) {
  return Math.round(n).toLocaleString("en-IN");
}

function clip(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export type PartnerInput = Record<string, unknown>;

/** Save one application. A filled honeypot is a silent no-op. */
export async function createPartnerApplication(input: PartnerInput) {
  if (clip(input.website, 200)) return null;
  const name = clip(input.name, 120);
  if (name.length < 2) throw new Error("Enter your name.");
  const phone = normalizeMobile(String(input.phone || ""));
  if (!phone) throw new Error("Enter a 10-digit mobile number.");
  const email = clip(input.email, 160).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email, or leave it empty.");
  const role = PARTNER_ROLES.some(([key]) => key === input.role) ? String(input.role) : "OTHER";
  if (input.agree !== "1" && input.agree !== "on" && input.agree !== true) throw new Error("Please accept the partner terms.");
  const data = {
    name,
    phone,
    email,
    city: clip(input.city, 80),
    role,
    schoolName: clip(input.schoolName, 160),
    schoolsKnown: clip(input.schoolsKnown, 40),
    firstSchools: String(input.firstSchools ?? "").trim().slice(0, 1000),
  };
  // The same number applying again within a day updates that application instead of adding another.
  const recent = await prisma.partnerApplication.findFirst({
    where: { phone, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    orderBy: { createdAt: "desc" },
  });
  const row = recent
    ? await prisma.partnerApplication.update({ where: { id: recent.id }, data })
    : await prisma.partnerApplication.create({ data });
  return { row, isNew: !recent };
}

/** Email the Anekio team. Never throws: the application is saved either way. */
export async function notifyPartnerApplication(row: { id: string; name: string; phone: string; email: string; city: string; role: string; schoolName: string; schoolsKnown: string; firstSchools: string }, adminUrl: string) {
  const to = process.env.ANEKIO_PARTNER_NOTIFY_EMAIL?.trim() || "support@anekio.com";
  const role = PARTNER_ROLES.find(([key]) => key === row.role)?.[1] || row.role;
  const lines = [
    `Name: ${row.name}`,
    `Mobile: ${row.phone}`,
    `Email: ${row.email || "-"}`,
    `City: ${row.city || "-"}`,
    `Who: ${role}${row.schoolName ? ` (${row.schoolName})` : ""}`,
    `Schools they can reach: ${row.schoolsKnown || "-"}`,
    `First schools: ${row.firstSchools || "-"}`,
    `Open: ${adminUrl}`,
  ];
  try {
    await sendPlatformSecurityNotice({
      to,
      subject: `New Anekio partner application · ${row.name}`,
      text: `A new partner applied on anekio.com/partners.\n\n${lines.join("\n")}`,
      html: `<div style="font-family:Arial,sans-serif;color:#172033;line-height:1.55"><h1 style="font-size:20px">New partner application</h1>${lines
        .map((l) => `<p style="margin:4px 0">${esc(l)}</p>`)
        .join("")}<p><a href="${esc(adminUrl)}">Open in Anekio Admin</a></p></div>`,
    });
  } catch (e) {
    console.error("[partners] notify email failed", e instanceof Error ? e.message : e);
  }
}

export async function listPartnerApplications(status?: string) {
  const where = PARTNER_STATUSES.includes(status as never) ? { status } : {};
  return prisma.partnerApplication.findMany({ where, orderBy: { createdAt: "desc" }, take: 300 });
}

export async function updatePartnerApplication(id: string, input: PartnerInput) {
  const status = PARTNER_STATUSES.includes(input.status as never) ? String(input.status) : undefined;
  const code = clip(input.code, 24).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return prisma.partnerApplication.update({
    where: { id },
    data: { ...(status ? { status } : {}), code, notes: String(input.notes ?? "").slice(0, 2000) },
  });
}

const ICON = {
  rupee: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 5h10M7 9h10M10 5c4.5 0 4.5 8 0 8H7l7 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  bolt: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M13 3L5 14h6l-1 7 8-11h-6l1-7z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s7.5-3.6 7.5-9.4V5.6L12 3 4.5 5.6v6C4.5 17.4 12 21 12 21z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  check: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  fees: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 3h12v18l-2.5-1.6L13 21l-2-1.6L8.5 21 6 19.4V3z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9.5 8h5M9.5 11h5M9.5 14h3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  chat: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.5 14.5a2 2 0 0 1-2 2H9l-4.5 3.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M8.5 9h7M8.5 12h4.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  cal: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" stroke="currentColor" stroke-width="1.7"/><path d="M8 3v4M16 3v4M3.5 10h17M9 15l2 2 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  doc: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M14 3v5h5M9 13h6M9 17h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  phone: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="M11 18.5h2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  tag: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8-9 9-8-8z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="8.5" cy="8.5" r="1.6" fill="currentColor"/></svg>`,
};

const CSS = `
body.partners-page{background:#fff;margin:0}
body.partners-page a{color:inherit;text-decoration:none}
body.partners-page .pp-agree a,body.partners-page .pp-faq a{color:var(--brand);text-decoration:underline}
.pp-hero{position:relative;background:#08090c;color:#fff;overflow:hidden;overflow:clip;padding:clamp(48px,7vw,96px) 0 clamp(56px,7vw,96px)}
.pp-hero:before{content:"";position:absolute;inset:-30% -10% auto -10%;height:120%;background:radial-gradient(600px 380px at 18% 30%,rgba(37,99,235,.45),transparent 65%),radial-gradient(520px 360px at 85% 20%,rgba(34,197,94,.28),transparent 62%),radial-gradient(480px 320px at 70% 95%,rgba(245,185,63,.18),transparent 60%);pointer-events:none}
.pp-hero:after{content:"";position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.05) 1px,transparent 1px);background-size:56px 56px;mask-image:radial-gradient(ellipse 80% 70% at 40% 40%,#000 20%,transparent 75%);pointer-events:none}
.pp-hero .wrap{position:relative;z-index:1;display:grid;grid-template-columns:1.1fr .9fr;gap:clamp(28px,5vw,64px);align-items:center}
.pp-pill{display:inline-flex;align-items:center;gap:8px;padding:7px 12px;border-radius:999px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);font:500 14px/1 var(--font);color:#dbe4f0}
.pp-pill i{width:8px;height:8px;border-radius:50%;background:#22c55e;box-shadow:0 0 0 4px rgba(34,197,94,.2)}
.pp-hero h1{font-size:clamp(38px,5.4vw,68px);line-height:1.02;letter-spacing:-.045em;margin:20px 0 18px;color:#fff}
.pp-hero h1 .pp-money{background:linear-gradient(90deg,#4ade80,#22c55e 45%,#a3e635);-webkit-background-clip:text;background-clip:text;color:transparent;white-space:nowrap}
.pp-hero .pp-sub{font-size:clamp(17px,1.5vw,20px);line-height:1.55;color:#b8c2d0;max-width:34em;margin:0}
.pp-hero .pp-sub b{color:#fff;font-weight:600}
.pp-badges{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
.pp-badges span{display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);font:500 14px/1 var(--font);color:#e6ecf4}
.pp-badges svg{width:15px;height:15px;color:#4ade80}
.pp-card{background:#fff;color:var(--ink);border-radius:22px;padding:clamp(22px,3vw,32px);box-shadow:0 30px 80px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.06)}
.pp-card h2{font-size:clamp(24px,2.4vw,30px);letter-spacing:-.035em;margin:0 0 6px}
.pp-card .pp-card-sub{margin:0 0 16px;color:var(--muted);font-size:15px}
.pp-steps{display:flex;gap:6px;margin:0 0 18px}.pp-steps i{height:6px;width:44px;border-radius:99px;background:#e7e9ee}.pp-steps i.on{background:var(--brand)}
.pp-form{display:grid;gap:12px}
.pp-form label{display:grid;gap:6px;font:500 13px/1.2 var(--font);color:var(--ink-2)}
.pp-form input,.pp-form select,.pp-form textarea{width:100%;height:48px;border:1px solid var(--line-2);border-radius:12px;padding:0 14px;font:400 16px/1.2 var(--font);color:var(--ink);background:#f7f8fa;outline:none;transition:border-color .15s,box-shadow .15s,background .15s}
.pp-form textarea{height:84px;padding:12px 14px;resize:vertical}
.pp-form input:focus,.pp-form select:focus,.pp-form textarea:focus{border-color:var(--brand);background:#fff;box-shadow:0 0 0 4px rgba(37,99,235,.14)}
.pp-phone{display:flex;align-items:stretch;border:1px solid var(--line-2);border-radius:12px;background:#f7f8fa;overflow:hidden}
.pp-phone span{display:grid;place-items:center;padding:0 12px;border-right:1px solid var(--line-2);font:500 15px var(--font);color:var(--ink-2)}
.pp-phone input{border:0;border-radius:0;background:transparent}.pp-phone input:focus{box-shadow:none}
.pp-phone:focus-within{border-color:var(--brand);background:#fff;box-shadow:0 0 0 4px rgba(37,99,235,.14)}
.pp-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.pp-agree{display:flex!important;grid-template-columns:none!important;align-items:flex-start;gap:10px!important;font:400 13px/1.45 var(--font)!important;color:var(--muted)!important}
.pp-agree input{width:18px;height:18px;margin:1px 0 0;flex:0 0 18px;accent-color:var(--brand)}
.pp-agree a{color:var(--brand);text-decoration:underline}
.pp-form .btn.primary{width:100%;height:52px;font-size:16px;font-weight:600}
.pp-hp{position:absolute!important;left:-9999px!important;width:1px;height:1px;overflow:hidden}
.pp-msg{padding:12px 14px;border-radius:12px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:14px;margin:0 0 4px}
.pp-fine{font-size:12.5px;color:var(--muted);margin:2px 0 0;text-align:center}
.pp-step2[hidden],.pp-step1[hidden]{display:none!important}
.pp-trust{background:#f7f8fa;border-bottom:1px solid var(--line)}
.pp-trust .wrap{display:flex;flex-wrap:wrap;justify-content:center;gap:12px 34px;padding:18px 0;font:500 15px var(--font);color:var(--ink-2)}
.pp-trust span{display:inline-flex;align-items:center;gap:8px}.pp-trust svg{width:16px;height:16px;color:var(--green)}
.pp-sec{padding:clamp(56px,6.5vw,96px) 0}
.pp-sec.soft{background:#f7f8fa}
.pp-head{text-align:center;max-width:760px;margin:0 auto clamp(28px,4vw,44px)}
.pp-head .section-title{margin-left:auto;margin-right:auto}
.pp-head .lead{margin:0 auto}
.pp-slabs{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.pp-slab{position:relative;border:1px solid var(--line);border-radius:20px;padding:28px 24px;background:#fff;transition:transform .25s ease,box-shadow .25s ease}
.pp-slab:hover{transform:translateY(-6px);box-shadow:0 22px 50px rgba(11,13,18,.08)}
.pp-slab .pp-when{font:500 15px var(--font);color:var(--muted)}
.pp-slab .pp-pct{font:600 clamp(52px,6vw,72px)/1 var(--font);letter-spacing:-.05em;margin:10px 0 6px;color:var(--ink)}
.pp-slab .pp-pct small{font-size:.4em;letter-spacing:-.02em;color:var(--muted);font-weight:500}
.pp-slab p{margin:0;color:var(--ink-2);font-size:15px;line-height:1.5}
.pp-slab .pp-per{display:inline-block;margin-top:14px;padding:6px 10px;border-radius:999px;background:#f0f6ff;color:#1d4ed8;font:600 13px var(--font)}
.pp-slab.top{background:linear-gradient(160deg,#0b1220,#0f2a5c);border-color:transparent;color:#fff;box-shadow:0 26px 60px rgba(15,42,92,.35)}
.pp-slab.top .pp-when,.pp-slab.top p{color:#c7d3e6}.pp-slab.top .pp-pct{color:#4ade80}.pp-slab.top .pp-per{background:rgba(74,222,128,.14);color:#86efac}
.pp-slab .pp-flag{position:absolute;top:-12px;right:18px;padding:5px 10px;border-radius:999px;background:#22c55e;color:#04210f;font:600 12px var(--font)}
.pp-note{text-align:center;color:var(--muted);font-size:14px;margin:22px auto 0;max-width:60ch}
.pp-calc{display:grid;grid-template-columns:1fr 1fr;gap:0;border:1px solid var(--line);border-radius:24px;overflow:hidden;background:#fff;box-shadow:0 22px 60px rgba(11,13,18,.06)}
.pp-calc-in{padding:clamp(22px,3vw,36px);display:grid;gap:26px;align-content:start}
.pp-range label{display:flex;justify-content:space-between;align-items:baseline;font:500 15px var(--font);color:var(--ink-2);margin-bottom:12px}
.pp-range label b{font:600 22px var(--font);color:var(--ink);letter-spacing:-.02em}
.pp-range input[type=range]{width:100%;accent-color:var(--brand);height:6px}
.pp-range .pp-ticks{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:6px}
.pp-calc-out{background:linear-gradient(160deg,#0b1220,#0f2a5c);color:#fff;padding:clamp(22px,3vw,36px);display:grid;gap:18px;align-content:center}
.pp-calc-out .pp-k{font:500 14px var(--font);color:#9fb0c8}
.pp-big{font:600 clamp(40px,5vw,60px)/1 var(--font);letter-spacing:-.045em;color:#4ade80}
.pp-mid{font:600 clamp(24px,2.6vw,32px)/1.1 var(--font);letter-spacing:-.03em}
.pp-calc-out .pp-row{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding-top:18px;border-top:1px solid rgba(255,255,255,.12)}
.pp-calc-out .pp-slabtag{display:inline-flex;align-self:start;justify-self:start;padding:6px 11px;border-radius:999px;background:rgba(255,255,255,.1);font:600 13px var(--font)}
.pp-calc-out .btn{justify-self:start}
.pp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.pp-tile{border:1px solid var(--line);border-radius:18px;padding:22px;background:#fff}
.pp-tile i{display:grid;place-items:center;width:42px;height:42px;border-radius:12px;background:#f0f6ff;color:var(--brand);margin-bottom:14px}
.pp-tile i svg{width:22px;height:22px}
.pp-tile h3{font-size:18px;margin:0 0 6px;letter-spacing:-.02em}
.pp-tile p{margin:0;color:var(--muted);font-size:15px;line-height:1.5}
.pp-who{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
.pp-who article{border-radius:18px;padding:22px;background:#fff;border:1px solid var(--line)}
.pp-who h3{margin:0 0 6px;font-size:18px;letter-spacing:-.02em}
.pp-who p{margin:0 0 14px;color:var(--muted);font-size:15px;line-height:1.5}
.pp-who b{display:inline-block;padding:6px 10px;border-radius:999px;background:#ecfdf3;color:#15803d;font:600 13px var(--font)}
.pp-how{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;counter-reset:pp}
.pp-how article{position:relative;padding:26px 22px 22px;border-radius:18px;background:#fff;border:1px solid var(--line)}
.pp-how article:before{counter-increment:pp;content:counter(pp);display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--brand);color:#fff;font:600 16px var(--font);margin-bottom:14px}
.pp-how h3{margin:0 0 6px;font-size:18px}.pp-how p{margin:0;color:var(--muted);font-size:15px;line-height:1.5}
.pp-school{display:grid;grid-template-columns:1.2fr .8fr;gap:24px;align-items:center;border-radius:24px;padding:clamp(24px,4vw,44px);background:linear-gradient(135deg,#ecfdf3,#f0f6ff);border:1px solid #d7eadf}
.pp-school h2{margin:6px 0 10px}
.pp-school ul{margin:0;padding:0;list-style:none;display:grid;gap:10px}
.pp-school li{display:flex;gap:10px;align-items:flex-start;font-size:16px;color:var(--ink-2)}
.pp-school li svg{flex:0 0 18px;width:18px;height:18px;color:var(--green);margin-top:3px}
.pp-rules{max-width:820px;margin:0 auto;display:grid;gap:10px}
.pp-rules li{list-style:none;display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border-radius:14px;background:#fff;border:1px solid var(--line);font-size:15.5px;line-height:1.5;color:var(--ink-2)}
.pp-rules svg{flex:0 0 18px;width:18px;height:18px;color:var(--brand);margin-top:3px}
.pp-rules ul{padding:0;margin:0;display:grid;gap:10px}
.pp-faq{max-width:820px;margin:0 auto;display:grid;gap:10px}
.pp-faq details{border:1px solid var(--line);border-radius:14px;background:#fff;padding:0 18px}
.pp-faq summary{cursor:pointer;list-style:none;padding:16px 0;font:600 16px var(--font);display:flex;justify-content:space-between;gap:12px}
.pp-faq summary::-webkit-details-marker{display:none}
.pp-faq summary:after{content:"+";font-weight:500;color:var(--muted)}
.pp-faq details[open] summary:after{content:"−"}
.pp-faq p{margin:0 0 16px;color:var(--muted);line-height:1.6}
.pp-final{background:#08090c;color:#fff;text-align:center;border-radius:28px;padding:clamp(36px,6vw,64px) clamp(20px,4vw,48px);position:relative;overflow:hidden;overflow:clip}
.pp-final:before{content:"";position:absolute;inset:0;background:radial-gradient(500px 260px at 50% 0%,rgba(37,99,235,.45),transparent 70%),radial-gradient(400px 240px at 50% 100%,rgba(34,197,94,.25),transparent 70%)}
.pp-final>*{position:relative}
.pp-final h2{font-size:clamp(30px,4vw,48px);letter-spacing:-.04em;margin:0 0 12px;color:#fff}
.pp-final p{color:#b8c2d0;margin:0 auto 24px;max-width:46ch;font-size:17px}
.pp-thanks{max-width:620px;margin:0 auto;text-align:center;padding:clamp(56px,8vw,110px) 0}
.pp-thanks .pp-tick{display:grid;place-items:center;width:72px;height:72px;margin:0 auto 18px;border-radius:50%;background:#ecfdf3;color:#16a34a}
.pp-thanks .pp-tick svg{width:34px;height:34px}
.pp-thanks h1{font-size:clamp(32px,4vw,44px);letter-spacing:-.04em;margin:0 0 10px}
.pp-share{display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin-top:24px}
@media(max-width:960px){.pp-hero .wrap,.pp-calc,.pp-school{grid-template-columns:1fr}.pp-who{grid-template-columns:1fr 1fr}.pp-grid,.pp-how,.pp-slabs{grid-template-columns:1fr}}
@media(max-width:560px){.pp-who,.pp-two{grid-template-columns:1fr}.pp-calc-out .pp-row{grid-template-columns:1fr}.pp-hero h1 .pp-money{white-space:normal}}
`;

function pageShell(opts: { title: string; description: string; path: string; body: string }) {
  const url = `${SITE}${opts.path}`;
  return `<!doctype html>
<html lang="en-IN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" type="image/x-icon" href="/favicon.ico" />
  <title>${esc(opts.title)}</title>
  <meta name="description" content="${esc(opts.description)}" />
  <meta name="robots" content="index,follow,max-image-preview:large" />
  <link rel="canonical" href="${esc(url)}" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${esc(opts.title)}" />
  <meta property="og:description" content="${esc(opts.description)}" />
  <meta property="og:url" content="${esc(url)}" />
  <meta name="twitter:card" content="summary_large_image" />
  ${marketingHead()}${marketingCss()}<style>${CSS}</style>
</head>
<body class="marketing-page partners-page">
${marketingNav("/")}
<main>${opts.body}</main>
<div class="mk-end">${marketingFooter("/")}</div>
${marketingScript()}
</body>
</html>`;
}

function form(message: string, values: PartnerInput) {
  const v = (k: string) => esc(values[k] ?? "");
  const roleOptions = PARTNER_ROLES.map(([key, label]) => `<option value="${key}"${values.role === key ? " selected" : ""}>${label}</option>`).join("");
  const openStep2 = Boolean(message);
  return `<form class="pp-form" id="pp-form" method="post" action="/partners" novalidate>
    ${message ? `<p class="pp-msg" role="alert">${esc(message)}</p>` : ""}
    <div class="pp-hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
    <div class="pp-step1">
      <div class="pp-form">
        <label>Your name<input name="name" required autocomplete="name" placeholder="Full name" value="${v("name")}"></label>
        <label>Mobile (WhatsApp)<div class="pp-phone"><span>+91</span><input name="phone" required inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="10-digit number" value="${v("phone")}"></div></label>
        <button class="btn primary" type="button" data-pp-next>Register now</button>
      </div>
    </div>
    <div class="pp-step2"${openStep2 ? "" : " data-js-hide"}>
      <div class="pp-form">
        <div class="pp-two">
          <label>City<input name="city" autocomplete="address-level2" placeholder="e.g. Patna" value="${v("city")}"></label>
          <label>Email (optional)<input name="email" type="email" autocomplete="email" placeholder="you@email.com" value="${v("email")}"></label>
        </div>
        <label>Who are you?<select name="role">${roleOptions}</select></label>
        <div class="pp-two">
          <label>Your school (if any)<input name="schoolName" placeholder="School name" value="${v("schoolName")}"></label>
          <label>Schools you can reach<select name="schoolsKnown">${["1-2", "3-5", "5-10", "10-25", "25+"].map((o) => `<option${values.schoolsKnown === o ? " selected" : ""}>${o}</option>`).join("")}</select></label>
        </div>
        <label>Schools you want to refer first (optional)<textarea name="firstSchools" placeholder="School name, city, contact person">${v("firstSchools")}</textarea></label>
        <label class="pp-agree"><input type="checkbox" name="agree" value="1"${values.agree ? " checked" : ""}> <span>I agree to the <a href="#rules">partner rules</a> on this page.</span></label>
        <button class="btn primary" type="submit">Become a partner</button>
      </div>
    </div>
    <p class="pp-fine">Free to join. We call you within 2 working days.</p>
  </form>`;
}

/** The public partner page. `message` shows a form error; `values` refills the form after one. */
export async function partnerPageHtml(message = "", values: PartnerInput = {}) {
  const pricing = await getSitePricing();
  const rate = Math.max(1, pricing.perStudentMonthly || 5);
  const minimum = Math.max(0, pricing.minimumYearly || 0);
  const schoolYear = (students: number) => Math.max(minimum, rate * 12 * students);
  const ex500 = schoolYear(500);
  const per = (pct: number) => `₹${inr((ex500 * pct) / 100)} per 500-student school`;

  const slabs = PARTNER_SLABS.map((s, i) => {
    const when = s.to ? `${s.from}–${s.to} schools a month` : `${s.from}+ schools a month`;
    const blurb = [
      "Start with the schools you already know. Every school pays you.",
      "Bring a few schools a month and earn a quarter of each first year.",
      "Serious partners. Take schools from paper to digital every week.",
    ][i];
    return `<article class="pp-slab${i === 2 ? " top" : ""}">${i === 2 ? `<span class="pp-flag">Best earning</span>` : ""}<div class="pp-when">${when}</div><div class="pp-pct">${s.percent}%<small> of first year</small></div><p>${blurb}</p><span class="pp-per">${per(s.percent)}</span></article>`;
  }).join("");

  const why: [keyof typeof ICON, string, string][] = [
    ["fees", "Fees on UPI, receipts by itself", "Parents pay by UPI or link. Receipts and reminders go out without the office lifting a finger."],
    ["chat", "WhatsApp alerts parents love", "Absent alerts, fee reminders and notices reach parents on WhatsApp."],
    ["cal", "Attendance in seconds", "Teachers mark on the phone. Staff check in by location or QR."],
    ["doc", "Report cards in one click", "Marks, exams, report cards, ID cards and certificates, printed ready."],
    ["phone", "Apps for parents and teachers", "Android app for every role, plus the web office portal."],
    ["tag", "One fixed price, no bargaining", `₹${rate} per student per month. The same price for every school, so selling is easy.`],
  ];

  const who: [string, string, string][] = [
    ["Teachers", "You know your school and the schools around you. Bring them to digital.", "Extra income every month"],
    ["Principals & owners", "Your school runs on Anekio. Tell the schools in your network.", "Earn while you help others"],
    ["Education consultants", "You already visit schools. Add Anekio to what you offer.", "₹50,000+ a month at 5–7 schools"],
    ["IT & software sellers", "Schools ask you for software. Sell one that sells itself.", "Top slab: 40%"],
  ];

  const body = `
<section class="pp-hero">
  <div class="wrap">
    <div>
      <span class="pp-pill"><i></i>Anekio Partner Program</span>
      <h1>Take schools from paper to digital. <span class="pp-money">Earn ₹50,000+ a month.</span></h1>
      <p class="pp-sub">Bring <b>5–7 schools a month</b> to Anekio and earn <b>40% of every school's first year</b>. Start with even one school: every school pays you.</p>
      <div class="pp-badges"><span>${ICON.check}Zero investment</span><span>${ICON.check}Up to 40% per school</span><span>${ICON.check}Paid within 30 days</span></div>
    </div>
    <div class="pp-card" id="join">
      <h2>Become a partner</h2>
      <p class="pp-card-sub">Takes 1 minute. No fees, no targets.</p>
      <div class="pp-steps" aria-hidden="true"><i class="on"></i><i data-pp-dot2></i></div>
      ${form(message, values)}
    </div>
  </div>
</section>

<div class="pp-trust"><div class="wrap"><span>${ICON.check}Built for Indian schools</span><span>${ICON.check}Fees, attendance, exams, WhatsApp in one app</span><span>${ICON.check}One fixed price</span><span>${ICON.check}Set up in a day</span></div></div>

<section class="pp-sec" id="earn">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">How you earn</span><h2 class="section-title">The more schools you bring, the more you earn on each</h2><p class="lead">Your share of each school's first-year payment depends on how many schools you bring that month.</p></div>
    <div class="pp-slabs">${slabs}</div>
    <p class="pp-note">The rate applies to every school that month. A school counts in the month its first payment clears. Examples use today's price of ₹${rate} per student per month.</p>
  </div>
</section>

<section class="pp-sec soft" id="calculator">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">Earnings calculator</span><h2 class="section-title">See what you can earn</h2><p class="lead">Move the sliders. Bigger schools pay you more.</p></div>
    <div class="pp-calc" data-rate="${rate}" data-min="${minimum}">
      <div class="pp-calc-in">
        <div class="pp-range"><label for="pp-n">Schools you bring a month <b id="pp-n-out">5</b></label><input id="pp-n" type="range" min="1" max="10" step="1" value="5"><div class="pp-ticks"><span>1</span><span>5</span><span>10</span></div></div>
        <div class="pp-range"><label for="pp-s">Students per school <b id="pp-s-out">500</b></label><input id="pp-s" type="range" min="100" max="2000" step="50" value="500"><div class="pp-ticks"><span>100</span><span>1,000</span><span>2,000</span></div></div>
        <p class="fine" style="margin:0;color:var(--muted)">A school pays ₹${rate} per student per month${minimum ? `, at least ₹${inr(minimum)} a year` : ""}. You earn your slab's share of its first year.</p>
      </div>
      <div class="pp-calc-out" aria-live="polite">
        <span class="pp-slabtag" id="pp-slab">40% slab</span>
        <div><div class="pp-k">You earn every month</div><div class="pp-big" id="pp-month">₹0</div></div>
        <div class="pp-row"><div><div class="pp-k">In a year</div><div class="pp-mid" id="pp-year">₹0</div></div><div><div class="pp-k">Per school</div><div class="pp-mid" id="pp-per">₹0</div></div></div>
        <a class="btn primary" href="#join">Start earning</a>
      </div>
    </div>
    <p class="pp-note">Example only. What you earn depends on the schools you bring and their size.</p>
  </div>
</section>

<section class="pp-sec" id="why">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">Why schools say yes</span><h2 class="section-title">Easy to sell, because it makes the office's life easier</h2></div>
    <div class="pp-grid">${why.map(([ic, h, p]) => `<article class="pp-tile"><i>${ICON[ic]}</i><h3>${h}</h3><p>${p}</p></article>`).join("")}</div>
  </div>
</section>

<section class="pp-sec soft">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">Who can join</span><h2 class="section-title">Anyone who knows schools</h2></div>
    <div class="pp-who">${who.map(([h, p, b]) => `<article><h3>${h}</h3><p>${p}</p><b>${b}</b></article>`).join("")}</div>
  </div>
</section>

<section class="pp-sec">
  <div class="wrap">
    <div class="pp-school">
      <div><span class="eyebrow">Already using Anekio?</span><h2 class="section-title">Your school made the switch. Help the next one.</h2><p class="lead">You know what changed: fees on time, no registers, parents informed. Tell the schools you know, and earn on every one that joins.</p></div>
      <ul>
        <li>${ICON.check}Share how Anekio made your work easier</li>
        <li>${ICON.check}We give the demo and set the school up</li>
        <li>${ICON.check}You earn on every school that joins</li>
        <li><a class="btn primary" href="#join">Refer a school</a></li>
      </ul>
    </div>
  </div>
</section>

<section class="pp-sec soft">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">How it works</span><h2 class="section-title">Three steps</h2></div>
    <div class="pp-how">
      <article><h3>Join free</h3><p>Fill the form. We call you, explain everything and share a demo login.</p></article>
      <article><h3>Bring schools</h3><p>Tell us about a school before it buys, or give the demo yourself. We set the school up.</p></article>
      <article><h3>Get paid</h3><p>Your share is paid by UPI or bank within 30 days of the school's payment.</p></article>
    </div>
  </div>
</section>

<section class="pp-sec" id="rules">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">Simple rules</span><h2 class="section-title">Clear from day one</h2></div>
    <div class="pp-rules"><ul>
      <li>${ICON.check}<span>You earn a share of the <b>school's first-year payment</b>: 10% for 1–2 schools in a month, 25% for 3–4, 40% for 5 or more. The rate applies to every school that month.</span></li>
      <li>${ICON.check}<span>A school counts in the month its <b>first payment clears</b>.</span></li>
      <li>${ICON.check}<span><b>One fixed price</b> for every school. Partners can't give discounts. Offers come only as Anekio coupons, open to all.</span></li>
      <li>${ICON.check}<span>Commission is on the amount the school actually paid, <b>excluding GST</b>.</span></li>
      <li>${ICON.check}<span>Paid by UPI or bank transfer <b>within 30 days</b> of the school's payment. If a payment is refunded, its commission is cancelled.</span></li>
      <li>${ICON.check}<span>Tell us about a school <b>before it buys</b>. The first partner to tell us about a school gets it.</span></li>
      <li>${ICON.check}<span>TDS is deducted as per Indian tax rules, where it applies. Anekio may update these rules with 30 days' notice; commission already earned is never reduced.</span></li>
    </ul></div>
  </div>
</section>

<section class="pp-sec soft">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">Questions</span><h2 class="section-title">Partner FAQ</h2></div>
    <div class="pp-faq">
      <details><summary>Does it cost anything to join?</summary><p>No. Joining is free, and there are no targets or fees.</p></details>
      <details><summary>Do I need to be technical?</summary><p>No. Tell us about the school, or show the demo we give you. We do the setup and training.</p></details>
      <details><summary>Can I give a school a discount?</summary><p>No. Every school pays the same price. When Anekio runs an offer, it comes as a coupon that every partner can use.</p></details>
      <details><summary>Who gives the demo?</summary><p>You can, with our demo login, or we can. Either way the school counts for you if you told us about it first.</p></details>
      <details><summary>How do I tell you about a school?</summary><p>Message us on WhatsApp with the school's name, city and contact, before the school buys.</p></details>
      <details><summary>When and how am I paid?</summary><p>Within 30 days of the school's payment clearing, by UPI or bank transfer.</p></details>
    </div>
  </div>
</section>

<section class="pp-sec">
  <div class="wrap">
    <div class="pp-final"><h2>Every school still on paper is your next ₹${inr((ex500 * 40) / 100)}.</h2><p>Join free today. We'll call you within 2 working days.</p><a class="btn primary" href="#join">Become a partner</a></div>
  </div>
</section>

<script>
(function(){
  var calc=document.querySelector(".pp-calc");
  if(calc){
    var rate=+calc.dataset.rate||5,min=+calc.dataset.min||0;
    var n=document.getElementById("pp-n"),s=document.getElementById("pp-s");
    var fmt=function(x){return "₹"+Math.round(x).toLocaleString("en-IN")};
    var pct=function(k){return k>=5?40:k>=3?25:k>=1?10:0};
    var run=function(){
      var k=+n.value,st=+s.value,year=Math.max(min,rate*12*st),p=pct(k),per=year*p/100;
      document.getElementById("pp-n-out").textContent=k;
      document.getElementById("pp-s-out").textContent=st.toLocaleString("en-IN");
      document.getElementById("pp-slab").textContent=p+"% slab";
      document.getElementById("pp-month").textContent=fmt(per*k);
      document.getElementById("pp-year").textContent=fmt(per*k*12);
      document.getElementById("pp-per").textContent=fmt(per);
    };
    n.addEventListener("input",run);s.addEventListener("input",run);run();
  }
  var f=document.getElementById("pp-form");
  if(f){
    var s1=f.querySelector(".pp-step1"),s2=f.querySelector(".pp-step2"),dot=document.querySelector("[data-pp-dot2]");
    if(s2.hasAttribute("data-js-hide")){s2.hidden=true}else{f.querySelector("[data-pp-next]").hidden=true;if(dot)dot.classList.add("on")}
    f.querySelector("[data-pp-next]").addEventListener("click",function(){
      var name=f.elements.name,phone=f.elements.phone;
      if(name.value.trim().length<2){name.focus();name.setCustomValidity("Enter your name.");name.reportValidity();return}
      name.setCustomValidity("");
      if(phone.value.replace(/\\D/g,"").slice(-10).length<10){phone.focus();phone.setCustomValidity("Enter a 10-digit mobile number.");phone.reportValidity();return}
      phone.setCustomValidity("");
      s1.hidden=true;s2.hidden=false;if(dot)dot.classList.add("on");
      var c=f.elements.city;if(c)c.focus();
    });
  }
})();
</script>`;

  return pageShell({
    title: "Anekio Partner Program | Earn up to 40% bringing schools to digital",
    description: "Join the Anekio Partner Program. Bring schools from paper to digital and earn 10%, 25% or 40% of each school's first-year payment. Free to join, paid within 30 days.",
    path: "/partners",
    body,
  });
}

export function partnerThanksHtml(name: string) {
  const shareText = encodeURIComponent(`I just joined the Anekio Partner Program. Help schools go digital and earn up to 40% per school: ${SITE}/partners`);
  const body = `<section class="pp-sec"><div class="wrap"><div class="pp-thanks">
    <div class="pp-tick">${ICON.check}</div>
    <h1>Welcome aboard, ${esc(name.split(" ")[0] || "partner")}!</h1>
    <p class="lead" style="margin:0 auto">Thanks for joining the Anekio Partner Program. We'll call you on WhatsApp within 2 working days with your demo login and next steps.</p>
    <div class="pp-share">
      <a class="btn primary" href="https://wa.me/?text=${shareText}" target="_blank" rel="noopener">Share on WhatsApp</a>
      <a class="btn light" href="/partners#calculator">See the calculator</a>
      <a class="btn light" href="/">Visit Anekio</a>
    </div>
  </div></div></section>`;
  return pageShell({ title: "Thanks for joining · Anekio Partner Program", description: "Your Anekio partner application is saved.", path: "/partners", body });
}
