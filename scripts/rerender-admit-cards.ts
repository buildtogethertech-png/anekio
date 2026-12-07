/**
 * One-off: re-render a school's issued admit cards from their saved data so exam dates saved without a year
 * ("8 Dec") print with the session year instead of 2001. Number, QR and link stay the same.
 *   node rerender-admit-cards.cjs --org <orgId>                     dry run
 *   node rerender-admit-cards.cjs --org <orgId> --apply <backup.json>  write (backs up old HTML first)
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { prisma } from "../lib/prisma";
import { setTenantOrg } from "../lib/tenant-context";
import { rerenderIssuedDocumentHtml } from "../lib/document-studio";

const arg = (name: string) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] || "" : "";
};
const DATE_CELL = /[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4}/g;

async function main() {
  const find = arg("--find");
  if (find) {
    console.log(await prisma.saasOrg.findMany({ where: { schoolName: { contains: find } }, select: { id: true, schoolName: true, city: true } }));
    return;
  }
  const orgId = arg("--org");
  if (!orgId) throw new Error("Pass --org <orgId> (or --find <school name>)");
  const backupPath = arg("--apply");
  setTenantOrg(orgId);
  const rows = await prisma.issuedDocument.findMany({
    where: { orgId, type: "ADMIT_CARD", status: "VALID" },
    include: { templateVersion: true },
    orderBy: { documentNumber: "asc" },
  });
  const changes: { id: string; documentNumber: string; before: string[]; after: string[]; html: string; oldHtml: string; oldHash: string }[] = [];
  let unchanged = 0;
  let unsafe = 0;
  for (const row of rows) {
    if (!/ 2001</.test(row.renderedHtml)) { unchanged += 1; continue; }
    const html = await rerenderIssuedDocumentHtml(row);
    // Only the date cells may differ; anything else (QR, logo, layout) means this is not a pure date fix.
    if (html.replace(DATE_CELL, "D") !== row.renderedHtml.replace(DATE_CELL, "D") || / 2001</.test(html)) {
      unsafe += 1;
      console.log(`SKIP ${row.documentNumber}: re-render differs beyond the dates`);
      continue;
    }
    changes.push({ id: row.id, documentNumber: row.documentNumber, before: row.renderedHtml.match(DATE_CELL) || [], after: html.match(DATE_CELL) || [], html, oldHtml: row.renderedHtml, oldHash: row.fileHash });
  }
  console.log(`admit cards: ${rows.length} valid, ${changes.length} to fix, ${unchanged} already fine, ${unsafe} skipped`);
  for (const c of changes) console.log(`${c.documentNumber}: ${c.before.join(" | ")}  ->  ${c.after.join(" | ")}`);
  if (!backupPath) { console.log("Dry run: nothing written."); return; }
  writeFileSync(backupPath, JSON.stringify(changes.map((c) => ({ id: c.id, documentNumber: c.documentNumber, renderedHtml: c.oldHtml, fileHash: c.oldHash }))));
  console.log(`Backup of ${changes.length} cards written to ${backupPath}`);
  for (const c of changes) {
    await prisma.issuedDocument.update({ where: { id: c.id }, data: { renderedHtml: c.html, fileHash: createHash("sha256").update(c.html).digest("hex") } });
  }
  console.log(`Updated ${changes.length} cards.`);
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
