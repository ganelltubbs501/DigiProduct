import { test } from "node:test";
import assert from "node:assert/strict";
import { changelogDraft, diffSnapshots, entitledVersion, updatesActive, updatesUntil, type Snapshot } from "../src/lib/versions-math.ts";

const base: Snapshot = { title: "Guide", tagline: "", sections: [{ title: "Start", content: "Hello there." }, { title: "Taxes", content: "" }, { title: "Old", content: "Bye." }], files: [{ id: "f1", name: "a.xlsx", size: 1 }] };

test("the changelog draft names new, written, revised and removed parts", () => {
  const cur: Snapshot = {
    ...base,
    sections: [{ title: "Start", content: "Hello there, friend." }, { title: "Taxes", content: "Pay quarterly." }, { title: "Bonus: templates", content: "Use these." }],
    files: [{ id: "f2", name: "b.pdf", size: 1 }],
  };
  assert.deepEqual(diffSnapshots(base, cur), ["Revised: Start", "Section written: Taxes", "New section: Bonus: templates", "Removed section: Old", "New file: b.pdf", "Removed file: a.xlsx"]);
  assert.equal(changelogDraft(["A", "B"]), "- A\n- B");
  assert.deepEqual(diffSnapshots(base, base), []);
});

test("buyers with updates for life always get the latest version", () => {
  const v = [{ version: 1, created_at: "2026-01-01T00:00:00Z" }, { version: 2, created_at: "2027-06-01T00:00:00Z" }];
  assert.equal(entitledVersion({ version_at_purchase: 1, updates_until: null }, v), 2);
});

test("living buyers keep the last version released inside their year, never less than what they bought", () => {
  const v = [{ version: 1, created_at: "2026-01-01T00:00:00Z" }, { version: 2, created_at: "2026-05-01T00:00:00Z" }, { version: 3, created_at: "2027-06-01T00:00:00Z" }];
  assert.equal(entitledVersion({ version_at_purchase: 1, updates_until: "2027-02-01T00:00:00Z" }, v), 2);
  assert.equal(entitledVersion({ version_at_purchase: 3, updates_until: "2026-02-01T00:00:00Z" }, v), 3);
  assert.ok(updatesActive({ updates_until: null }));
  assert.ok(!updatesActive({ updates_until: "2026-01-01T00:00:00Z" }, Date.parse("2026-06-01")));
  assert.equal(updatesUntil("all", new Date("2026-12-05T00:00:00Z")), null);
  assert.equal(updatesUntil("living", new Date("2026-12-05T00:00:00Z")), "2027-12-05T00:00:00.000Z");
});
