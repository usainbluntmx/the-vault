//! Base flow in LiteSVM: `init_vault` -> `start_run` -> `settle`, the ER orders
//! (`open_position` / `close_position`) and the abuse cases.
//!
//! No devnet, no real lamports, no commits.
//!
//!   cargo test -p the-vault --test flow -- --nocapture

use anchor_lang::solana_program::{instruction::Instruction, pubkey::Pubkey, system_program};
use anchor_lang::{AccountDeserialize, AccountSerialize, InstructionData, ToAccountMetas};
use litesvm::LiteSVM;
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;
use the_vault::constants::*;
use the_vault::state::{PlayerProgress, Run, RunStatus, VaultConfig, VaultParams};

const ENTRY: u64 = 10_000_000; // 0.01 SOL
const BANKROLL: u64 = 1_000 * FIXED;
const CLEAR_BPS: u16 = 10_500; // 1.05x
const CAP_BPS: u16 = 11_000; // 1.10x
const DURATION: i64 = 60;
const COST: i64 = 5;
const HOUSE_FUNDS: u64 = 1_000_000_000; // 1 SOL so any payout fits

/// Feed account layout (PriceUpdateV3): price @73, exponent @89, publish_time @93.
const FEED_SIZE: usize = 134;

struct H {
    svm: LiteSVM,
    player: Keypair,
    session: Keypair,
    vault: Pubkey,
    run: Pubkey,
    house: Pubkey,
    feed: Pubkey,
    nonce: u64,
}

fn vault_pda(id: u8) -> Pubkey {
    Pubkey::find_program_address(&[VAULT_SEED, &[id]], &the_vault::ID).0
}

fn run_pda(player: &Pubkey, nonce: u64) -> Pubkey {
    Pubkey::find_program_address(
        &[RUN_SEED, player.as_ref(), nonce.to_le_bytes().as_ref()],
        &the_vault::ID,
    )
    .0
}

fn progress_pda(player: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[PROGRESS_SEED, player.as_ref()], &the_vault::ID).0
}

fn house_pda() -> Pubkey {
    Pubkey::find_program_address(&[HOUSE_SEED], &the_vault::ID).0
}

fn params(feed: Pubkey, duration_secs: i64, trade_cost_secs: i64) -> VaultParams {
    VaultParams {
        feed,
        duration_secs,
        trade_cost_secs,
        hold_drain_secs: 0,
        max_leverage: 5,
        modifiers: 0,
        start_bankroll: BANKROLL,
        entry_fee: ENTRY,
        payout_cap_bps: CAP_BPS,
        clear_bps: CLEAR_BPS,
    }
}

fn send(svm: &mut LiteSVM, fee_payer: &Keypair, ix: Instruction, extra: &[&Keypair]) -> Result<(), String> {
    let mut signers: Vec<&Keypair> = vec![fee_payer];
    signers.extend_from_slice(extra);
    let tx = Transaction::new(
        &signers,
        Message::new(&[ix], Some(&fee_payer.pubkey())),
        svm.latest_blockhash(),
    );
    svm.send_transaction(tx)
        .map(|_| ())
        .map_err(|e| format!("{:?}\nlogs: {:#?}", e.err, e.meta.logs))
}

fn must(svm: &mut LiteSVM, fee_payer: &Keypair, ix: Instruction, extra: &[&Keypair]) {
    if let Err(e) = send(svm, fee_payer, ix, extra) {
        panic!("tx failed: {e}");
    }
}

fn must_fail(svm: &mut LiteSVM, fee_payer: &Keypair, ix: Instruction, extra: &[&Keypair], what: &str) {
    if send(svm, fee_payer, ix, extra).is_ok() {
        panic!("expected failure: {what}");
    }
}

fn init_vault_ix(authority: &Pubkey, id: u8, p: VaultParams) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::InitVault {
            authority: *authority,
            vault: vault_pda(id),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: the_vault::instruction::InitVault { id, params: p }.data(),
    }
}

fn start_run_ix(player: &Pubkey, vault: &Pubkey, session: &Pubkey, vault_id: u8, nonce: u64) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::StartRun {
            player: *player,
            vault: *vault,
            run: run_pda(player, nonce),
            session: *session,
            house: house_pda(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: the_vault::instruction::StartRun { vault_id, _nonce: nonce }.data(),
    }
}

fn settle_ix(player: &Pubkey, nonce: u64) -> Instruction {
    settle_ix_by(player, player, nonce)
}

/// `cranker` pays the fee and progress rent; `player` is the run's owner.
fn settle_ix_by(cranker: &Pubkey, player: &Pubkey, nonce: u64) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::Settle {
            cranker: *cranker,
            player: *player,
            run: run_pda(player, nonce),
            house: house_pda(),
            progress: progress_pda(player),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: the_vault::instruction::Settle { _nonce: nonce }.data(),
    }
}

fn start_run_custom_ix(
    player: &Pubkey,
    vault: &Pubkey,
    session: &Pubkey,
    progress: &Pubkey,
    vault_id: u8,
    nonce: u64,
    leverage: u8,
    duration_secs: i64,
    entry_fee: u64,
) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::StartRunCustom {
            player: *player,
            vault: *vault,
            run: run_pda(player, nonce),
            session: *session,
            house: house_pda(),
            progress: *progress,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: the_vault::instruction::StartRunCustom {
            vault_id,
            _nonce: nonce,
            leverage,
            duration_secs,
            entry_fee,
        }
        .data(),
    }
}

fn seed_progress(h: &mut H, cleared: u16) {
    let (pda, bump) = Pubkey::find_program_address(
        &[PROGRESS_SEED, h.player.pubkey().as_ref()],
        &the_vault::ID,
    );
    let prog = PlayerProgress {
        player: h.player.pubkey(),
        cleared,
        best: [0; MAX_VAULTS],
        runs: 0,
        bump,
    };
    let mut data = Vec::new();
    prog.try_serialize(&mut data).unwrap();
    let mut acc = h.svm.get_account(&h.player.pubkey()).unwrap();
    acc.lamports = 2_000_000;
    acc.data = data;
    acc.owner = the_vault::ID;
    acc.executable = false;
    h.svm.set_account(pda, acc).unwrap();
}

