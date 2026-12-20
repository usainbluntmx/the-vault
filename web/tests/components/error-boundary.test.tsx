/**
 * React error boundary: a render crash becomes a reload screen instead of a
 * blank page, and the error is shipped to /api/errors.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import ErrorBoundary from "../../components/ErrorBoundary";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function Boom(): never {
  throw new Error("render exploded");
}

describe("ErrorBoundary", () => {
  it("renders children when nothing throws", () => {
    render(
      <ErrorBoundary>
        <p>all good</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("all good")).toBeTruthy();
  });

  it("catches a render crash, shows the fallback and reports the error", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls: { url: string; body: string }[] = [];
    globalThis.fetch = vi.fn(async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body ?? "" });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByText("THE VAULT HIT A WALL")).toBeTruthy();
    expect(screen.getByRole("button", { name: /RELOAD THE VAULT/i })).toBeTruthy();

    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1));
    const body = JSON.parse(calls[0].body);
    expect(calls[0].url).toBe("/api/errors");
    expect(body.scope).toBe("react.boundary");
    expect(body.message).toBe("render exploded");
    expect(typeof body.stack).toBe("string");
    errSpy.mockRestore();
  });
});
