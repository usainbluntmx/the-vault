/**
 * Ephemeral Rollup (public) integration test on devnet.
 * Plays one real run on The Till: base start+delegate → ER orders → extract →
 * commit/undelegate → base settle, and checks the delegation invariant and the
 * payout formula. Spends 0.01 SOL of `E2E_WALLET` per run.
 *
 *   npm run test:devnet
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BN } from "@anchor-lang/core";
import { Connection, Keypair, SystemProgram } from "@solana/web3.js";
import {
  BASE_RPC,
  DELEGATION_PROGRAM_ID,
  FEEDS,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  PROGRAM_ID,
  RUN_DEVNET,
  delegation,
  fqdnUrl,
  housePda,
  loadPayer,
  programAt,
  progressPda,
  runPda,
  send,
  sleep,
  startAndDelegate,
  vaultPda,
  waitDelegated,
} from "./helpers.mts";
import { payoutLamports } from "../../lib/settle-math.ts";

const opts = { skip: !RUN_DEVNET, timeout: 150_000 };

test("public ER: start+delegate → open/close/extract on the rollup → commit → settle pays the formula", opts, async () => {
  const payer = loadPayer();
  const base = new Connection(BASE_RPC, "confirmed");
  const program = programAt(base, payer);
  const session = Keypair.generate();
  const nonce = BigInt(Date.now());
  const nonceB = new BN(nonce.toString());
  const run = runPda(payer.publicKey, nonceB);
  const feed = FEEDS.SOL;

  const houseBefore = await base.getBalance(housePda());

  // 1. base: start_run + delegate_run in one tx
  const sigStart = await startAndDelegate(base, program, payer, {
    vaultId: 0,
    run,
    session: session.publicKey,
    nonce: nonceB,
  });
  assert.ok(sigStart.length > 40);

  // 2. delegation invariant: base layer owns the run through the Delegation Program
  const st = await waitDelegated(run, true);
  assert.equal(st.isDelegated, true);
  const erUrl = fqdnUrl(st);
  assert.match(erUrl, /^https:\/\/devnet-(as|eu|us)\.magicblock\.app$/, "public ER fqdn from the router");
  assert.doesNotMatch(erUrl, /tee/, "a public vault must not land on the TEE rollup");
  const baseAcc = await base.getAccountInfo(run);
  assert.equal(baseAcc?.owner.toBase58(), DELEGATION_PROGRAM_ID.toBase58(), "delegated account is owned by the Delegation Program on base");

  // 3. ER: orders and extract
  const er = new Connection(erUrl, "confirmed");
  const erProgram = programAt(er, session);
  const sigOpen = await send(
    er,
    erProgram.methods.openPosition(nonceB, 1, 25).accounts({ session: session.publicKey, run, feed }),
    [session],
    true,
  );
  assert.ok(sigOpen.length > 40);
  await sleep(6_000);
  const sigClose = await send(
    er,
    erProgram.methods.closePosition(nonceB).accounts({ session: session.publicKey, run, feed }),
    [session],
    true,
  );
  const sigExtract = await send(
    er,
    erProgram.methods.extract(nonceB).accounts({ payer: session.publicKey, player: payer.publicKey, run, feed }),
    [session, payer],
    true,
  );
  assert.ok(sigClose.length > 40 && sigExtract.length > 40);

  // 4. ER: commit + undelegate, then wait until base owns the run again
  await send(
    er,
    erProgram.methods.commitRun(nonceB).accounts({
      payer: session.publicKey,
      run,
      magicProgram: MAGIC_PROGRAM_ID,
      magicContext: MAGIC_CONTEXT_ID,
    }),
    [session],
    true,
  );
  await waitDelegated(run, false, 60_000);
  let back = false;
  for (let i = 0; i < 30 && !back; i++) {
    const info = await base.getAccountInfo(run);
    if (info && info.owner.equals(PROGRAM_ID)) back = true;
    else await sleep(1000);
  }
  assert.equal(back, true, "run returns to the program on base after undelegation");

  const finalRun: any = await (program.account as any).run.fetch(run);
  const status = Object.keys(finalRun.status)[0];
  assert.equal(status, "extracted");

  // 5. base: settle (permissionless) pays the formula
  const houseBeforeSettle = await base.getBalance(housePda());
  await send(
    base,
    program.methods.settle(nonceB).accounts({
      cranker: payer.publicKey,
      player: payer.publicKey,
      run,
      house: housePda(),
      progress: progressPda(payer.publicKey),
      systemProgram: SystemProgram.programId,
    }),
    [payer],
  );
  const houseAfter = await base.getBalance(housePda());
  const expected = payoutLamports(
    BigInt(10_000_000),
    BigInt(finalRun.equityAtEnd.toString()),
    BigInt(1000) * 1_000_000_000n,
    11_000,
  );
  assert.equal(BigInt(houseBeforeSettle - houseAfter), expected, "house paid exactly the formula");
  assert.equal(await base.getAccountInfo(run), null, "run closed by settle");
  assert.ok(houseAfter <= houseBefore + 10_000_000, "house never loses more than the entry on a capped run");

  // 6. public run: nothing permissioned is created on base or the rollup
  const vaultAcc: any = await (program.account as any).vaultConfig.fetch(vaultPda(0));
  assert.equal(Number(vaultAcc.modifiers) & 8, 0, "The Till is not M_PRIVATE");

  // Sanity on the router after undelegation.
  const after = await delegation(run);
  assert.equal(after.isDelegated, false);
});
