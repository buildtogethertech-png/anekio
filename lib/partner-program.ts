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
.pp-hero{position:relative;background:#fff;color:var(--ink);overflow:hidden;overflow:clip;padding:clamp(40px,6vw,80px) 0 clamp(48px,6vw,80px);border-bottom:1px solid var(--line)}
.pp-hero:before{content:none}
.pp-hero:after{content:none}
.pp-hero .wrap{position:relative;z-index:1;display:grid;grid-template-columns:1.1fr .9fr;gap:clamp(28px,5vw,64px);align-items:center}
.pp-pill{display:inline-flex;align-items:center;gap:8px;padding:7px 12px;border-radius:999px;background:#eff6ff;border:1px solid #dbeafe;font:500 14px/1 var(--font);color:#1d4ed8}
.pp-pill i{width:8px;height:8px;border-radius:50%;background:#22c55e;box-shadow:0 0 0 4px rgba(34,197,94,.2)}
.pp-hero h1{font-size:clamp(36px,4.6vw,58px);line-height:1.06;letter-spacing:-.04em;margin:20px 0 16px;color:var(--ink)}
.pp-hero h1 .pp-money{color:#16a34a;white-space:nowrap}
.pp-hero .pp-sub{font-size:clamp(17px,1.4vw,19px);line-height:1.55;color:var(--muted);max-width:34em;margin:0}
.pp-hero .pp-sub b{color:var(--ink);font-weight:600}
.pp-badges{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
.pp-badges span{display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;background:#fff;border:1px solid var(--line-2);font:500 14px/1 var(--font);color:var(--ink-2)}
.pp-badges svg{width:15px;height:15px;color:#16a34a}
.pp-card{background:#fff;color:var(--ink);border-radius:20px;padding:clamp(22px,3vw,32px);border:1px solid var(--line);box-shadow:0 12px 36px rgba(11,13,18,.08)}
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
.pp-slab.top{background:#f0fdf4;border-color:#bbf7d0;color:var(--ink);box-shadow:none}
.pp-slab.top .pp-when,.pp-slab.top p{color:var(--muted)}.pp-slab.top .pp-pct{color:#16a34a}.pp-slab.top .pp-per{background:#dcfce7;color:#15803d}
.pp-slab .pp-flag{position:absolute;top:-12px;right:18px;padding:5px 10px;border-radius:999px;background:#22c55e;color:#04210f;font:600 12px var(--font)}
.pp-note{text-align:center;color:var(--muted);font-size:14px;margin:22px auto 0;max-width:60ch}
.pp-calc{display:grid;grid-template-columns:1fr 1fr;gap:0;border:1px solid var(--line);border-radius:20px;overflow:hidden;background:#fff}
.pp-calc-in{padding:clamp(22px,3vw,36px);display:grid;gap:26px;align-content:start}
.pp-range label{display:flex;justify-content:space-between;align-items:baseline;font:500 15px var(--font);color:var(--ink-2);margin-bottom:12px}
.pp-range label b{font:600 22px var(--font);color:var(--ink);letter-spacing:-.02em}
.pp-range input[type=range]{width:100%;accent-color:var(--brand);height:6px}
.pp-range .pp-ticks{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:6px}
.pp-calc-out{background:#f7f8fa;border-left:1px solid var(--line);color:var(--ink);padding:clamp(22px,3vw,36px);display:grid;gap:18px;align-content:center}
.pp-calc-out .pp-k{font:500 14px var(--font);color:var(--muted)}
.pp-big{font:600 clamp(40px,5vw,56px)/1 var(--font);letter-spacing:-.045em;color:#16a34a}
.pp-mid{font:600 clamp(24px,2.6vw,32px)/1.1 var(--font);letter-spacing:-.03em}
.pp-calc-out .pp-row{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding-top:18px;border-top:1px solid var(--line)}
.pp-calc-out .pp-slabtag{display:inline-flex;align-self:start;justify-self:start;padding:6px 11px;border-radius:999px;background:#dcfce7;color:#15803d;font:600 13px var(--font)}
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
.pp-love{display:grid;grid-template-columns:repeat(4,1fr);gap:18px}
.pp-love article{border:1px solid var(--line);border-radius:18px;background:#fff;overflow:hidden;display:flex;flex-direction:column;transition:transform .25s ease,box-shadow .25s ease}
.pp-love article:hover{transform:translateY(-4px);box-shadow:0 18px 40px rgba(11,13,18,.07)}
.pp-vis{padding:20px;background:#f7f8fa;border-bottom:1px solid var(--line);min-height:190px;display:grid;align-items:center}
.pp-mock{background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px 14px;font:500 12px/1.45 var(--font);color:var(--ink-2);box-shadow:0 6px 16px rgba(11,13,18,.05)}
.pp-mock .t{display:flex;justify-content:space-between;align-items:center;font:600 12px var(--font);color:var(--ink);margin-bottom:8px}
.pp-mock .r{display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed #eef0f3}
.pp-mock .r:last-child{border-bottom:0}
.pp-mock .ok{color:#15803d;font-weight:600}
.pp-mock .tag{display:inline-block;padding:2px 7px;border-radius:999px;background:#dcfce7;color:#15803d;font:600 10.5px var(--font)}
.pp-mock .tag.blue{background:#dbeafe;color:#1d4ed8}
.pp-mock .tag.red{background:#fee2e2;color:#b91c1c}
.pp-wa{background:#e7f6ee;border:0;border-radius:12px;padding:12px}
.pp-wa .b{background:#fff;border-radius:10px 10px 10px 2px;padding:8px 10px;margin-bottom:8px;font:500 12px/1.45 var(--font);color:var(--ink-2);box-shadow:0 1px 2px rgba(0,0,0,.06)}
.pp-wa .b:last-child{margin-bottom:0}.pp-wa .b small{display:block;text-align:right;color:#8a94a3;font-size:10px;margin-top:2px}
.pp-wa .h{font:600 12px var(--font);color:#15803d;margin-bottom:8px}
.pp-dots{display:grid;grid-template-columns:repeat(8,1fr);gap:5px;margin:8px 0}
.pp-dots i{height:16px;border-radius:5px;background:#dcfce7}.pp-dots i.a{background:#fee2e2}
.pp-love .txt{padding:18px 20px 22px}
.pp-love h3{margin:0 0 6px;font-size:18px;letter-spacing:-.02em}
.pp-love p{margin:0;color:var(--muted);font-size:15px;line-height:1.5}
.pp-cta{text-align:center;margin-top:30px}
@media(max-width:960px){.pp-love{grid-template-columns:1fr 1fr}.pp-hero .wrap,.pp-calc,.pp-school{grid-template-columns:1fr}.pp-calc-out{border-left:0;border-top:1px solid var(--line)}.pp-who{grid-template-columns:1fr 1fr}.pp-grid,.pp-how,.pp-slabs{grid-template-columns:1fr}}
@media(max-width:560px){.pp-love{grid-template-columns:1fr}.pp-who,.pp-two{grid-template-columns:1fr}.pp-calc-out .pp-row{grid-template-columns:1fr}.pp-hero h1 .pp-money{white-space:normal}}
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
${marketingNav("/", true)}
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
    return `<article class="pp-slab${i === 2 ? " top" : ""}">${i === 2 ? `<span class="pp-flag">Best earning</span>` : ""}<div class="pp-when">${when}</div><div class="pp-pct">${s.percent}%<small> of first year</small></div><span class="pp-per">${per(s.percent)}</span></article>`;
  }).join("");

  const body = `
<section class="pp-hero">
  <div class="wrap">
    <div>
      <span class="pp-pill"><i></i>Anekio Partner Program</span>
      <h1>Help schools manage everything better. <span class="pp-money">Earn up to ₹50,000+ a month.</span></h1>
      <p class="pp-sub">Introduce schools to Anekio: fees, attendance, exams and parents in one simple app. Earn up to <b>40% of every school's first year</b>. Free to join.</p>
      <div class="pp-badges"><span>${ICON.check}Zero investment</span><span>${ICON.check}Paid within 30 days</span></div>
    </div>
    <div class="pp-card" id="join">
      <h2>Become a partner</h2>
      <p class="pp-card-sub">Takes 1 minute.</p>
      <div class="pp-steps" aria-hidden="true"><i class="on"></i><i data-pp-dot2></i></div>
      ${form(message, values)}
    </div>
  </div>
</section>

<section class="pp-sec soft" id="why">
  <div class="wrap">
    <div class="pp-head"><span class="eyebrow">Easy to recommend</span><h2 class="section-title">Why schools will love Anekio</h2><p class="lead">One simple app for the school office, teachers and parents: fees, attendance, exams and notices, on web and Android.</p></div>
    <div class="pp-love">
      <article>
        <div class="pp-vis"><div class="pp-mock"><div class="t">Fee receipt <span class="tag">Paid · UPI</span></div><div class="r"><span>Aarav Kumar · 5-A</span><span>₹1,500</span></div><div class="r"><span>Receipt</span><span>RCPT/26-27/00042</span></div><div class="r"><span>Sent to parent</span><span class="ok">✓ WhatsApp</span></div></div></div>
        <div class="txt"><h3>Fees without the chasing</h3><p>Parents pay by UPI. Receipts and reminders go out by themselves.</p></div>
      </article>
      <article>
        <div class="pp-vis"><div class="pp-wa"><div class="h">School · WhatsApp</div><div class="b">Aarav is absent today, 2 Dec.<small>9:12 AM</small></div><div class="b">Fee of ₹1,500 is due by 10 Dec. Pay here: anekio.com/pay/…<small>10:00 AM</small></div></div></div>
        <div class="txt"><h3>Parents always informed</h3><p>Absent alerts, fee reminders and notices reach parents on WhatsApp.</p></div>
      </article>
      <article>
        <div class="pp-vis"><div class="pp-mock"><div class="t">Class 5-A · Today <span class="tag blue">Marked</span></div><div class="pp-dots"><i></i><i></i><i></i><i class="a"></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i class="a"></i><i></i><i></i></div><div class="r"><span>Present 30 · Absent 2</span><span class="ok">✓ Parents told</span></div></div></div>
        <div class="txt"><h3>Attendance in seconds</h3><p>Teachers mark on the phone. Staff check in by location or QR.</p></div>
      </article>
      <article>
        <div class="pp-vis"><div class="pp-mock"><div class="t">Report card · Term 1 <span class="tag">Published</span></div><div class="r"><span>Mathematics</span><span>A1</span></div><div class="r"><span>Science</span><span>A2</span></div><div class="r"><span>English</span><span>A1</span></div></div></div>
        <div class="txt"><h3>Report cards in one click</h3><p>Marks to printed report cards, ID cards and certificates, ready in minutes.</p></div>
      </article>
    </div>
    <div class="pp-cta"><a class="btn primary" href="#join">Become a partner</a></div>
  </div>
</section>

<section class="pp-sec" id="earn">
  <div class="wrap">
    <div class="pp-head"><h2 class="section-title">How much you earn</h2><p class="lead">The more schools you bring in a month, the bigger your share of each.</p></div>
    <div class="pp-slabs">${slabs}</div>
    <div class="pp-calc" data-rate="${rate}" data-min="${minimum}" style="margin-top:28px">
      <div class="pp-calc-in">
        <div class="pp-range"><label for="pp-n">Schools a month <b id="pp-n-out">5</b></label><input id="pp-n" type="range" min="1" max="10" step="1" value="5"></div>
        <div class="pp-range"><label for="pp-s">Students per school <b id="pp-s-out">500</b></label><input id="pp-s" type="range" min="100" max="2000" step="50" value="500"></div>
      </div>
      <div class="pp-calc-out" aria-live="polite">
        <span class="pp-slabtag" id="pp-slab">40% slab</span>
        <div><div class="pp-k">You earn every month</div><div class="pp-big" id="pp-month">₹0</div></div>
        <div class="pp-row"><div><div class="pp-k">In a year</div><div class="pp-mid" id="pp-year">₹0</div></div><div><div class="pp-k">Per school</div><div class="pp-mid" id="pp-per">₹0</div></div></div>
      </div>
    </div>
    <p class="pp-note">Example only. Schools pay ₹${rate} per student per month. What you earn depends on the schools you bring.</p>
  </div>
</section>

<section class="pp-sec soft" id="rules">
  <div class="wrap">
    <div class="pp-head"><h2 class="section-title">How it works</h2></div>
    <div class="pp-how">
      <article><h3>Join free</h3><p>We call you and share a demo login.</p></article>
      <article><h3>Bring schools</h3><p>Tell us about a school before it buys. We set it up.</p></article>
      <article><h3>Get paid</h3><p>By UPI or bank, within 30 days of the school's payment.</p></article>
    </div>
    <div class="pp-rules" style="margin-top:28px"><ul>
      <li>${ICON.check}<span>One fixed price for every school. No discounts; only Anekio coupons.</span></li>
      <li>${ICON.check}<span>Your share is of the amount paid, excluding GST. Refunds cancel it. TDS as per law.</span></li>
      <li>${ICON.check}<span>A school counts in the month its first payment clears. The first partner to tell us about it gets it.</span></li>
    </ul></div>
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
    title: "Anekio Partner Program | Help schools manage better and earn",
    description: "Join the Anekio Partner Program. Help schools manage fees, attendance, exams and parents in one app, and earn 10%, 25% or 40% of each school's first-year payment. Free to join, paid within 30 days.",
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