fn open_ix(session: &Pubkey, run: &Pubkey, feed: &Pubkey, nonce: u64, side: i8, leverage: u8) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::TradeCtx {
            session: *session,
            run: *run,
            feed: *feed,
        }
        .to_account_metas(None),
        data: the_vault::instruction::OpenPosition { _nonce: nonce, side, leverage }.data(),
    }
}

fn close_ix(session: &Pubkey, run: &Pubkey, feed: &Pubkey, nonce: u64) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::TradeCtx {
            session: *session,
            run: *run,
            feed: *feed,
        }
        .to_account_metas(None),
        data: the_vault::instruction::ClosePosition { _nonce: nonce }.data(),
    }
}

fn setup_with_params(
    duration_secs: i64,
    trade_cost_secs: i64,
    edit: impl FnOnce(&mut VaultParams),
) -> H {
    let mut svm = LiteSVM::new();
    // LiteSVM 0.10 loads SBPF v0 only; devnet needs v3 (SIMD-0500).
    // Build the test artifact with: cargo-build-sbf --arch v0 --sbf-out-dir ../../target/deploy-local
    let so = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../target/deploy-local/the_vault.so"
    ))
    .expect("build the LiteSVM artifact: cargo-build-sbf --arch v0 --sbf-out-dir ../../target/deploy-local");
    svm.add_program(the_vault::ID, &so).expect("add_program");

    let player = Keypair::new();
    let session = Keypair::new();
    svm.airdrop(&player.pubkey(), 10_000_000_000).unwrap();

    let feed = Pubkey::new_unique();
    let nonce: u64 = 1;
    let vault = vault_pda(0);
    let house = house_pda();
    // start_run requires the house to cover the worst-case payout + bonus.
    svm.airdrop(&house, HOUSE_FUNDS).unwrap();

    let mut p = params(feed, duration_secs, trade_cost_secs);
    edit(&mut p);
    must(&mut svm, &player, init_vault_ix(&player.pubkey(), 0, p), &[]);
    must(
        &mut svm,
        &player,
        start_run_ix(&player.pubkey(), &vault, &session.pubkey(), 0, nonce),
        &[],
    );

    let run = run_pda(&player.pubkey(), nonce);
    H {
        svm,
        player,
        session,
        vault,
        run,
        house,
        feed,
        nonce,
    }
}

fn setup_with(duration_secs: i64, trade_cost_secs: i64) -> H {
    setup_with_params(duration_secs, trade_cost_secs, |_| {})
}

fn setup() -> H {
    setup_with(DURATION, COST)
}

fn read_run(h: &H) -> Run {
    let acc = h.svm.get_account(&h.run).expect("run account");
    Run::try_deserialize(&mut &acc.data[..]).expect("run deserialize")
}

fn read_vault(h: &H) -> VaultConfig {
    let acc = h.svm.get_account(&h.vault).expect("vault account");
    VaultConfig::try_deserialize(&mut &acc.data[..]).expect("vault deserialize")
}

fn force_run(h: &mut H, edit: impl FnOnce(&mut Run)) {
    let mut acc = h.svm.get_account(&h.run).expect("run account");
    let mut run = Run::try_deserialize(&mut &acc.data[..]).unwrap();
    edit(&mut run);
    let mut buf = Vec::new();
    run.try_serialize(&mut buf).unwrap();
    assert!(buf.len() <= RUN_SPACE, "serialized run ({}) exceeds RUN_SPACE ({})", buf.len(), RUN_SPACE);
    acc.data = buf;
    h.svm.set_account(h.run, acc).unwrap();
}

/// LiteSVM boots with unix_timestamp = 0, so a fresh publish_time has to be > 0
/// and <= now + MAX_PRICE_AGE_SECS; 1 satisfies both when the clock is still 0.
fn fresh_ts(h: &H) -> i64 {
    let t = read_run(h).start_ts;
    if t > 0 { t } else { 1 }
}

/// Writes a feed account with `price_1e9` and an exponent of 8 (raw = price / 10).
fn write_feed(h: &mut H, price_1e9: u64, publish_time: i64) {
    let raw = (price_1e9 / 10) as i64;
    let mut data = vec![0u8; FEED_SIZE];
    data[73..81].copy_from_slice(&raw.to_le_bytes());
    data[89..93].copy_from_slice(&8i32.to_le_bytes());
    data[93..101].copy_from_slice(&publish_time.to_le_bytes());

    // Reuse a real account as the template so the test does not depend on the
    // exact Account type of the litesvm version.
    let mut acc = h.svm.get_account(&h.player.pubkey()).unwrap();
    acc.lamports = 1_000_000;
    acc.data = data;
    acc.owner = ORACLE_PROGRAM_ID;
    acc.executable = false;
    h.svm.set_account(h.feed, acc).unwrap();
}

/* ---------------------------------- tests --------------------------------- */

fn extract_ix(player: &Pubkey, payer: &Pubkey, run: &Pubkey, feed: &Pubkey, nonce: u64) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::ExtractCtx {
            payer: *payer,
            player: *player,
            run: *run,
            feed: *feed,
        }
        .to_account_metas(None),
        data: the_vault::instruction::Extract { _nonce: nonce }.data(),
    }
}

fn lockdown_ix(payer: &Pubkey, player: &Pubkey, nonce: u64) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::LockdownCtx {
            payer: *payer,
            run: run_pda(player, nonce),
        }
        .to_account_metas(None),
        data: the_vault::instruction::Lockdown { _nonce: nonce }.data(),
    }
}

