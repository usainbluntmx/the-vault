/**
 * Private ER (TEE) wiring: endpoint detection, auth token flow (against a local
 * stub that speaks the TEE challenge protocol), token caching/refresh, the
 * EphemeralPermission PDA and the constants that must match the program.
 *
 *   node --test lib/__tests__/tee.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { Keypair, PublicKey } from "@solana/web3.js";

/** Local stand-in for https://devnet-tee.magicblock.app (same protocol as getAuthToken). */
type Stub = {
  url: string;
  stats: { challenges: number; logins: number; badSignatures: number; log: string[] };
  /** Next login responds with a token that is already (nearly) expired. */
  expireNextToken: boolean;
  verifySignature: (pubkey: string, challenge: string, signatureB64: string) => boolean;
  close: () => Promise<void>;
};

async function startStub(): Promise<Stub> {
  const stats = { challenges: 0, logins: 0, badSignatures: 0, log: [] as string[] };
  const stub = {
    stats,
    expireNextToken: false,
    verifySignature: (pubkey: string, challenge: string, signatureB64: string) => {
      // getAuthToken encodes the signature with bs58; accept both encodings here.
      let sig: Uint8Array | null = null;
      try {
        sig = bs58.decode(signatureB64);
      } catch {
        sig = null;
      }
      if (!sig) {
        try {
          sig = new Uint8Array(Buffer.from(signatureB64, "base64"));
        } catch {
          sig = null;
        }
      }
      if (!sig || sig.length !== 64) return false;
      return nacl.sign.detached.verify(
        Buffer.from(challenge, "utf8"),
        sig,
        new PublicKey(pubkey).toBuffer(),
      );
    },
  } as Stub;

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && u.pathname === "/auth/challenge") {
      stats.challenges += 1;
      const pubkey = u.searchParams.get("pubkey") ?? "";
      stats.log.push(`challenge:${pubkey}`);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ challenge: `sign me:${pubkey}:${stats.challenges}` }));
      return;
    }
    if (req.method === "POST" && u.pathname === "/auth/login") {
      stats.logins += 1;
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw) as { pubkey: string; challenge: string; signature: string };
      stats.log.push(`login:${body.pubkey}`);
      if (!stub.verifySignature(body.pubkey, body.challenge, body.signature)) {
        stats.badSignatures += 1;
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "bad signature" }));
        return;
      }
      const expiresAt = stub.expireNextToken ? Date.now() + 30_000 : Date.now() + 3_600_000;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ token: `tok-${stats.logins}`, expiresAt }));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  stub.url = `http://127.0.0.1:${addr.port}`;
  stub.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return stub;
}

const stub = await startStub();
// Point the TEE endpoint at the stub BEFORE importing the module (read at import).
process.env.NEXT_PUBLIC_TEE_RPC = stub.url;
const tee = await import("../tee.ts");

test.after(async () => {
  await stub.close();
});

