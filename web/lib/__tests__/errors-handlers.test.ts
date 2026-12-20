/**
 * Global window error handlers (window.onerror + unhandledrejection).
 * Separate file so the module-level "installed" flag and report cap start clean.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { installErrorHandlers } from "../errors.ts";

type Handler = (ev: unknown) => void;
type Call = { url: string; body: string };

const g = globalThis as unknown as { window?: unknown; fetch: unknown };
const listeners = new Map<string, Handler[]>();
const calls: Call[] = [];
const realFetch = globalThis.fetch;

g.window = {
  location: { pathname: "/play" },
  addEventListener: (type: string, fn: Handler) => {
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  },
};
g.fetch = async (url: string, init: { body?: string }) => {
  calls.push({ url, body: init.body ?? "" });
  return { ok: true };
};

test.after(() => {
  g.fetch = realFetch;
  delete g.window;
});

function dispatch(type: string, ev: unknown) {
  for (const fn of listeners.get(type) ?? []) fn(ev);
}

test("installErrorHandlers registers both listeners once", () => {
  installErrorHandlers();
  installErrorHandlers();
  assert.equal(listeners.get("error")?.length, 1);
  assert.equal(listeners.get("unhandledrejection")?.length, 1);
});

test("window error events are reported with file and line", () => {
  dispatch("error", { error: new Error("kaboom"), message: "kaboom", filename: "/_next/chunk.js", lineno: 42 });
  assert.equal(calls.length, 1);
  const body = JSON.parse(calls[0].body);
  assert.equal(calls[0].url, "/api/errors");
  assert.equal(body.scope, "window.onerror");
  assert.equal(body.message, "kaboom");
  assert.deepEqual(body.meta, { file: "/_next/chunk.js", line: 42 });
});

test("unhandled rejections are reported", () => {
  dispatch("unhandledrejection", { reason: new Error("rejected!") });
  const body = JSON.parse(calls[calls.length - 1].body);
  assert.equal(body.scope, "unhandledrejection");
  assert.equal(body.message, "rejected!");
});