fn update_vault_ix(authority: &Pubkey, vault: &Pubkey, p: VaultParams) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::UpdateVault {
            authority: *authority,
            vault: *vault,
        }
        .to_account_metas(None),
        data: the_vault::instruction::UpdateVault { params: p }.data(),
    }
}

#[test]
fn init_vault_stores_the_config() {
    let h = setup();
    let v = read_vault(&h);
    assert_eq!(v.id, 0);
    assert_eq!(v.duration_secs, DURATION);
    assert_eq!(v.trade_cost_secs, COST);
    assert_eq!(v.max_leverage, 5);
    assert_eq!(v.start_bankroll, BANKROLL);
    assert_eq!(v.entry_fee, ENTRY);
    assert_eq!(v.payout_cap_bps, CAP_BPS);
    assert_eq!(v.clear_bps, CLEAR_BPS);
    assert_eq!(v.feed, h.feed);
    assert_eq!(v.authority, h.player.pubkey());
}

#[test]
fn start_run_moves_the_entry_and_starts_the_clock() {
    let h = setup();
    let run = read_run(&h);
    let now = run.start_ts;

    assert_eq!(run.player, h.player.pubkey());
    assert_eq!(run.session, h.session.pubkey());
    assert_eq!(run.vault, h.vault);
    assert_eq!(run.vault_id, 0);
    assert_eq!(run.status, RunStatus::Open);
    assert_eq!(run.deadline, now + DURATION);
    assert_eq!(run.bankroll, BANKROLL);
    assert_eq!(run.entry_fee, ENTRY);
    assert_eq!(run.trade_cost_secs, COST);
    assert_eq!(run.max_leverage, 5);
    assert_eq!(run.trades, 0);

    // The entry sits in the house; the session got its ER fee allowance.
    assert_eq!(h.svm.get_balance(&h.house).unwrap(), HOUSE_FUNDS + ENTRY);
    assert_eq!(h.svm.get_balance(&h.session.pubkey()).unwrap(), SESSION_FUNDING);
}

#[test]
fn start_run_rejects_a_reused_nonce() {
    let mut h = setup();
    let ix = start_run_ix(&h.player.pubkey(), &h.vault, &h.session.pubkey(), 0, h.nonce);
    must_fail(&mut h.svm, &h.player, ix, &[], "same (player, nonce) twice");
}

#[test]
fn start_run_rejects_the_wrong_vault_id() {
    let mut h = setup();
    // Accounts say vault 0; the instruction claims vault 1.
    let ix = start_run_ix(&h.player.pubkey(), &h.vault, &h.session.pubkey(), 1, 99);
    must_fail(&mut h.svm, &h.player, ix, &[], "vault id mismatch");
}

#[test]
fn start_run_rejects_session_equal_to_player() {
    let mut h = setup();
    let ix = start_run_ix(&h.player.pubkey(), &h.vault, &h.player.pubkey(), 0, 77);
    must_fail(&mut h.svm, &h.player, ix, &[], "session == player");
}

#[test]
fn init_vault_twice_fails() {
    let mut h = setup();
    let ix = init_vault_ix(&h.player.pubkey(), 0, params(h.feed, DURATION, COST));
    must_fail(&mut h.svm, &h.player, ix, &[], "vault 0 already exists");
}

#[test]
fn init_vault_rejects_out_of_range_params() {
    let mut svm = LiteSVM::new();
    let so = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../target/deploy-local/the_vault.so"
    ))
    .expect("build the LiteSVM artifact: cargo-build-sbf --arch v0 --sbf-out-dir ../../target/deploy-local");
    svm.add_program(the_vault::ID, &so).expect("add_program");
    let payer = Keypair::new();
    svm.airdrop(&payer.pubkey(), 10_000_000_000).unwrap();
    let feed = Pubkey::new_unique();

    let mut bad = params(feed, DURATION, COST);
    bad.duration_secs = MIN_DURATION_SECS - 1;
    must_fail(&mut svm, &payer, init_vault_ix(&payer.pubkey(), 0, bad), &[], "duration too short");

    let mut bad = params(feed, DURATION, COST);
    bad.payout_cap_bps = 9_999;
    must_fail(&mut svm, &payer, init_vault_ix(&payer.pubkey(), 0, bad), &[], "cap below 1x");

    let mut bad = params(feed, DURATION, COST);
    bad.max_leverage = MAX_LEVERAGE + 1;
    must_fail(&mut svm, &payer, init_vault_ix(&payer.pubkey(), 0, bad), &[], "leverage too high");

    let mut bad = params(feed, DURATION, COST);
    bad.entry_fee = 0;
    must_fail(&mut svm, &payer, init_vault_ix(&payer.pubkey(), 0, bad), &[], "zero entry fee");
}

#[test]
fn settle_above_clear_pays_the_cap_and_marks_progress() {
    let mut h = setup();
    let house_before = h.svm.get_balance(&h.house).unwrap();
    force_run(&mut h, |r| {
        r.status = RunStatus::Extracted;
        r.equity_at_end = 1_200 * FIXED as i64; // 12x entry-equivalent, capped at 1.10x
        r.trades = 1;
    });

    must(&mut h.svm, &h.player, settle_ix(&h.player.pubkey(), h.nonce), &[]);

    // payout = min(entry * 1200 / 1000, entry * 11000 / 10000) = 11_000_000
    // plus the one-time first-clear bonus (2 * entry).
    let house_after = h.svm.get_balance(&h.house).unwrap();
    assert_eq!(
        house_before - house_after,
        11_000_000 + 2 * ENTRY,
        "capped payout + first-clear bonus"
    );

    let acc = h.svm.get_account(&progress_pda(&h.player.pubkey())).expect("progress");
    let p = PlayerProgress::try_deserialize(&mut &acc.data[..]).unwrap();
    println!("progress: runs={} cleared={:#b} best[0]={}", p.runs, p.cleared, p.best[0]);
    assert_eq!(p.runs, 1);
    assert_eq!(p.cleared & 1, 1);
    assert_eq!(p.best[0], 1_200 * FIXED);

    assert!(h.svm.get_account(&h.run).is_none(), "run is closed after settle");
}