test("constants match the deployed program / MagicBlock addresses", () => {
  assert.equal(tee.TEE_VALIDATOR.toBase58(), "MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
  assert.equal(tee.PERMISSION_PROGRAM_ID.toBase58(), "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
  assert.equal(tee.EPHEMERAL_VAULT_ID.toBase58(), "MagicVau1t999999999999999999999999999999999");
});

test("isTeeEndpoint: only the private rollup endpoints are TEE", () => {
  assert.equal(tee.isTeeEndpoint("https://devnet-tee.magicblock.app", "https://devnet-tee.magicblock.app"), true);
  assert.equal(tee.isTeeEndpoint("https://devnet-tee.magicblock.app/", "https://devnet-tee.magicblock.app"), true);
  assert.equal(tee.isTeeEndpoint("https://mainnet-tee.magicblock.app", "https://devnet-tee.magicblock.app"), true);
  assert.equal(tee.isTeeEndpoint("https://devnet-tee-as.magicblock.app", "https://devnet-tee.magicblock.app"), true);
  assert.equal(tee.isTeeEndpoint("http://localhost:6699", "https://devnet-tee.magicblock.app"), true);
  assert.equal(tee.isTeeEndpoint("https://devnet-as.magicblock.app", "https://devnet-tee.magicblock.app"), false);
  assert.equal(tee.isTeeEndpoint("https://devnet-eu.magicblock.app/", "https://devnet-tee.magicblock.app"), false);
  assert.equal(tee.isTeeEndpoint("https://rpc.magicblock.app/devnet", "https://devnet-tee.magicblock.app"), false);
  assert.equal(tee.isTeeEndpoint("https://tees.example.com", "https://devnet-tee.magicblock.app"), false);
});

test("withToken appends an encoded token (credentials never in the path)", () => {
  assert.equal(tee.withToken("https://devnet-tee.magicblock.app/", "a+b/c="), "https://devnet-tee.magicblock.app?token=a%2Bb%2Fc%3D");
  assert.equal(tee.withToken("https://devnet-tee.magicblock.app", "x"), "https://devnet-tee.magicblock.app?token=x");
});

test("permissionPda = PDA(['permission:', run], permission program), deterministic per run", () => {
  const run = Keypair.generate().publicKey;
  const expected = PublicKey.findProgramAddressSync(
    [Buffer.from("permission:"), run.toBuffer()],
    tee.PERMISSION_PROGRAM_ID,
  )[0];
  assert.equal(tee.permissionPda(run).toBase58(), expected.toBase58());
  assert.equal(tee.permissionPda(run).toBase58(), tee.permissionPda(run).toBase58());
  assert.notEqual(tee.permissionPda(run).toBase58(), tee.permissionPda(Keypair.generate().publicKey).toBase58());
});

test("secretKeySigner signs a challenge the TEE verifies with the wallet pubkey", async () => {
  const kp = Keypair.generate();
  const msg = Buffer.from("challenge text", "utf8");
  const sig = await tee.secretKeySigner(kp.secretKey)(new Uint8Array(msg));
  assert.equal(nacl.sign.detached.verify(msg, sig, kp.publicKey.toBuffer()), true);
  assert.equal(nacl.sign.detached.verify(Buffer.from("other text"), sig, kp.publicKey.toBuffer()), false);
});

test("erEndpoint: a private run signs the challenge and gets a tokenized URL; tokens are cached", async () => {
  const kp = Keypair.generate();
  const sign = tee.secretKeySigner(kp.secretKey);
  const before = { ...stub.stats };
  const url = await tee.erEndpoint(stub.url, kp.publicKey, sign);
  assert.equal(url, `${stub.url}?token=tok-${before.logins + 1}`);
  assert.equal(stub.stats.challenges, before.challenges + 1);
  assert.equal(stub.stats.logins, before.logins + 1);
  assert.equal(stub.stats.badSignatures, 0, "the stub verified the session-key signature over the challenge");

  // Same endpoint + wallet → cached: no new challenge or login.
  const again = await tee.erEndpoint(stub.url, kp.publicKey, sign);
  assert.equal(again, url);
  assert.equal(stub.stats.challenges, before.challenges + 1);
  assert.equal(stub.stats.logins, before.logins + 1);

  // Another wallet has its own token (membership is per pubkey).
  const other = Keypair.generate();
  const otherUrl = await tee.erEndpoint(stub.url, other.publicKey, tee.secretKeySigner(other.secretKey));
  assert.notEqual(otherUrl, url);
  assert.equal(stub.stats.challenges, before.challenges + 2);
});

test("erEndpoint: an almost-expired token is refreshed on the next call", async () => {
  const kp = Keypair.generate();
  const sign = tee.secretKeySigner(kp.secretKey);
  stub.expireNextToken = true;
  const first = await tee.erEndpoint(stub.url, kp.publicKey, sign);
  const loginsAfterFirst = stub.stats.logins;
  stub.expireNextToken = false;
  const second = await tee.erEndpoint(stub.url, kp.publicKey, sign);
  assert.notEqual(first, second, "a token expiring inside the safety margin must not be reused");
  assert.equal(stub.stats.logins, loginsAfterFirst + 1);
});

test("erEndpoint: public rollups are returned untouched, with no token and no network call", async () => {
  const kp = Keypair.generate();
  const before = stub.stats.challenges;
  const noNetwork = async () => {
    throw new Error("signer must not be called for a public rollup");
  };
  assert.equal(await tee.erEndpoint("https://devnet-as.magicblock.app/", kp.publicKey, noNetwork), "https://devnet-as.magicblock.app");
  assert.equal(await tee.erEndpoint("https://devnet-eu.magicblock.app", kp.publicKey, noNetwork), "https://devnet-eu.magicblock.app");
  assert.equal(stub.stats.challenges, before);
});

test("authToken: a rejected signature surfaces as an error and is not cached", async () => {
  const kp = Keypair.generate();
  const wrong = Keypair.generate();
  await assert.rejects(
    // right wallet asked for the challenge, signed by a different key
    tee.authToken(stub.url, kp.publicKey, tee.secretKeySigner(wrong.secretKey)),
    /Failed to authenticate|bad signature/i,
  );
  // A later correct call still works (nothing cached from the failure).
  const ok = await tee.authToken(stub.url, kp.publicKey, tee.secretKeySigner(kp.secretKey));
  assert.match(ok.token, /^tok-/);
});
