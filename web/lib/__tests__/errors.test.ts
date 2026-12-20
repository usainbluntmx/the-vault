/**
 * Client error tracker: payload shape and the per-page cap.
 * (Window handlers live in errors-handlers.test.ts — separate process.)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { reportError } from "../errors.ts";

type Call = { url: string; init: { method?: string; keepalive?: boolean; body?: string } };

const g = globalThis as unknown as { window?: unknown; fetch: unknown };
const calls: Call[] = [];
const realFetch = globalThis.fetch;

g.window = { location: { pathname: "/play" } };
g.fetch = async (url: string, init: Call["init"]) => {
  calls.push({ url, init });
  return { ok: true };
};

test.after(() => {
  g.fetch = realFetch;
  delete g.window;
});

test("reportError posts a bounded payload to /api/errors", () => {
  reportError("react.boundary", new Error("boom"), { vault: 2, phase: "run" });
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.url, "/api/errors");
  assert.equal(c.init.method, "POST");
  assert.equal(c.init.keepalive, true);
  const body = JSON.parse(c.init.body!);
  assert.equal(body.scope, "react.boundary");
  assert.equal(body.message, "boom");
  assert.match(body.stack, /boom/);
  assert.equal(body.route, "/play");
  assert.deepEqual(body.meta, { vault: 2, phase: "run" });
});

test("non-Error values are normalised", () => {
  reportError("x", "a string failure");
  assert.equal(JSON.parse(calls[calls.length - 1].init.body!).message, "a string failure");
  reportError("x", { code: 7 });
  assert.equal(JSON.parse(calls[calls.length - 1].init.body!).message, '{"code":7}');
});

test("a broken reporter never throws", () => {
  const prev = g.fetch;
  g.fetch = (url: string, init: Call["init"]) => {
    calls.push({ url, init });
    throw new Error("network down");
  };
  assert.doesNotThrow(() => reportError("x", new Error("still fine")));
  g.fetch = prev;
});

test("at most 8 reports are sent per page load", () => {
  const before = calls.length;
  assert.ok(before < 8, "earlier tests left room for the cap");
  for (let i = 0; i < 12; i++) reportError("flood", new Error(`e${i}`));
  assert.equal(calls.length, 8, "cap hit exactly at MAX_PER_PAGE");
  assert.equal(calls.length - before, 8 - before, "everything past the cap is dropped");
  assert.equal(JSON.parse(calls[7].init.body!).scope, "flood");
});