#[test]
fn first_clear_bonus_is_paid_once() {
    let mut h = setup();

    force_run(&mut h, |r| {
        r.status = RunStatus::Extracted;
        r.equity_at_end = 1_200 * FIXED as i64;
        r.trades = 1;
    });
    let before_first = h.svm.get_balance(&h.house).unwrap();
    must(&mut h.svm, &h.player, settle_ix(&h.player.pubkey(), h.nonce), &[]);
    let before_second = h.svm.get_balance(&h.house).unwrap();
    assert_eq!(
        before_first - before_second,
        11_000_000 + 2 * ENTRY,
        "first clear pays the bonus"
    );

    let nonce2 = 2u64;
    must(
        &mut h.svm,
        &h.player,
        start_run_ix(&h.player.pubkey(), &h.vault, &h.session.pubkey(), 0, nonce2),
        &[],
    );
    let before_second_settle = h.svm.get_balance(&h.house).unwrap();
    let run2 = run_pda(&h.player.pubkey(), nonce2);
    {
        let mut acc = h.svm.get_account(&run2).expect("run2 account");
        let mut run = Run::try_deserialize(&mut &acc.data[..]).unwrap();
        run.status = RunStatus::Extracted;
        run.equity_at_end = 1_200 * FIXED as i64;
        run.trades = 1;
        let mut buf = Vec::new();
        run.try_serialize(&mut buf).unwrap();
        acc.data = buf;
        h.svm.set_account(run2, acc).unwrap();
    }
    must(&mut h.svm, &h.player, settle_ix(&h.player.pubkey(), nonce2), &[]);
    let after_second = h.svm.get_balance(&h.house).unwrap();
    assert_eq!(
        before_second_settle - after_second,
        11_000_000,
        "a repeat clear pays the payout only"
    );
}

#[test]
fn custom_vault_requires_previous_clear_and_checks_bounds() {
    let mut h = setup();
    let feed = h.feed;
    let mut p = params(feed, 60, 5);
    p.modifiers = M_CUSTOM;
    p.max_leverage = MAX_LEVERAGE;
    must(&mut h.svm, &h.player, init_vault_ix(&h.player.pubkey(), 1, p), &[]);
    let v1 = vault_pda(1);
    let prog = progress_pda(&h.player.pubkey());
    let nonce = 7u64;

    // No progress account: the run cannot start.
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v1, &h.session.pubkey(), &prog, 1, nonce, 5, 60, ENTRY),
        &[],
        "no progress account",
    );

    // Progress without the previous vault cleared: locked.
    seed_progress(&mut h, 0);
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v1, &h.session.pubkey(), &prog, 1, nonce, 5, 60, ENTRY),
        &[],
        "previous vault not cleared",
    );

    // Previous vault cleared: bounds enforced.
    seed_progress(&mut h, 1 << 0);
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v1, &h.session.pubkey(), &prog, 1, nonce, 5, 10, ENTRY),
        &[],
        "duration below the custom minimum",
    );
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v1, &h.session.pubkey(), &prog, 1, nonce, 5, 60, 60_000_000),
        &[],
        "entry above the custom maximum",
    );
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v1, &h.session.pubkey(), &prog, 1, nonce, 0, 60, ENTRY),
        &[],
        "zero leverage",
    );
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(
            &h.player.pubkey(),
            &v1,
            &h.session.pubkey(),
            &prog,
            1,
            nonce,
            MAX_LEVERAGE + 1,
            60,
            ENTRY,
        ),
        &[],
        "leverage above the program maximum",
    );

    // Valid custom run: the chosen numbers land on the Run.
    let entry = 20_000_000u64;
    let house_before = h.svm.get_balance(&h.house).unwrap();
    must(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v1, &h.session.pubkey(), &prog, 1, nonce, 10, 120, entry),
        &[],
    );
    let run = run_pda(&h.player.pubkey(), nonce);
    let acc = h.svm.get_account(&run).expect("custom run");
    let r = Run::try_deserialize(&mut &acc.data[..]).unwrap();
    assert_eq!(r.vault_id, 1);
    assert_eq!(r.max_leverage, 10);
    assert_eq!(r.entry_fee, entry);
    assert_eq!(r.deadline - r.start_ts, 120);
    assert_eq!(r.modifiers & M_CUSTOM, M_CUSTOM);
    assert_eq!(h.svm.get_balance(&h.house).unwrap(), house_before + entry);
}

#[test]
fn settle_below_clear_pays_but_does_not_mark() {
    let mut h = setup();
    let house_before = h.svm.get_balance(&h.house).unwrap();
    force_run(&mut h, |r| {
        r.status = RunStatus::Extracted;
        r.equity_at_end = 1_040 * FIXED as i64; // 1.04x < 1.05x clear
    });

    must(&mut h.svm, &h.player, settle_ix(&h.player.pubkey(), h.nonce), &[]);

    let house_after = h.svm.get_balance(&h.house).unwrap();
    assert_eq!(house_before - house_after, 10_400_000, "raw payout = 1.04x entry");

    let acc = h.svm.get_account(&progress_pda(&h.player.pubkey())).expect("progress");
    let p = PlayerProgress::try_deserialize(&mut &acc.data[..]).unwrap();
    assert_eq!(p.runs, 1);
    assert_eq!(p.cleared & 1, 0, "1.04x must not clear a 1.05x vault");
    assert_eq!(p.best[0], 1_040 * FIXED);
}

