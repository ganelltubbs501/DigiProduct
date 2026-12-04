import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDeliveryEmail, firstEmailFromAsset, type DeliveryInput } from "../src/lib/email-content.ts";
import { MIGRATIONS } from "../src/lib/migrations.ts";

const base: DeliveryInput = {
  productTitle: "The 1-CSM Playbook",
  sellerName: "Ganell",
  accessUrl: "https://shop.example/download/tok123",
  storeUrl: "https://shop.example/p/playbook",
  fileNames: ["Worksheet.pdf"],
  hasWrittenContent: true,
  kind: "delivery",
};

test("plain delivery email has the link, files and no claims", () => {
  const e = buildDeliveryEmail(base);
  assert.equal(e.usedAgentCopy, false);
  assert.equal(e.subject, "Your copy of The 1-CSM Playbook");
  assert.match(e.text, /https:\/\/shop\.example\/download\/tok123/);
  assert.match(e.text, /Worksheet\.pdf/);
  assert.match(e.html, /href="https:\/\/shop\.example\/download\/tok123"/);
});

test("welcome asset is used when every placeholder can be filled", () => {
  const asset = `# Welcome email\n\n**Subject:** You're in: [PRODUCT NAME]\n\nHi [FIRST NAME],\n\nThanks for grabbing [PRODUCT NAME]. Start here: [ACCESS LINK]. Do step one today.\n\n[YOUR NAME]\n\n## Day 3 check-in email\n\nSubject: How's it going?\n\nJust checking in.`;
  const e = buildDeliveryEmail({ ...base, welcomeAsset: asset });
  assert.equal(e.usedAgentCopy, true);
  assert.equal(e.subject, "You're in: The 1-CSM Playbook");
  assert.match(e.text, /Hi there,/);
  assert.match(e.text, /Start here: https:\/\/shop\.example\/download\/tok123/);
  assert.match(e.text, /\nGanell\n/);
  assert.doesNotMatch(e.text, /Just checking in/, "day-3 email must not be included");
});

test("welcome asset with an unfillable placeholder falls back to the plain email", () => {
  const asset = "Subject: Welcome!\n\nThanks for buying. Join our community at [COMMUNITY LINK NAME HERE] and read [TESTIMONIAL].";
  const e = buildDeliveryEmail({ ...base, welcomeAsset: asset });
  assert.equal(e.usedAgentCopy, false);
  assert.match(e.note ?? "", /\[TESTIMONIAL\]/);
});

test("recovery email and HTML escaping", () => {
  const e = buildDeliveryEmail({ ...base, kind: "recovery", productTitle: "<b>Evil</b> & co" });
  assert.match(e.subject, /access link/);
  assert.doesNotMatch(e.html, /<b>Evil<\/b>/);
  assert.match(e.html, /&lt;b&gt;Evil&lt;\/b&gt; &amp; co/);
});

test("firstEmailFromAsset handles a plain asset with no second email", () => {
  const r = firstEmailFromAsset("Subject line: Hello\n\nBody text here.");
  assert.equal(r.subject, "Hello");
  assert.equal(r.body, "Body text here.");
});

test("migrations have unique, increasing ids and names", () => {
  const ids = MIGRATIONS.map((m) => m.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(MIGRATIONS.map((m) => m.name)).size, MIGRATIONS.length);
});
