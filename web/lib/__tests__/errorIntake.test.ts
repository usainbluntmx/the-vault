/**
 * Server error-intake sanitisation: untrusted client payload → bounded row.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeErrorReport } from "../server/errorIntake.ts";

test("a well-formed report is kept", () => {
  const clean = sanitizeErrorReport({
    scope: "react.boundary",
    message: "boom",
    stack: "Error: boom\n  at x",
    route: "/play",
    meta: { vault: 2, phase: "run", retry: false },
  });
  assert.deepEqual(clean, {
    scope: "react.boundary",
    message: "boom",
    stack: "Error: boom\n  at x",
    route: "/play",
    meta: { vault: 2, phase: "run", retry: false },
  });
});

test("missing or empty message is rejected", () => {
  assert.equal(sanitizeErrorReport(null), null);
  assert.equal(sanitizeErrorReport(undefined), null);
  assert.equal(sanitizeErrorReport("string"), null);
  assert.equal(sanitizeErrorReport([]), null);
  assert.equal(sanitizeErrorReport({}), null);
  assert.equal(sanitizeErrorReport({ message: "   " }), null);
  assert.equal(sanitizeErrorReport({ message: 42 }), null);
});

test("scope defaults and every field is clipped", () => {
  const clean = sanitizeErrorReport({
    message: "m".repeat(5000),
    scope: "s".repeat(200),
    stack: "t".repeat(9000),
    route: "r".repeat(500),
  })!;
  assert.equal(clean.message.length, 1000);
  assert.equal(clean.scope.length, 64);
  assert.equal(clean.stack!.length, 4000);
  assert.equal(clean.route!.length, 200);

  const noScope = sanitizeErrorReport({ message: "x" })!;
  assert.equal(noScope.scope, "client");
  assert.equal(noScope.stack, null);
  assert.equal(noScope.route, null);
  assert.equal(noScope.meta, null);
});

test("meta keeps only 8 primitive entries, clipped", () => {
  const meta: Record<string, unknown> = {
    ok: "value",
    n: 1,
    b: true,
    k1: "1",
    k2: 2,
    k3: 3,
    k4: 4,
    k5: 5,
    // past the 8-entry window, or non-primitive inside it: dropped
    k6: 6,
    k7: 7,
    nested: { a: 1 },
    arr: [1, 2],
    nil: null,
    fn: () => 1,
  };
  const clean = sanitizeErrorReport({ message: "x", meta })!;
  const keys = Object.keys(clean.meta!);
  assert.equal(keys.length, 8, "8 entries kept, only primitives survive");
  for (const k of keys) {
    assert.ok(["string", "number", "boolean"].includes(typeof clean.meta![k]), `${k} is primitive`);
  }
  for (const bad of ["k6", "k7", "nested", "arr", "nil", "fn"]) {
    assert.equal(clean.meta![bad], undefined, `${bad} dropped`);
  }

  // Non-primitives inside the first 8 are filtered out (fewer than 8 survive).
  const mixed = sanitizeErrorReport({ message: "x", meta: { a: { x: 1 }, b: "kept" } })!;
  assert.deepEqual(mixed.meta, { b: "kept" });

  const big = sanitizeErrorReport({
    message: "x",
    meta: { ["k".repeat(100)]: "v".repeat(500) },
  })!;
  const [key] = Object.keys(big.meta!);
  assert.equal(key.length, 40);
  assert.equal(String(big.meta![key]).length, 200);
});