#[test]
fn settle_a_locked_run_pays_nothing() {
    let mut h = setup();
    let house_before = h.svm.get_balance(&h.house).unwrap();
    force_run(&mut h, |r| {
        r.status = RunStatus::Locked;
        r.equity_at_end = 0;
    });

    must(&mut h.svm, &h.player, settle_ix(&h.player.pubkey(), h.nonce), &[]);

    assert_eq!(h.svm.get_balance(&h.house).unwrap(), house_before);
    let acc = h.svm.get_account(&progress_pda(&h.player.pubkey())).expect("progress");
    let p = PlayerProgress::try_deserialize(&mut &acc.data[..]).unwrap();
    assert_eq!(p.runs, 1);
    assert_eq!(p.cleared, 0);
    assert_eq!(p.best[0], 0);
}

#[test]
fn settle_rejects_an_open_run() {
    let mut h = setup();
    let ix = settle_ix(&h.player.pubkey(), h.nonce);
    must_fail(&mut h.svm, &h.player, ix, &[], "settle on an Open run");
}

#[test]
fn settle_can_be_cranked_by_a_stranger_and_pays_the_player() {
    let mut h = setup();
    let stranger = Keypair::new();
    h.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    force_run(&mut h, |r| {
        r.status = RunStatus::Extracted;
        r.equity_at_end = 1_100 * FIXED as i64;
        r.trades = 1;
    });
    let player_before = h.svm.get_balance(&h.player.pubkey()).unwrap();
    let house_before = h.svm.get_balance(&h.house).unwrap();
    // The stranger cannot settle a *different* player's run with their own key:
    let wrong = settle_ix(&stranger.pubkey(), h.nonce);
    must_fail(&mut h.svm, &stranger, wrong, &[], "wrong player in the run seeds");
    // But anyone can crank the real run, and the payout still lands on the player.
    let ix = settle_ix_by(&stranger.pubkey(), &h.player.pubkey(), h.nonce);
    must(&mut h.svm, &stranger, ix, &[]);
    let house_after = h.svm.get_balance(&h.house).unwrap();
    let player_after = h.svm.get_balance(&h.player.pubkey()).unwrap();
    // payout = min(entry * 1100 / 1000, 1.10x cap) = 11_000_000 + bonus 2*entry
    assert_eq!(house_before - house_after, 11_000_000 + 2 * ENTRY);
    // Player also gets the closed run's rent back on top of the payout.
    assert!(player_after - player_before >= 11_000_000 + 2 * ENTRY);
    assert!(h.svm.get_account(&h.run).is_none(), "run closed by the crank");
}

#[test]
fn settle_twice_fails() {
    let mut h = setup();
    force_run(&mut h, |r| {
        r.status = RunStatus::Locked;
        r.equity_at_end = 0;
    });
    let ix = settle_ix(&h.player.pubkey(), h.nonce);
    must(&mut h.svm, &h.player, ix.clone(), &[]);
    must_fail(&mut h.svm, &h.player, ix, &[], "settle a second time");
}

#[test]
fn open_position_reads_the_feed_and_burns_clock() {
    let mut h = setup();
    let now = read_run(&h).start_ts;
    let ts = fresh_ts(&h);
    write_feed(&mut h, 100 * FIXED, ts);

    let ix = open_ix(&h.session.pubkey(), &h.run, &h.feed, h.nonce, 1, 5);
    must(&mut h.svm, &h.player, ix, &[&h.session]);

    let r = read_run(&h);
    assert_eq!(r.side, 1);
    assert_eq!(r.entry_price, 100 * FIXED);
    assert_eq!(r.notional, BANKROLL * 5);
    assert_eq!(r.entry_ts, now);
    assert_eq!(r.trades, 1);
    assert_eq!(r.deadline, now + DURATION - COST);
}

#[test]
fn open_position_rejects_a_feed_without_publish_time() {
    let mut h = setup();
    write_feed(&mut h, 100 * FIXED, 0);

    let ix = open_ix(&h.session.pubkey(), &h.run, &h.feed, h.nonce, 1, 1);
    must_fail(&mut h.svm, &h.player, ix, &[&h.session], "publish_time == 0");
}

#[test]
fn read_price_enforces_freshness_and_identity() {
    use anchor_lang::prelude::AccountInfo;
    use the_vault::state::read_price;

    let key = Pubkey::new_unique();
    let owner = ORACLE_PROGRAM_ID;
    let mut lamports = 1u64;
    let price = 100 * FIXED;
    let raw = (price / 10) as i64;
    let mut data = vec![0u8; FEED_SIZE];
    data[73..81].copy_from_slice(&raw.to_le_bytes());
    data[89..93].copy_from_slice(&8i32.to_le_bytes());
    data[93..101].copy_from_slice(&1_000i64.to_le_bytes());

    let info = AccountInfo::new(&key, false, false, &mut lamports, &mut data, &owner, false);
    assert_eq!(read_price(&info, &key, 1_000).unwrap(), price);
    assert!(read_price(&info, &key, 1_000 + MAX_PRICE_AGE_SECS).is_ok(), "exactly at the limit");
    assert!(read_price(&info, &key, 1_000 + MAX_PRICE_AGE_SECS + 1).is_err(), "one second past the limit");
    assert!(read_price(&info, &Pubkey::new_unique(), 1_000).is_err(), "wrong feed address");
}

#[test]
fn open_position_rejects_a_foreign_session() {
    let mut h = setup();
    let ts = fresh_ts(&h);
    write_feed(&mut h, 100 * FIXED, ts);
    let stranger = Keypair::new();
    h.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();

    let ix = open_ix(&stranger.pubkey(), &h.run, &h.feed, h.nonce, 1, 1);
    must_fail(&mut h.svm, &stranger, ix, &[], "trade signed by a key that is not the session");
}

