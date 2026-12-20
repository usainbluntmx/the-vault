/**
 * Magic Router `getDelegationStatus` interpretation — the piece that decides
 * whether a run lives on a public ER or on the private TEE rollup.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { normaliseFqdn, parseDelegationResponse } from "../erRouting.ts";
import { TEE_ENDPOINT, TEE_VALIDATOR } from "../tee.ts";

const TEE_ADDR = TEE_VALIDATOR.toBase58();

test("normaliseFqdn adds the scheme and strips trailing slashes", () => {
  assert.equal(normaliseFqdn("devnet-as.magicblock.app"), "https://devnet-as.magicblock.app");
  assert.equal(normaliseFqdn("https://devnet-as.magicblock.app/"), "https://devnet-as.magicblock.app");
  assert.equal(normaliseFqdn("https://devnet-as.magicblock.app///"), "https://devnet-as.magicblock.app");
  assert.equal(normaliseFqdn("http://localhost:7799"), "http://localhost:7799");
  assert.equal(normaliseFqdn(normaliseFqdn("eu.magicblock.app")), "https://eu.magicblock.app");
});

test("a public ER delegation passes through with its fqdn", () => {
  const body = {
    result: { isDelegated: true, fqdn: "devnet-as.magicblock.app", delegationRecord: { authority: "a", owner: "o", delegationSlot: 1 } },
  };
  assert.deepEqual(parseDelegationResponse(body), body.result);
});

test("not delegated (undelegated / unknown account)", () => {
  assert.deepEqual(parseDelegationResponse({ result: { isDelegated: false } }), { isDelegated: false });
  assert.deepEqual(parseDelegationResponse({}), { isDelegated: false });
});

test("router 'unknown ER node: <TEE validator>' means delegated to the TEE rollup", () => {
  const st = parseDelegationResponse({
    error: { message: `account has been delegated to unknown ER node: ${TEE_ADDR}` },
  });
  assert.equal(st.isDelegated, true);
  assert.equal(st.fqdn, TEE_ENDPOINT);
  assert.equal(st.fqdn, "https://devnet-tee.magicblock.app");
});

test("unknown ER node for any other validator is a real error", () => {
  assert.throws(
    () => parseDelegationResponse({ error: { message: "account has been delegated to unknown ER node: 11111111111111111111111111111111" } }),
    /unknown ER node/,
  );
});

test("other router errors are thrown with their message", () => {
  assert.throws(() => parseDelegationResponse({ error: { message: "Invalid param: WrongSize" } }), /WrongSize/);
  assert.throws(() => parseDelegationResponse({ error: { message: "" } }), /router_error/);
  assert.throws(() => parseDelegationResponse({ error: {} }), /router_error/);
});
