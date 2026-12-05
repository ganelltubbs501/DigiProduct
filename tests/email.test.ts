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

import { fillTestimonialSlots, reviewsForPrompt, testimonialRule, TESTIMONIAL_SLOT_TEXT } from "../src/lib/testimonials.ts";
import { buildFollowupEmail, secondEmailFromAsset } from "../src/lib/email-content.ts";

test("the canonical slot and older free-form variants are all filled; other brackets are left alone", () => {
  const legacy = "[PLACEHOLDER: Real testimonial from a verified reader. Include name, role, and company only with the reader's explicit written permission, and never paraphrase or edit what they said beyond fixing obvious typos.]";
  const copy = `## What Readers Say\n\n${legacy}\n\n[PLACEHOLDER: Real testimonial from a verified reader.]\n\n${TESTIMONIAL_SLOT_TEXT}\n\n[REVIEW REQUEST LINK] [PRICE]`;
  const q = (body: string) => ({ rating: 5, body, name: "Sam K." });
  const r = fillTestimonialSlots(copy, [q("One"), q("Two"), q("Three")]);
  assert.equal(r.slots, 3);
  assert.equal(r.filled, 3);
  assert.ok(!r.content.includes("PLACEHOLDER"));
  assert.ok(r.content.includes("[REVIEW REQUEST LINK] [PRICE]"));
  assert.ok(testimonialRule().includes(TESTIMONIAL_SLOT_TEXT));
});

test("a review already on the page is not used again", () => {
  const q = { rating: 5, body: "Saved me hours.", name: "Sam K." };
  const once = fillTestimonialSlots("[TESTIMONIAL]\n\n[TESTIMONIAL]", [q]);
  assert.equal(once.filled, 1);
  const twice = fillTestimonialSlots(once.content, [q]);
  assert.equal(twice.filled, 0);
  assert.equal(twice.content, once.content);
});

test("testimonial slots are filled in order with real quotes; extra slots stay", () => {
  const copy = "Intro\n\n[TESTIMONIAL 1]\n\nMore\n\n[PLACEHOLDER: customer review]\n\n[Testimonial 3]";
  const r = fillTestimonialSlots(copy, [
    { rating: 5, body: "Saved me hours.", name: "Sam K." },
    { rating: 4, body: "", name: "Rating only" },
    { rating: 4, body: "Clear and practical.\nWorth it.", name: "Verified buyer" },
  ]);
  assert.equal(r.slots, 3);
  assert.equal(r.filled, 2);
  assert.match(r.content, /> "Saved me hours\."\n> — Sam K\., verified buyer \(★★★★★\)/);
  assert.match(r.content, /"Clear and practical\. Worth it\."/);
  assert.match(r.content, /\[Testimonial 3\]$/);
  assert.equal(reviewsForPrompt([{ rating: 3, body: " ", name: "x" }]), "");
});

test("check-in uses the Welcome asset's second email; review request has an opt-out", () => {
  const welcome = "Subject: Welcome!\n\nHi [FIRST NAME], start here: [ACCESS LINK]\n\n## Day 3 check-in\n\nSubject: Quick check-in on [PRODUCT NAME]\n\nHi [FIRST NAME], how far did you get? Your link: [ACCESS LINK]. Reply if stuck.\n\n[YOUR NAME]";
  assert.equal(secondEmailFromAsset(welcome)?.subject, "Quick check-in on [PRODUCT NAME]");
  const base = { productTitle: "Kit", sellerName: "Ganell", accessUrl: "https://s/download/t", reviewUrl: "https://s/download/t#review", stopUrl: "https://s/download/t?stop=1", storeUrl: "https://s/p/kit" };
  const c = buildFollowupEmail({ ...base, kind: "checkin", asset: welcome });
  assert.equal(c.usedAgentCopy, true);
  assert.equal(c.subject, "Quick check-in on Kit");
  assert.match(c.text, /Your link: https:\/\/s\/download\/t\./);
  assert.match(c.text, /Stop follow-up emails about this purchase: https:\/\/s\/download\/t\?stop=1/);
  const r = buildFollowupEmail({ ...base, kind: "review_request" });
  assert.equal(r.usedAgentCopy, false);
  assert.match(r.text, /Rate it: https:\/\/s\/download\/t#review/);
  assert.match(r.html, /download\/t\?stop=1/);
});