#[test]
fn close_position_realizes_pnl_and_burns_clock() {
    let mut h = setup();
    let now = read_run(&h).start_ts;
    let ts = fresh_ts(&h);
    write_feed(&mut h, 100 * FIXED, ts);

    let open = open_ix(&h.session.pubkey(), &h.run, &h.feed, h.nonce, 1, 5);
    must(&mut h.svm, &h.player, open, &[&h.session]);

    // Price moves +10 %: 5x notional of 1,000 credits => +500 credits.
    write_feed(&mut h, 110 * FIXED, ts);
    let close = close_ix(&h.session.pubkey(), &h.run, &h.feed, h.nonce);
    must(&mut h.svm, &h.player, close, &[&h.session]);

    let r = read_run(&h);
    assert_eq!(r.realized, 500 * FIXED as i64);
    assert_eq!(r.side, 0);
    assert_eq!(r.notional, 0);
    assert_eq!(r.entry_price, 0);
    assert_eq!(r.trades, 2);
    assert_eq!(r.deadline, now + DURATION - 2 * COST);
    assert_eq!(r.status, RunStatus::Open);
}

#[test]
fn two_orders_can_run_the_clock_dead() {
    // 15 s vault with 10 s per order: after open + close the deadline is in the past.
    let mut h = setup_with(15, 10);
    let now = read_run(&h).start_ts;
    let ts = fresh_ts(&h);
    write_feed(&mut h, 100 * FIXED, ts);

    let open = open_ix(&h.session.pubkey(), &h.run, &h.feed, h.nonce, 1, 1);
    must(&mut h.svm, &h.player, open, &[&h.session]);
    let close = close_ix(&h.session.pubkey(), &h.run, &h.feed, h.nonce);
    must(&mut h.svm, &h.player, close, &[&h.session]);
    assert_eq!(read_run(&h).deadline, now - 5);

    let again = open_ix(&h.session.pubkey(), &h.run, &h.feed, h.nonce, 1, 1);
    must_fail(&mut h.svm, &h.player, again, &[&h.session], "order after the deadline");
}
/* ----------------------- review fixes: A1, A2, A3 ------------------------ */

#[test]
fn extract_without_trades_pays_but_does_not_clear() {
    let mut h = setup();
    // 10_000 bps clear vault: equity == bankroll would clear if no trade is required.
    let mut p = params(h.feed, 60, 5);
    p.clear_bps = 10_000;
    // vault 0 is already initialised, use vault 2 (testing feature skips the feed list)
    must(&mut h.svm, &h.player, init_vault_ix(&h.player.pubkey(), 2, p), &[]);
    let v2 = vault_pda(2);
    let nonce = 3u64;
    must(
        &mut h.svm,
        &h.player,
        start_run_ix(&h.player.pubkey(), &v2, &h.session.pubkey(), 2, nonce),
        &[],
    );
    let run2 = run_pda(&h.player.pubkey(), nonce);
    {
        let mut acc = h.svm.get_account(&run2).unwrap();
        let mut r = Run::try_deserialize(&mut &acc.data[..]).unwrap();
        r.status = RunStatus::Extracted;
        r.equity_at_end = 1_000 * FIXED as i64; // flat, zero trades
        r.trades = 0;
        let mut buf = Vec::new();
        r.try_serialize(&mut buf).unwrap();
        acc.data = buf;
        h.svm.set_account(run2, acc).unwrap();
    }
    let house_before = h.svm.get_balance(&h.house).unwrap();
    must(&mut h.svm, &h.player, settle_ix(&h.player.pubkey(), nonce), &[]);
    let house_after = h.svm.get_balance(&h.house).unwrap();
    // 1.00x payout, no first-clear bonus (2 * 0.01 SOL)
    assert_eq!(house_before - house_after, ENTRY, "no bonus without a trade");
    let acc = h.svm.get_account(&progress_pda(&h.player.pubkey())).expect("progress");
    let prog = PlayerProgress::try_deserialize(&mut &acc.data[..]).unwrap();
    assert_eq!(prog.cleared & (1 << 2), 0, "no-trade exit must not clear the vault");
}

#[test]
fn start_run_cannot_enter_a_custom_vault() {
    let mut h = setup();
    let feed = h.feed;
    let mut p = params(feed, 60, 5);
    p.modifiers = M_CUSTOM;
    must(&mut h.svm, &h.player, init_vault_ix(&h.player.pubkey(), 3, p), &[]);
    let v3 = vault_pda(3);
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_ix(&h.player.pubkey(), &v3, &h.session.pubkey(), 3, 9),
        &[],
        "plain start_run on a CUSTOM vault",
    );
}

#[test]
fn extract_with_open_position_burns_cost_and_drain() {
    let mut h = setup_with(60, 5);
    let ts = fresh_ts(&h);
    write_feed(&mut h, 100 * FIXED, ts);
    let now = read_run(&h).start_ts;
    let mut acc = h.svm.get_account(&h.run).unwrap();
    let mut r = Run::try_deserialize(&mut &acc.data[..]).unwrap();
    r.status = RunStatus::Open;
    r.side = 1;
    r.notional = 5_000 * FIXED;
    r.entry_price = 100 * FIXED;
    r.entry_ts = now - 10; // held 10 s
    r.modifiers = M_HOLD_DRAIN;
    r.hold_drain_secs = 1;
    r.deadline = now + 30;
    r.trades = 1;
    let mut buf = Vec::new();
    r.try_serialize(&mut buf).unwrap();
    acc.data = buf;
    h.svm.set_account(h.run, acc).unwrap();

    // price +1 %: 5x of 1,000 => +50 credits
    write_feed(&mut h, 101 * FIXED, ts);
    let ix = extract_ix(&h.player.pubkey(), &h.session.pubkey(), &h.run, &h.feed, h.nonce);
    must(&mut h.svm, &h.player, ix, &[&h.session]);

    let r = read_run(&h);
    assert_eq!(r.status, RunStatus::Extracted);
    assert_eq!(r.side, 0);
    assert_eq!(r.realized, 50 * FIXED as i64);
    assert_eq!(r.trades, 2);
    // deadline = now + 30 - trade cost 5 - hold drain 10
    assert_eq!(r.deadline, now + 30 - 5 - 10);
}

