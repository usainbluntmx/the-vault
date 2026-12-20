/**
 * Non-custodial sign-in from the auth screen: the wallet signs the server's
 * challenge and the session is created by /api/auth/wallet.
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import nacl from "tweetnacl";
import { Keypair } from "@solana/web3.js";
import AuthScreen from "../../components/AuthScreen";

type FakeWallet = {
  isPhantom?: boolean;
  publicKey?: { toBase58: () => string };
  connect: (opts?: unknown) => Promise<{ publicKey: { toBase58: () => string } }>;
  signMessage: (m: Uint8Array, d?: string) => Promise<{ signature: Uint8Array }>;
  signTransaction: (t: unknown) => Promise<unknown>;
};

function installWallet(wallet: FakeWallet | null) {
  const w = window as unknown as { phantom?: unknown; solflare?: unknown; solana?: unknown };
  delete w.phantom;
  delete w.solflare;
  delete w.solana;
  if (wallet) w.phantom = { solana: wallet };
}

function resetWallet() {
  installWallet(null);
  localStorage.clear();
}

afterEach(() => {
  resetWallet();
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// jsdom realms: copy bytes into this realm before handing them to tweetnacl.
const bytes = (b: Uint8Array | Buffer | number[]) => Uint8Array.from(Array.from(b));
const verify = (signature: Uint8Array, text: string, pubkey: Uint8Array) =>
  nacl.sign.detached.verify(bytes(Buffer.from(text, "utf8")), bytes(signature), bytes(pubkey));

describe("AuthScreen · wallet connect", () => {
  it("offers a wallet button and explains when no wallet is installed", async () => {
    const onAuthed = vi.fn();
    render(<AuthScreen onAuthed={onAuthed} />);
    const btn = screen.getByRole("button", { name: /CONNECT A WALLET/i });
    // hasWallet() runs in an effect; wait for the client state to settle.
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    await waitFor(() =>
      expect(screen.getByText(/NO WALLET FOUND — INSTALL PHANTOM OR SOLFLARE/i)).toBeTruthy(),
    );
    expect(onAuthed).not.toHaveBeenCalled();
  });

  it("signs the server challenge with Phantom and signs in", async () => {
    const kp = Keypair.generate();
    const pk = kp.publicKey.toBase58();
    const challenge = `THE VAULT · SIGN IN\nwallet: ${pk}\nnonce: n1\nissued: 2026-12-20T00:00:00.000Z`;
    // jsdom hands a different-realm Uint8Array via TextEncoder; copy the bytes
    // into this realm so tweetnacl accepts them (in a browser they are the same).
    const signMessage = vi.fn(async (m: Uint8Array) => ({
      signature: nacl.sign.detached(Uint8Array.from(Array.from(m)), kp.secretKey),
    }));
    installWallet({
      isPhantom: true,
      publicKey: kp.publicKey,
      connect: vi.fn(async () => ({ publicKey: kp.publicKey })),
      signMessage,
      signTransaction: vi.fn(async (t) => t),
    });

    const fetchSpy = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if (url.startsWith("/api/auth/wallet?wallet=")) {
        expect(url).toBe(`/api/auth/wallet?wallet=${pk}`);
        return json(200, { message: challenge, nonce: "n1" });
      }
      if (url === "/api/auth/wallet" && init?.method === "POST") {
        const body = JSON.parse(init.body ?? "{}");
        expect(body.wallet).toBe(pk);
        const sig = Buffer.from(body.signature, "base64");
        expect(sig.length).toBe(64);
        expect(verify(Uint8Array.from(sig), challenge, Uint8Array.from(kp.publicKey.toBuffer()))).toBe(true);
        return json(200, { address: pk });
      }
      return json(404, { error: "not_found" });
    });
    vi.stubGlobal("fetch", fetchSpy);

    const onAuthed = vi.fn();
    render(<AuthScreen onAuthed={onAuthed} />);
    const btn = await screen.findByRole("button", { name: /CONNECT PHANTOM · NON-CUSTODIAL/i });
    fireEvent.click(btn);

    await waitFor(() => expect(onAuthed).toHaveBeenCalledTimes(1));
    expect(signMessage).toHaveBeenCalledTimes(1);
    expect(Buffer.from(Array.from(signMessage.mock.calls[0][0])).toString("utf8")).toBe(challenge);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("shows a short message when the user rejects the signature request", async () => {
    const kp = Keypair.generate();
    installWallet({
      isPhantom: true,
      publicKey: kp.publicKey,
      connect: vi.fn(async () => ({ publicKey: kp.publicKey })),
      signMessage: vi.fn(async () => {
        throw new Error("User rejected the request.");
      }),
      signTransaction: vi.fn(async (t) => t),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/auth/wallet?wallet=")) return json(200, { message: "challenge" });
        return json(404, {});
      }),
    );
    const onAuthed = vi.fn();
    render(<AuthScreen onAuthed={onAuthed} />);
    fireEvent.click(await screen.findByRole("button", { name: /CONNECT PHANTOM · NON-CUSTODIAL/i }));
    await waitFor(() => expect(screen.getByText("SIGN-IN CANCELLED")).toBeTruthy());
    expect(onAuthed).not.toHaveBeenCalled();
  });

  it("surfaces a rejected signature from the API", async () => {
    const kp = Keypair.generate();
    installWallet({
      isPhantom: true,
      publicKey: kp.publicKey,
      connect: vi.fn(async () => ({ publicKey: kp.publicKey })),
      signMessage: vi.fn(async (m: Uint8Array) => ({
        signature: nacl.sign.detached(Uint8Array.from(Array.from(m)), kp.secretKey),
      })),
      signTransaction: vi.fn(async (t) => t),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/auth/wallet?wallet=")) return json(200, { message: "challenge" });
        return json(401, { error: "bad_signature" });
      }),
    );
    render(<AuthScreen onAuthed={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /CONNECT PHANTOM · NON-CUSTODIAL/i }));
    await waitFor(() => expect(screen.getByText("SIGNATURE DID NOT MATCH")).toBeTruthy());
  });
});
