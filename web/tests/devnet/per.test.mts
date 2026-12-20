/**
 * Private Ephemeral Rollup (PER / TEE) integration test on devnet.
 * Plays one real run on The Fog (vault 2, M_PRIVATE):
 *   base start+delegate(TEE) → init_permission → member read → stranger blocked
 *   → open/close/extract → commit → base settle (payout == formula).
 * Spends 0.03 SOL of `E2E_WALLET` and ~8 s of wall clock.
 *
 *   npm run test:devnet
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BN } from "@anchor-lang/core";
import { Connection, Keypair, SystemProgram } from "@solana/web3.js";
import {
  BASE_RPC,
  EPHEMERAL_VAULT_ID,
  FEEDS,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  PROGRAM_ID,
  RUN_DEVNET,
  TEE_URL,
  fqdnUrl,
  housePda,
  loadPayer,
  permissionPda,
  programAt,
  progressPda,
  runPda,
  send,
  sleep,
  startAndDelegate,
  tokenUrl,
  vaultPda,
  waitDelegated,
} from "./helpers.mts";
import { payoutLamports } from "../../lib/settle-math.ts";

const opts = { skip: !RUN_DEVNET, timeout: 180_000 };

test("private ER: Fog run is readable only by members and settles with the formula", opts, async () => {
  const payer = loadPayer();
  const base = new Connection(BASE_RPC, "confirmed");
  const program = programAt(base, payer);
  const session = Keypair.generate();
  const stranger = Keypair.generate();
  const nonceB = new BN(Date.now().toString());
  const run = runPda(payer.publicKey, nonceB);
  const permission = permissionPda(run);
  const feed = FEEDS.BTC;
  const entryFee = 30_000_000n; // The Fog
  const capBps = 20_000;

  // The vault really is private on chain.
  const vaultAcc: any = await (program.account as any).vaultConfig.fetch(vaultPda(2));
  assert.equal(Number(vaultAcc.modifiers) & 8, 8, "The Fog carries M_PRIVATE");

  // 1. base: start_run + delegate_run with the TEE validator pinned
  await startAndDelegate(base, program, payer, { vaultId: 2, run, session: session.publicKey, nonce: nonceB, privateRun: true });

  // 2. delegation resolves to the TEE endpoint (router reports "unknown ER node: MTEW…")
  const st = await waitDelegated(run, true);
  assert.equal(st.isDelegated, true);
  const erUrl = fqdnUrl(st);
  assert.equal(erUrl, TEE_URL, "private run is delegated to the TEE rollup");

  // 3. before init_permission the permission PDA does not exist anywhere (it is ER-only)
  assert.equal(await base.getAccountInfo(permission), null, "no permission account on base");

  // 4. ER (TEE): create the private EphemeralPermission — session signs
  const sessionEr = new Connection(await tokenUrl(erUrl, session), "confirmed");
  const erProgram = programAt(sessionEr, session);
  await send(
    sessionEr,
    erProgram.methods.initPermission(nonceB).accounts({
      session: session.publicKey,
      run,
      permission,
      ephemeralVault: EPHEMERAL_VAULT_ID,
      magicProgram: MAGIC_PROGRAM_ID,
      permissionProgram: PERMISSION_PROGRAM_ID,
    }),
    [session],
    true,
  );

  // 5. the permission exists on the rollup (owned by the permission program) and is private
  const permAcc = await sessionEr.getAccountInfo(permission);
  assert.ok(permAcc, "permission account exists on the TEE rollup");
  assert.equal(permAcc!.owner.toBase58(), PERMISSION_PROGRAM_ID.toBase58());
  assert.equal(permAcc!.data[34], 1, "is_private = true (byte 34 of EphemeralPermission)");

  // 6. membership: the session reads the run; a stranger and a tokenless call do not
  const memberRun: any = await (erProgram.account as any).run.fetch(run);
  assert.equal(memberRun.session.toBase58(), session.publicKey.toBase58());
  assert.equal(Number(memberRun.modifiers) & 8, 8);

  const strangerEr = new Connection(await tokenUrl(erUrl, stranger), "confirmed");
  const strangerRead = await strangerEr.getAccountInfo(run).catch(() => null);
  assert.ok(!strangerRead || strangerRead.data.length === 0 || strangerRead.lamports === 0, "stranger cannot read a private run");
  const tokenless = await new Connection(erUrl, "confirmed").getAccountInfo(run).catch(() => null);
  assert.ok(!tokenless || tokenless.data.length === 0 || tokenless.lamports === 0, "no token → no private state");

  // 7. ER (TEE): play the run
  await send(
    sessionEr,
    erProgram.methods.openPosition(nonceB, 1, 150).accounts({ session: session.publicKey, run, feed }),
    [session],
    true,
  );
  await sleep(6_000);
  await send(
    sessionEr,
    erProgram.methods.closePosition(nonceB).accounts({ session: session.publicKey, run, feed }),
    [session],
    true,
  );
  await send(
    sessionEr,
    erProgram.methods.extract(nonceB).accounts({ payer: session.publicKey, player: payer.publicKey, run, feed }),
    [session, payer],
    true,
  );

  // 8. ER (TEE): commit + undelegate, then base owns the run again
  await send(
    sessionEr,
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
  assert.equal(back, true, "private run returns to base after commit");

  const finalRun: any = await (program.account as any).run.fetch(run);
  assert.equal(Object.keys(finalRun.status)[0], "extracted");

  // 9. base: permissionless settle pays the formula (state is public once committed)
  const houseBefore = await base.getBalance(housePda());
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
  const equity = BigInt(finalRun.equityAtEnd.toString());
  const expected = payoutLamports(entryFee, equity, 1000n * 1_000_000_000n, capBps);
  assert.equal(BigInt(houseBefore - houseAfter), expected, "private run pays exactly the formula");
  assert.equal(await base.getAccountInfo(run), null, "run closed by settle");
});