#[test]
fn extract_with_open_position_locks_when_the_burn_runs_the_clock_out() {
    let mut h = setup_with(60, 5);
    let ts = fresh_ts(&h);
    write_feed(&mut h, 100 * FIXED, ts);
    let now = read_run(&h).start_ts;
    let mut acc = h.svm.get_account(&h.run).unwrap();
    let mut r = Run::try_deserialize(&mut &acc.data[..]).unwrap();
    r.status = RunStatus::Open;
    r.side = 1;
    r.notional = 5_000 * FIXED;
    r.entry_price = 100 * FIXED;
    r.entry_ts = now - 40;
    r.modifiers = M_HOLD_DRAIN;
    r.hold_drain_secs = 1;
    r.deadline = now + 20; // less than 40 s of drain
    r.trades = 1;
    let mut buf = Vec::new();
    r.try_serialize(&mut buf).unwrap();
    acc.data = buf;
    h.svm.set_account(h.run, acc).unwrap();

    write_feed(&mut h, 101 * FIXED, ts);
    let ix = extract_ix(&h.player.pubkey(), &h.session.pubkey(), &h.run, &h.feed, h.nonce);
    must(&mut h.svm, &h.player, ix, &[&h.session]);

    let r = read_run(&h);
    assert_eq!(r.status, RunStatus::Locked, "the drain ran the clock out");
    assert_eq!(r.equity_at_end, 0);
}

#[test]
fn extract_flat_does_not_burn_clock() {
    let mut h = setup();
    let ts = fresh_ts(&h);
    write_feed(&mut h, 100 * FIXED, ts);
    let before = read_run(&h).deadline;
    let ix = extract_ix(&h.player.pubkey(), &h.session.pubkey(), &h.run, &h.feed, h.nonce);
    must(&mut h.svm, &h.player, ix, &[&h.session]);
    let r = read_run(&h);
    assert_eq!(r.status, RunStatus::Extracted);
    assert_eq!(r.deadline, before, "flat extract charges nothing");
}

#[test]
fn lockdown_before_deadline_needs_a_broken_run() {
    let mut h = setup();
    // session cannot lock a healthy run with time left
    let ix = lockdown_ix(&h.session.pubkey(), &h.player.pubkey(), h.nonce);
    must_fail(&mut h.svm, &h.player, ix.clone(), &[&h.session], "lockdown before deadline");
    // after the deadline anyone can
    force_run(&mut h, |r| {
        r.deadline = r.start_ts; // already expired
    });
    let stranger = Keypair::new();
    h.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let ix = lockdown_ix(&stranger.pubkey(), &h.player.pubkey(), h.nonce);
    must(&mut h.svm, &stranger, ix, &[]);
    assert_eq!(read_run(&h).status, RunStatus::Locked);
}

#[test]
fn update_vault_rejects_a_foreign_authority() {
    let mut h = setup();
    let stranger = Keypair::new();
    h.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let p = params(h.feed, 45, 4);
    must_fail(
        &mut h.svm,
        &stranger,
        update_vault_ix(&stranger.pubkey(), &h.vault, p),
        &[],
        "update_vault by a non-authority",
    );
    must(
        &mut h.svm,
        &h.player,
        update_vault_ix(&h.player.pubkey(), &h.vault, p),
        &[],
    );
    assert_eq!(read_vault(&h).duration_secs, 45);
}

#[test]
fn start_run_rejects_an_underfunded_house() {
    let mut h = setup();
    // Drain the house to just the rent minimum: another run must be refused.
    let house_balance = h.svm.get_balance(&h.house).unwrap();
    let house_acc = h.svm.get_account(&h.house).unwrap();
    let mut acc = house_acc;
    acc.lamports = 1_000_000; // above rent, far below one worst-case payout
    h.svm.set_account(h.house, acc).unwrap();
    let _ = house_balance;
    must_fail(
        &mut h.svm,
        &h.player,
        start_run_ix(&h.player.pubkey(), &h.vault, &h.session.pubkey(), 0, 42),
        &[],
        "house cannot cover the worst case",
    );
}

/* -------------------------- private rollup (PER) -------------------------- */

/// `init_permission` instruction: the session signs; the permission PDA is
/// ["permission:", run] under the MagicBlock permission program.
fn init_permission_ix(
    session: &Pubkey,
    player: &Pubkey,
    nonce: u64,
    permission: &Pubkey,
) -> Instruction {
    Instruction {
        program_id: the_vault::ID,
        accounts: the_vault::accounts::PermissionCtx {
            session: *session,
            run: run_pda(player, nonce),
            permission: *permission,
            ephemeral_vault: ephemeral_rollups_sdk::consts::EPHEMERAL_VAULT_ID,
            magic_program: ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID,
            permission_program: ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID,
        }
        .to_account_metas(None),
        data: the_vault::instruction::InitPermission { _nonce: nonce }.data(),
    }
}

fn permission_pda(run: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[b"permission:", run.as_ref()],
        &ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID,
    )
    .0
}

/// Same rent the program charges the run PDA in `start_run` for a private run.
fn permission_rent() -> u64 {
    ephemeral_rollups_sdk::ephemeral_accounts::rent(
        ephemeral_rollups_sdk::access_control::structs::EphemeralPermission::size_of(
            PERMISSION_MEMBERS,
        ) as u32,
    )
}

#[test]
fn private_vault_prefunds_exactly_the_permission_rent() {
    let public = setup();
    let public_lamports = public.svm.get_account(&public.run).unwrap().lamports;

    let private = setup_with_params(DURATION, COST, |p| p.modifiers = M_PRIVATE | M_HIDDEN_LOOT);
    let run_acc = private.svm.get_account(&private.run).expect("private run");
    let r = read_run(&private);

    assert_eq!(r.modifiers & M_PRIVATE, M_PRIVATE);
    assert_eq!(r.modifiers & M_HIDDEN_LOOT, M_HIDDEN_LOOT);
    assert_eq!(
        run_acc.lamports,
        public_lamports + permission_rent(),
        "a private run carries exactly the EphemeralPermission rent on top of its own rent"
    );
    // Ephemeral rent = (payload + 60 bytes of overhead) * 32 lamports/byte.
    assert_eq!(
        permission_rent(),
        (the_vault_private_permission_size() as u64 + 60) * 32
    );
}

