import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPublicName, publicName, revenueRange } from "../src/lib/leaderboard.ts";

test("public names default to first name and last initial", () => {
  assert.equal(defaultPublicName("Ganell Tubbs"), "Ganell T.");
  assert.equal(defaultPublicName("  Mary  Ann  smith "), "Mary S.");
  assert.equal(defaultPublicName("Cher"), "Cher");
  assert.equal(defaultPublicName(""), "Member");
  assert.equal(publicName({ public_name: "  ", name: "Sam Lee" }), "Sam L.");
  assert.equal(publicName({ public_name: "SL Studio", name: "Sam Lee" }), "SL Studio");
});

test("revenue ranges", () => {
  assert.equal(revenueRange(0), "$0");
  assert.equal(revenueRange(2900), "Under $100");
  assert.equal(revenueRange(10000), "$100–$499");
  assert.equal(revenueRange(99999), "$500–$999");
  assert.equal(revenueRange(100000), "$1k–$4.9k");
  assert.equal(revenueRange(2500000), "$25k+");
});
