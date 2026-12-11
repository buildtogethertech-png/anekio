import type { PrismaClient } from "@prisma/client";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPushedTestDatabase, type TestDatabase } from "../support/test-database";

let app: Express;
let prisma: PrismaClient;
let database: TestDatabase;
let partners: typeof import("../../lib/partner-program");

describe.sequential("partner program", () => {
  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    delete process.env.VERCEL;
    process.env.JWT_SECRET = "partner-program-test-secret-long-enough";
    database = createPushedTestDatabase();
    vi.resetModules();
    prisma = (await import("../../lib/prisma")).prisma;
    partners = await import("../../lib/partner-program");
    app = (await import("../../server/index")).default;
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    database?.cleanup();
  });

  it("pays 10% for 1-2 schools a month, 25% for 3-4, 40% for 5 or more", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(partners.partnerPercent)).toEqual([0, 10, 10, 25, 25, 40, 40]);
  });

  it("shows the page with the slabs and the calculator", async () => {
    const res = await request(app).get("/partners");
    expect(res.status).toBe(200);
    expect(res.text).toContain("Help schools manage everything better.");
    expect(res.text).toMatch(/10%<small>[\s\S]*25%<small>[\s\S]*40%<small>/);
    expect(res.text).toContain('class="pp-calc"');
  });

  it("refuses a form without a mobile or without the terms, and keeps what was typed", async () => {
    const noPhone = await request(app).post("/partners").type("form").send({ name: "Asha Rao", phone: "123", agree: "1" });
    expect(noPhone.status).toBe(400);
    expect(noPhone.text).toContain("Enter a 10-digit mobile number.");
    const noTerms = await request(app).post("/partners").type("form").send({ name: "Asha Rao", phone: "9876512345", city: "Ranchi" });
    expect(noTerms.status).toBe(400);
    expect(noTerms.text).toContain("Please accept the partner terms.");
    expect(noTerms.text).toContain('value="Ranchi"');
    expect(await prisma.partnerApplication.count()).toBe(0);
  });

  it("saves an application once, even when the same number sends it twice", async () => {
    const form = { name: "Asha Rao", phone: "+91 98765 12345", city: "Ranchi", role: "TEACHER", schoolsKnown: "3-5", agree: "1" };
    const first = await request(app).post("/partners").type("form").send(form);
    expect(first.status).toBe(200);
    expect(first.text).toContain("Welcome aboard, Asha!");
    await request(app).post("/partners").type("form").send({ ...form, city: "Patna" });
    const rows = await prisma.partnerApplication.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Asha Rao", phone: "9876512345", city: "Patna", role: "TEACHER", schoolsKnown: "3-5", status: "NEW" });
  });

  it("ignores bots that fill the hidden field", async () => {
    const res = await request(app).post("/partners").type("form").send({ name: "Bot", phone: "9000000009", agree: "1", website: "spam.example" });
    expect(res.status).toBe(200);
    expect(await prisma.partnerApplication.count({ where: { phone: "9000000009" } })).toBe(0);
  });

  it("lets the team approve with a code", async () => {
    const row = await prisma.partnerApplication.findFirstOrThrow();
    const saved = await partners.updatePartnerApplication(row.id, { status: "APPROVED", code: "asha-25", notes: "Called, good fit" });
    expect(saved).toMatchObject({ status: "APPROVED", code: "ASHA25", notes: "Called, good fit" });
  });
});