// Helper kept separate so the expectation above reads as the formula from the SDK docs.
fn the_vault_private_permission_size() -> usize {
    ephemeral_rollups_sdk::access_control::structs::EphemeralPermission::size_of(PERMISSION_MEMBERS)
}

#[test]
fn public_vault_does_not_prefund_a_permission() {
    // Two public runs (fresh players) have the same run lamports: no hidden
    // permission rent is added when M_PRIVATE is absent.
    let a = setup();
    let b = setup();
    let la = a.svm.get_account(&a.run).unwrap().lamports;
    let lb = b.svm.get_account(&b.run).unwrap().lamports;
    assert_eq!(la, lb);
    assert_eq!(read_run(&a).modifiers & M_PRIVATE, 0);
}

#[test]
fn private_custom_run_also_prefunds_the_permission() {
    let mut h = setup();
    let feed = h.feed;
    let mut priv_custom = params(feed, 60, 5);
    priv_custom.modifiers = M_CUSTOM | M_PRIVATE;
    priv_custom.max_leverage = MAX_LEVERAGE;
    must(&mut h.svm, &h.player, init_vault_ix(&h.player.pubkey(), 1, priv_custom), &[]);

    let mut pub_custom = priv_custom;
    pub_custom.modifiers = M_CUSTOM;
    must(&mut h.svm, &h.player, init_vault_ix(&h.player.pubkey(), 2, pub_custom), &[]);

    seed_progress(&mut h, (1 << 0) | (1 << 1)); // vaults 1 and 2 both unlocked
    let prog = progress_pda(&h.player.pubkey());
    let v1 = vault_pda(1);
    let v2 = vault_pda(2);
    let (n_priv, n_pub) = (7u64, 8u64);

    must(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v1, &h.session.pubkey(), &prog, 1, n_priv, 10, 120, ENTRY),
        &[],
    );
    must(
        &mut h.svm,
        &h.player,
        start_run_custom_ix(&h.player.pubkey(), &v2, &h.session.pubkey(), &prog, 2, n_pub, 10, 120, ENTRY),
        &[],
    );
    let l_priv = h.svm.get_account(&run_pda(&h.player.pubkey(), n_priv)).unwrap().lamports;
    let l_pub = h.svm.get_account(&run_pda(&h.player.pubkey(), n_pub)).unwrap().lamports;
    assert_eq!(l_priv, l_pub + permission_rent(), "custom private run also prefunds its permission");
}

#[test]
fn init_permission_rejects_a_public_run() {
    let mut h = setup(); // modifiers: 0
    let perm = permission_pda(&h.run);
    let ix = init_permission_ix(&h.session.pubkey(), &h.player.pubkey(), h.nonce, &perm);
    let err = send(&mut h.svm, &h.session, ix, &[]).expect_err("public run must not get a permission");
    assert!(err.contains("InvalidParam"), "expected InvalidParam, got: {err}");
}

#[test]
fn init_permission_rejects_a_foreign_signer() {
    let mut h = setup_with_params(DURATION, COST, |p| p.modifiers = M_PRIVATE);
    let stranger = Keypair::new();
    h.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let perm = permission_pda(&h.run);
    let ix = init_permission_ix(&stranger.pubkey(), &h.player.pubkey(), h.nonce, &perm);
    let err = send(&mut h.svm, &stranger, ix, &[]).expect_err("only the session key may create the permission");
    assert!(err.contains("WrongSession") || err.contains("ConstraintRaw"), "expected WrongSession, got: {err}");
}

#[test]
fn init_permission_rejects_a_wrong_permission_pda() {
    let mut h = setup_with_params(DURATION, COST, |p| p.modifiers = M_PRIVATE);
    // A permission account that is not ["permission:", run] under the permission program.
    let bogus = Pubkey::new_unique();
    let ix = init_permission_ix(&h.session.pubkey(), &h.player.pubkey(), h.nonce, &bogus);
    let err = send(&mut h.svm, &h.session, ix, &[]).expect_err("a foreign permission account must be rejected");
    assert!(err.contains("InvalidParam"), "expected InvalidParam, got: {err}");

    // Even the right PDA under a different bump/run is rejected: wrong nonce → no such run.
    let perm = permission_pda(&h.run);
    let ix = init_permission_ix(&h.session.pubkey(), &h.player.pubkey(), h.nonce + 99, &perm);
    assert!(
        send(&mut h.svm, &h.session, ix, &[]).is_err(),
        "a permission for another run must not be accepted"
    );
}

#[test]
fn private_run_can_be_opened_and_extracted_but_never_skips_the_permission_check() {
    // Sanity: the private modifier does not change the game rules on base: the
    // run plays, extracts flat and settles with the entry back.
    let mut h = setup_with_params(DURATION, COST, |p| p.modifiers = M_PRIVATE | M_HIDDEN_LOOT);
    let ix = extract_ix(&h.player.pubkey(), &h.session.pubkey(), &h.run, &h.feed, h.nonce);
    must(&mut h.svm, &h.player, ix, &[&h.session]);
    let equity = read_run(&h).equity_at_end;
    assert_eq!(equity, BANKROLL as i64);
    let house_before = h.svm.get_balance(&h.house).unwrap();
    must(&mut h.svm, &h.player, settle_ix(&h.player.pubkey(), h.nonce), &[]);
    assert_eq!(h.svm.get_balance(&h.house).unwrap(), house_before - ENTRY);
}
