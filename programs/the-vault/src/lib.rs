//! THE VAULT — a solo extraction game on Solana + MagicBlock.
//!
//! Lifecycle:
//!   base   `init_vault`            (once per campaign node)
//!   base   `start_run`             (entry fee -> house, run PDA created)
//!   base   `delegate_run`          (ownership moves to the Delegation Program)
//!   ER     `open_position` / `close_position`  (gasless, ~10ms, oracle-priced)
//!   ER     `extract`               (bank the loot)
//!   ER     `lockdown`              (clock expired or liquidated: loot is gone)
//!   ER     `commit_run`            (commit + undelegate, separate ix: the ER
//!                                   rejects state writes + magic CPI together)
//!   base   `settle`                (house pays, progress is written, run closed)
//!
//! The whole run lives in the rollup. Solana only sees the extraction.

pub mod constants;
pub mod error;
pub mod state;

use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::solana_program::system_instruction;
use anchor_lang::system_program::{self, Transfer};
use ephemeral_rollups_sdk::access_control::{
    instructions::CreateEphemeralPermissionCpi,
    structs::{
        EphemeralMembersArgs, EphemeralPermission, Member, PERMISSION_SEED, TX_BALANCES_FLAG,
        TX_LOGS_FLAG, TX_MESSAGE_FLAG,
    },
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;

pub use constants::*;
pub use error::*;
pub use state::*;

declare_id!("99rXRBwxDR3PLFzWT4AoEM2xsoXEAtL75dgPz7ebU1k1");

#[event]
pub struct RunStarted {
    pub run: Pubkey,
    pub player: Pubkey,
    pub vault: u8,
    pub deadline: i64,
    pub entry_fee: u64,
}

#[event]
pub struct TradeOpened {
    pub run: Pubkey,
    pub side: i8,
    pub leverage: u8,
    pub price: u64,
    pub deadline: i64,
}

#[event]
pub struct TradeClosed {
    pub run: Pubkey,
    pub price: u64,
    pub realized: i64,
    pub deadline: i64,
}

#[event]
pub struct Extracted {
    pub run: Pubkey,
    pub equity: i64,
    pub deadline: i64,
}

#[event]
pub struct Locked {
    pub run: Pubkey,
    pub by_time: bool,
}

#[event]
pub struct Settled {
    pub run: Pubkey,
    pub player: Pubkey,
    pub payout: u64,
    pub bonus: u64,
    pub equity: i64,
    pub cleared: bool,
}

/// Emitted on the private rollup when the run's EphemeralPermission is created.
#[event]
pub struct PermissionSet {
    pub run: Pubkey,
    pub private: bool,
}

#[ephemeral]
#[program]
pub mod the_vault {
    use super::*;

    /// BASE. Create one campaign node. The parameters are data: the engine does
    /// not change between vaults.
    pub fn init_vault(ctx: Context<InitVault>, id: u8, params: VaultParams) -> Result<()> {
        // The LiteSVM suite builds with `--features testing` to use random keys.
        #[cfg(not(feature = "testing"))]
        require_keys_eq!(ctx.accounts.authority.key(), ADMIN, VaultError::Unauthorized);
        #[cfg(not(feature = "testing"))]
        require!(is_allowed_feed(&params.feed), VaultError::WrongFeed);
        require!(id < MAX_VAULTS as u8, VaultError::BadVaultId);
        require!(
            params.duration_secs >= MIN_DURATION_SECS
                && params.duration_secs <= MAX_DURATION_SECS,
            VaultError::InvalidParam
        );
        require!(
            params.trade_cost_secs >= 1 && params.trade_cost_secs < params.duration_secs,
            VaultError::InvalidParam
        );
        require!(
            (0..=2).contains(&params.hold_drain_secs),
            VaultError::InvalidParam
        );
        require!(
            params.max_leverage >= 1 && params.max_leverage <= MAX_LEVERAGE,
            VaultError::InvalidLeverage
        );
        require!(params.start_bankroll > 0, VaultError::InvalidParam);
        require!(
            params.entry_fee > 0 && params.entry_fee <= MAX_ENTRY_FEE,
            VaultError::InvalidParam
        );
        require!(
            params.payout_cap_bps >= 10_000 && params.payout_cap_bps <= MAX_PAYOUT_CAP_BPS,
            VaultError::InvalidParam
        );
        require!(
            params.clear_bps >= MIN_CLEAR_BPS && params.clear_bps <= MAX_CLEAR_BPS,
            VaultError::InvalidParam
        );

        let vault = &mut ctx.accounts.vault;
        vault.authority = ctx.accounts.authority.key();
        vault.id = id;
        vault.feed = params.feed;
        vault.duration_secs = params.duration_secs;
        vault.trade_cost_secs = params.trade_cost_secs;
        vault.hold_drain_secs = params.hold_drain_secs;
        vault.max_leverage = params.max_leverage;
        vault.modifiers = params.modifiers;
        vault.start_bankroll = params.start_bankroll;
        vault.entry_fee = params.entry_fee;
        vault.payout_cap_bps = params.payout_cap_bps;
        vault.clear_bps = params.clear_bps;
        vault.bump = ctx.bumps.vault;
        Ok(())
    }

    /// BASE. Authority-only retune of a vault (durations, costs, caps, feed).
    /// Only affects new runs: `start_run` copies every value it needs, so a
    /// live run keeps the numbers it started with.
    pub fn update_vault(ctx: Context<UpdateVault>, params: VaultParams) -> Result<()> {
        #[cfg(not(feature = "testing"))]
        require!(is_allowed_feed(&params.feed), VaultError::WrongFeed);
        require!(
            params.duration_secs >= MIN_DURATION_SECS
                && params.duration_secs <= MAX_DURATION_SECS,
            VaultError::InvalidParam
        );
        require!(
            params.trade_cost_secs >= 1 && params.trade_cost_secs < params.duration_secs,
            VaultError::InvalidParam
        );
        require!(
            (0..=2).contains(&params.hold_drain_secs),
            VaultError::InvalidParam
        );
        require!(
            params.max_leverage >= 1 && params.max_leverage <= MAX_LEVERAGE,
            VaultError::InvalidLeverage
        );
        require!(params.start_bankroll > 0, VaultError::InvalidParam);
        require!(
            params.entry_fee > 0 && params.entry_fee <= MAX_ENTRY_FEE,
            VaultError::InvalidParam
        );
        require!(
            params.payout_cap_bps >= 10_000 && params.payout_cap_bps <= MAX_PAYOUT_CAP_BPS,
            VaultError::InvalidParam
        );
        require!(
            params.clear_bps >= MIN_CLEAR_BPS && params.clear_bps <= MAX_CLEAR_BPS,
            VaultError::InvalidParam
        );

        let vault = &mut ctx.accounts.vault;
        vault.feed = params.feed;
        vault.duration_secs = params.duration_secs;
        vault.trade_cost_secs = params.trade_cost_secs;
        vault.hold_drain_secs = params.hold_drain_secs;
        vault.max_leverage = params.max_leverage;
        vault.modifiers = params.modifiers;
        vault.start_bankroll = params.start_bankroll;
        vault.entry_fee = params.entry_fee;
        vault.payout_cap_bps = params.payout_cap_bps;
        vault.clear_bps = params.clear_bps;
        Ok(())
    }

    /// BASE. Pay the entry, fund the session key, and open a run. The clock
    /// starts now; the first order is what starts pulling it down.
    pub fn start_run(ctx: Context<StartRun>, vault_id: u8, _nonce: u64) -> Result<()> {
        let vault = &ctx.accounts.vault;
        require!(vault.id == vault_id, VaultError::BadVaultId);
        // A CUSTOM vault is only reachable through `start_run_custom` (progression checked).
        require!(vault.modifiers & M_CUSTOM == 0, VaultError::InvalidParam);
        require_keys_neq!(
            ctx.accounts.player.key(),
            ctx.accounts.session.key(),
            VaultError::InvalidParam
        );

        // The session pays the (zero) ER fees. It never receives the payout.
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.session.to_account_info(),
                },
            ),
            SESSION_FUNDING,
        )?;

        // The entry sits in the house until settle: losing runs keep it,
        // winning runs are topped up from it.
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.house.to_account_info(),
                },
            ),
            vault.entry_fee,
        )?;
        require!(
            ctx.accounts.house.lamports()
                >= house_reserve(vault.entry_fee, vault.payout_cap_bps)?,
            VaultError::HouseUnderfunded
        );
        // Private runs pay the EphemeralPermission rent from the run PDA later.
        fund_permission(
            &ctx.accounts.player.to_account_info(),
            &ctx.accounts.run.to_account_info(),
            &ctx.accounts.system_program.to_account_info(),
            vault.modifiers,
        )?;

        let now = Clock::get()?.unix_timestamp;
        let run = &mut ctx.accounts.run;
        run.player = ctx.accounts.player.key();
        run.vault = ctx.accounts.vault.key();
        run.session = ctx.accounts.session.key();
        run.feed = vault.feed;
        run.start_ts = now;
        run.deadline = now
            .checked_add(vault.duration_secs)
            .ok_or(VaultError::MathOverflow)?;
        run.entry_ts = 0;
        run.bankroll = vault.start_bankroll;
        run.entry_fee = vault.entry_fee;
        run.realized = 0;
        run.notional = 0;
        run.entry_price = 0;
        run.equity_at_end = 0;
        run.trade_cost_secs = vault.trade_cost_secs;
        run.hold_drain_secs = vault.hold_drain_secs;
        run.max_leverage = vault.max_leverage;
        run.modifiers = vault.modifiers;
        run.side = 0;
        run.status = RunStatus::Open;
        run.trades = 0;
        run.vault_id = vault.id;
        run.payout_cap_bps = vault.payout_cap_bps;
        run.clear_bps = vault.clear_bps;
        run.bump = ctx.bumps.run;

        emit!(RunStarted {
            run: run.key(),
            player: run.player,
            vault: vault.id,
            deadline: run.deadline,
            entry_fee: vault.entry_fee,
        });
        Ok(())
    }

    /// BASE. Start a run in a CUSTOM vault: the player picks leverage, entry
    /// fee and clock length. Bounds live in the program so the house exposure
    /// stays sane. Only players who already cleared the vault before it (the
    /// boss) can call this.
    pub fn start_run_custom(
        ctx: Context<StartRunCustom>,
        vault_id: u8,
        _nonce: u64,
        leverage: u8,
        duration_secs: i64,
        entry_fee: u64,
    ) -> Result<()> {
        let vault = &ctx.accounts.vault;
        require!(vault.id == vault_id, VaultError::BadVaultId);
        require!(vault.modifiers & M_CUSTOM != 0, VaultError::InvalidParam);
        require!(
            vault_id > 0 && (ctx.accounts.progress.cleared & (1u16 << (vault_id - 1))) != 0,
            VaultError::Locked
        );
        require!(
            leverage >= 1 && leverage <= vault.max_leverage && leverage <= MAX_LEVERAGE,
            VaultError::InvalidLeverage
        );
        require!(
            duration_secs >= CUSTOM_MIN_DURATION_SECS
                && duration_secs <= CUSTOM_MAX_DURATION_SECS
                && duration_secs > vault.trade_cost_secs,
            VaultError::InvalidParam
        );
        require!(
            entry_fee >= CUSTOM_MIN_ENTRY && entry_fee <= CUSTOM_MAX_ENTRY,
            VaultError::InvalidParam
        );
        require_keys_neq!(
            ctx.accounts.player.key(),
            ctx.accounts.session.key(),
            VaultError::InvalidParam
        );

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.session.to_account_info(),
                },
            ),
            SESSION_FUNDING,
        )?;

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.house.to_account_info(),
                },
            ),
            entry_fee,
        )?;
        require!(
            ctx.accounts.house.lamports()
                >= house_reserve(entry_fee, vault.payout_cap_bps)?,
            VaultError::HouseUnderfunded
        );
        fund_permission(
            &ctx.accounts.player.to_account_info(),
            &ctx.accounts.run.to_account_info(),
            &ctx.accounts.system_program.to_account_info(),
            vault.modifiers,
        )?;

        let now = Clock::get()?.unix_timestamp;
        let run = &mut ctx.accounts.run;
        run.player = ctx.accounts.player.key();
        run.vault = ctx.accounts.vault.key();
        run.session = ctx.accounts.session.key();
        run.feed = vault.feed;
        run.start_ts = now;
        run.deadline = now
            .checked_add(duration_secs)
            .ok_or(VaultError::MathOverflow)?;
        run.entry_ts = 0;
        run.bankroll = vault.start_bankroll;
        run.entry_fee = entry_fee;
        run.realized = 0;
        run.notional = 0;
        run.entry_price = 0;
        run.equity_at_end = 0;
        run.trade_cost_secs = vault.trade_cost_secs;
        run.hold_drain_secs = vault.hold_drain_secs;
        run.max_leverage = leverage;
        run.modifiers = vault.modifiers;
        run.side = 0;
        run.status = RunStatus::Open;
        run.trades = 0;
        run.vault_id = vault.id;
        run.payout_cap_bps = vault.payout_cap_bps;
        run.clear_bps = vault.clear_bps;
        run.bump = ctx.bumps.run;

        emit!(RunStarted {
            run: run.key(),
            player: run.player,
            vault: vault.id,
            deadline: run.deadline,
            entry_fee,
        });
        Ok(())
    }

    /// BASE. Delegate the run to the ER. After this, every game instruction is
    /// sent to the rollup endpoint the router returns.
    pub fn delegate_run(ctx: Context<DelegateRun>, nonce: u64) -> Result<()> {
        let payer_key = ctx.accounts.payer.key();
        ctx.accounts.delegate_run(
            &ctx.accounts.payer,
            &[RUN_SEED, payer_key.as_ref(), nonce.to_le_bytes().as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|acc| acc.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// ER (private rollup). Create the run's `EphemeralPermission` with
    /// `is_private = true`: from here on only the members (session key, player
    /// and the pinned faucet recovery key) can read the run through the TEE
    /// ingress. The run PDA pays the rent it was pre-funded with and signs by
    /// seeds. Idempotent: a second call is a no-op.
    pub fn init_permission(ctx: Context<PermissionCtx>, _nonce: u64) -> Result<()> {
        require!(
            ctx.accounts.run.modifiers & M_PRIVATE != 0,
            VaultError::InvalidParam
        );
        let run_key = ctx.accounts.run.key();
        let (expected, _) = Pubkey::find_program_address(
            &[PERMISSION_SEED, run_key.as_ref()],
            &ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID,
        );
        require_keys_eq!(
            ctx.accounts.permission.key(),
            expected,
            VaultError::InvalidParam
        );
        if ctx.accounts.permission.lamports() > 0 {
            return Ok(());
        }

        let flags = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;
        let members = vec![
            Member {
                flags,
                pubkey: ctx.accounts.run.session,
            },
            Member {
                flags,
                pubkey: ctx.accounts.run.player,
            },
            Member {
                flags,
                pubkey: FAUCET,
            },
        ];
        let nonce_bytes = _nonce.to_le_bytes();
        let bump = [ctx.accounts.run.bump];
        let signers: [&[u8]; 4] = [
            RUN_SEED,
            ctx.accounts.run.player.as_ref(),
            nonce_bytes.as_ref(),
            &bump,
        ];
        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.run.to_account_info(),
            permissioned_account: ctx.accounts.run.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members,
            },
        }
        .invoke_signed(&[&signers])?;

        emit!(PermissionSet {
            run: run_key,
            private: true,
        });
        Ok(())
    }

    /// ER. Open a long (1) or a short (-1). One position at a time, and the
    /// order burns clock before it lands.
    pub fn open_position(
        ctx: Context<TradeCtx>,
        _nonce: u64,
        side: i8,
        leverage: u8,
    ) -> Result<()> {
        require!(side == 1 || side == -1, VaultError::InvalidSide);

        let now = Clock::get()?.unix_timestamp;
        let price = read_price(&ctx.accounts.feed, &ctx.accounts.run.feed, now)?;
        let run = &mut ctx.accounts.run;

        require!(run.status == RunStatus::Open, VaultError::RunNotOpen);
        require!(now < run.deadline, VaultError::Locked);
        require!(
            leverage >= 1 && leverage <= run.max_leverage,
            VaultError::InvalidLeverage
        );
        require!(run.side == 0, VaultError::PositionOpen);

        let equity = run.equity_now();
        require!(equity > 0, VaultError::RunNotOpen);
        let notional = equity
            .checked_mul(leverage as i128)
            .ok_or(VaultError::MathOverflow)?;
        require!(notional <= u64::MAX as i128, VaultError::MathOverflow);

        run.side = side;
        run.notional = notional as u64;
        run.entry_price = price;
        run.entry_ts = now;
        run.trades = run.trades.saturating_add(1);
        let cost = run.trade_cost_secs;
        run.burn(cost)?;

        emit!(TradeOpened {
            run: run.key(),
            side,
            leverage,
            price,
            deadline: run.deadline,
        });
        Ok(())
    }

    /// ER. Close the open position and realise the PnL. Closing also burns
    /// clock; a leaky vault burns more the longer you held.
    pub fn close_position(ctx: Context<TradeCtx>, _nonce: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let price = read_price(&ctx.accounts.feed, &ctx.accounts.run.feed, now)?;
        let run = &mut ctx.accounts.run;

        require!(run.status == RunStatus::Open, VaultError::RunNotOpen);
        require!(now < run.deadline, VaultError::Locked);
        require!(run.side != 0, VaultError::NoPosition);

        let held = now.saturating_sub(run.entry_ts).max(0);
        run.close_at(price)?;
        run.trades = run.trades.saturating_add(1);
        let cost = run.trade_cost_secs;
        run.burn(cost)?;
        if run.modifiers & M_HOLD_DRAIN != 0 {
            let drain = held
                .checked_mul(run.hold_drain_secs)
                .ok_or(VaultError::MathOverflow)?;
            run.burn(drain)?;
        }

        // A liquidation ends the run; the client still has to commit it.
        if run.equity_now() <= 0 {
            run.status = RunStatus::Locked;
            run.equity_at_end = 0;
        }

        emit!(TradeClosed {
            run: run.key(),
            price,
            realized: run.realized,
            deadline: run.deadline,
        });
        Ok(())
    }

    /// ER. Bank the loot and hand the run back to Solana. Only the owner can
    /// extract; the session pays the fee but cannot touch the payout.
    pub fn extract(ctx: Context<ExtractCtx>, _nonce: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let run = &mut ctx.accounts.run;
            require!(run.status == RunStatus::Open, VaultError::RunNotOpen);
            require!(now < run.deadline, VaultError::Locked);

            // Extracting with a position open auto-closes it, and an auto-close
            // is still an order: it burns the trade cost and the hold drain,
            // exactly like `close_position`. If that runs the clock out, the
            // vault locks.
            if run.side != 0 {
                let held = now.saturating_sub(run.entry_ts).max(0);
                let price = read_price(&ctx.accounts.feed, &run.feed, now)?;
                run.close_at(price)?;
                run.trades = run.trades.saturating_add(1);
                let cost = run.trade_cost_secs;
                run.burn(cost)?;
                if run.modifiers & M_HOLD_DRAIN != 0 {
                    let drain = held
                        .checked_mul(run.hold_drain_secs)
                        .ok_or(VaultError::MathOverflow)?;
                    run.burn(drain)?;
                }
                if now >= run.deadline {
                    run.status = RunStatus::Locked;
                    run.equity_at_end = 0;
                    run.side = 0;
                    run.notional = 0;
                    run.entry_price = 0;
                    emit!(Locked {
                        run: run.key(),
                        by_time: true,
                    });
                    return Ok(());
                }
            }
            let equity = run.equity_now();
            run.equity_at_end = equity.min(i64::MAX as i128) as i64;
            run.status = if equity > 0 {
                RunStatus::Extracted
            } else {
                RunStatus::Locked
            };

            emit!(Extracted {
                run: run.key(),
                equity: run.equity_at_end,
                deadline: run.deadline,
            });
        }
        Ok(())
    }

    /// ER. Commit the finished run and hand ownership back to the base layer.
    /// Kept separate from `extract`/`lockdown`: the rollup rejects an
    /// instruction that both mutates a non-magic account and CPIs into the
    /// magic program (ExternalAccountDataModified).
    /// Any signer may commit once the deadline passed, so an abandoned run is
    /// never stuck delegated.
    pub fn commit_run(ctx: Context<CommitRunCtx>, _nonce: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let run = &ctx.accounts.run;
        require!(run.status != RunStatus::Open, VaultError::RunNotOpen);
        require!(
            ctx.accounts.payer.key() == run.session
                || ctx.accounts.payer.key() == run.player
                || now >= run.deadline,
            VaultError::WrongSession
        );

        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.run.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// ER. The clock expired (or the position was liquidated): the unextracted
    /// loot is gone. The session key can commit it at any time; once the clock
    /// has expired anyone can, so an abandoned run still closes.
    pub fn lockdown(ctx: Context<LockdownCtx>, _nonce: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let run = &mut ctx.accounts.run;
            require!(
                run.status != RunStatus::Extracted,
                VaultError::AlreadySettled
            );

            let by_time = now >= run.deadline;
            let broke = run.equity_now() <= 0;
            require!(by_time || broke, VaultError::RunNotOpen);
            require!(
                by_time || ctx.accounts.payer.key() == run.session,
                VaultError::WrongSession
            );

            run.status = RunStatus::Locked;
            run.equity_at_end = 0;
            run.side = 0;
            run.notional = 0;
            run.entry_price = 0;

            emit!(Locked {
                run: run.key(),
                by_time,
            });
        }
        Ok(())
    }

    /// BASE. Pay the extraction and record progress. The run account is closed
    /// here, so a run can only settle once.
    pub fn settle(ctx: Context<Settle>, _nonce: u64) -> Result<()> {
        let run = &ctx.accounts.run;
        require!(run.status != RunStatus::Open, VaultError::RunNotOpen);

        let payout: u64 = if run.status == RunStatus::Extracted && run.equity_at_end > 0 {
            let raw = (run.entry_fee as u128)
                .checked_mul(run.equity_at_end as u128)
                .ok_or(VaultError::MathOverflow)?
                / (run.bankroll as u128);
            let cap = (run.entry_fee as u128)
                .checked_mul(run.payout_cap_bps as u128)
                .ok_or(VaultError::MathOverflow)?
                / 10_000;
            raw.min(cap) as u64
        } else {
            0
        };

        // A clear requires at least one order: extracting without trading is
        // not playing the vault (and must not farm the first-clear bonus).
        let cleared = run.status == RunStatus::Extracted
            && run.trades > 0
            && (run.equity_at_end as u128) * 10_000
                >= (run.bankroll as u128) * (run.clear_bps as u128);
        let idx = run.vault_id as usize;

        // The first clear of a vault pays a one-time bonus on top of the payout.
        let already_cleared = {
            let p = &ctx.accounts.progress;
            p.player != Pubkey::default()
                && idx < MAX_VAULTS
                && (p.cleared & (1u16 << idx)) != 0
        };
        let bonus: u64 = if cleared && !already_cleared {
            run.entry_fee.saturating_mul(CLEAR_BONUS_MULT)
        } else {
            0
        };
        let total = payout.checked_add(bonus).ok_or(VaultError::MathOverflow)?;

        if total > 0 {
            // Keep the house rent-exempt after paying: otherwise the transfer
            // leaves a dust account and the payout fails with a different error.
            let rent = Rent::get()?.minimum_balance(0);
            let needed = total.checked_add(rent).ok_or(VaultError::MathOverflow)?;
            require!(
                ctx.accounts.house.lamports() >= needed,
                VaultError::HouseUnderfunded
            );
            let ix = system_instruction::transfer(
                &ctx.accounts.house.key(),
                ctx.accounts.player.key,
                total,
            );
            invoke_signed(
                &ix,
                &[
                    ctx.accounts.house.to_account_info(),
                    ctx.accounts.player.to_account_info(),
                    ctx.accounts.system_program.to_account_info(),
                ],
                &[&[HOUSE_SEED, &[ctx.bumps.house]]],
            )?;
        }

        let progress = &mut ctx.accounts.progress;
        if progress.player == Pubkey::default() {
            progress.player = run.player;
            progress.bump = ctx.bumps.progress;
        }
        progress.runs = progress.runs.saturating_add(1);
        if idx < MAX_VAULTS {
            if cleared {
                progress.cleared |= 1u16 << idx;
            }
            if run.equity_at_end > 0 && run.equity_at_end as u64 > progress.best[idx] {
                progress.best[idx] = run.equity_at_end as u64;
            }
        }

        emit!(Settled {
            run: ctx.accounts.run.key(),
            player: run.player,
            payout,
            bonus,
            equity: run.equity_at_end,
            cleared,
        });
        Ok(())
    }

    /// ADMIN. Move the house's accumulated net losses to the faucet. The house
    /// stays above the program-wide worst-case reserve (largest accepted entry
    /// at the highest payout cap + first-clear bonus + rent) so any run can
    /// still be paid out right after the sweep, regardless of the vault.
    pub fn sweep_house(ctx: Context<SweepHouse>, amount: u64) -> Result<()> {
        let floor = house_reserve(CUSTOM_MAX_ENTRY, MAX_PAYOUT_CAP_BPS)?;
        let house = ctx.accounts.house.to_account_info();
        require!(amount > 0, VaultError::InvalidParam);
        require!(
            house.lamports().saturating_sub(amount) >= floor,
            VaultError::HouseUnderfunded
        );
        let ix = system_instruction::transfer(
            &ctx.accounts.house.key(),
            ctx.accounts.faucet.key,
            amount,
        );
        invoke_signed(
            &ix,
            &[
                ctx.accounts.house.to_account_info(),
                ctx.accounts.faucet.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
            &[&[HOUSE_SEED, &[ctx.bumps.house]]],
        )?;
        Ok(())
    }
}

/// Worst-case lamports the house must be able to pay for one run (capped
/// payout + first-clear bonus) while staying rent-exempt.
fn house_reserve(entry_fee: u64, payout_cap_bps: u16) -> Result<u64> {
    let cap = (entry_fee as u128)
        .checked_mul(payout_cap_bps as u128)
        .ok_or(VaultError::MathOverflow)?
        / 10_000;
    let bonus = (entry_fee as u128)
        .checked_mul(CLEAR_BONUS_MULT as u128)
        .ok_or(VaultError::MathOverflow)?;
    let rent = Rent::get()?.minimum_balance(0) as u128;
    let total = cap
        .checked_add(bonus)
        .and_then(|v| v.checked_add(rent))
        .ok_or(VaultError::MathOverflow)?;
    require!(total <= u64::MAX as u128, VaultError::MathOverflow);
    Ok(total as u64)
}

/// Pre-funds the run PDA with the rent its EphemeralPermission will pay on the
/// private rollup. Only private vaults (`M_PRIVATE`); the other five stay
/// untouched (no extra lamports, same tests).
fn fund_permission<'a>(
    from: &AccountInfo<'a>,
    run: &AccountInfo<'a>,
    system_program: &AccountInfo<'a>,
    modifiers: u8,
) -> Result<()> {
    if modifiers & M_PRIVATE == 0 {
        return Ok(());
    }
    let rent = ephemeral_rollups_sdk::ephemeral_accounts::rent(
        EphemeralPermission::size_of(PERMISSION_MEMBERS) as u32,
    );
    system_program::transfer(
        CpiContext::new(
            system_program.key(),
            Transfer {
                from: from.clone(),
                to: run.clone(),
            },
        ),
        rent,
    )
}

/* ------------------------------------------------------------------ contexts */

#[derive(Accounts)]
#[instruction(id: u8)]
pub struct InitVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = VAULT_SPACE,
        seeds = [VAULT_SEED, &[id]],
        bump
    )]
    pub vault: Box<Account<'info, VaultConfig>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateVault<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority)]
    pub vault: Box<Account<'info, VaultConfig>>,
}

#[derive(Accounts)]
pub struct SweepHouse<'info> {
    #[account(constraint = authority.key() == ADMIN @ VaultError::InvalidParam)]
    pub authority: Signer<'info>,
    /// CHECK: house PDA that holds entries and pays winners
    #[account(mut, seeds = [HOUSE_SEED], bump)]
    pub house: UncheckedAccount<'info>,
    /// CHECK: the fixed faucet wallet; only receives lamports
    #[account(mut, constraint = faucet.key() == FAUCET @ VaultError::InvalidParam)]
    pub faucet: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(vault_id: u8, nonce: u64)]
pub struct StartRun<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(seeds = [VAULT_SEED, &[vault_id]], bump = vault.bump)]
    pub vault: Box<Account<'info, VaultConfig>>,
    #[account(
        init,
        payer = player,
        space = RUN_SPACE,
        seeds = [RUN_SEED, player.key().as_ref(), nonce.to_le_bytes().as_ref()],
        bump
    )]
    pub run: Box<Account<'info, Run>>,
    /// CHECK: session keypair, funded here and used as the ER fee payer
    #[account(mut)]
    pub session: UncheckedAccount<'info>,
    /// CHECK: house PDA that holds entries and pays winners
    #[account(mut, seeds = [HOUSE_SEED], bump)]
    pub house: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(vault_id: u8, nonce: u64)]
pub struct StartRunCustom<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(seeds = [VAULT_SEED, &[vault_id]], bump = vault.bump)]
    pub vault: Box<Account<'info, VaultConfig>>,
    #[account(
        init,
        payer = player,
        space = RUN_SPACE,
        seeds = [RUN_SEED, player.key().as_ref(), nonce.to_le_bytes().as_ref()],
        bump
    )]
    pub run: Box<Account<'info, Run>>,
    /// CHECK: session keypair, funded here and used as the ER fee payer
    #[account(mut)]
    pub session: UncheckedAccount<'info>,
    /// CHECK: house PDA that holds entries and pays winners
    #[account(mut, seeds = [HOUSE_SEED], bump)]
    pub house: UncheckedAccount<'info>,
    /// Player progress: the run is only allowed if the previous vault was cleared.
    #[account(seeds = [PROGRESS_SEED, player.key().as_ref()], bump = progress.bump)]
    pub progress: Box<Account<'info, PlayerProgress>>,
    pub system_program: Program<'info, System>,
}

/// BASE. `#[delegate]` injects buffer/record/metadata and the delegation
/// program, and generates `delegate_run`.
#[delegate]
#[derive(Accounts)]
pub struct DelegateRun<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the run PDA, delegated in place
    #[account(mut, del)]
    pub run: UncheckedAccount<'info>,
}

/// ER (private rollup). Creates the run's `EphemeralPermission`. The run PDA
/// is the payer and the permission authority (it signs by seeds), so the
/// permission's rent comes out of the lamports `start_run` pre-funded.
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct PermissionCtx<'info> {
    pub session: Signer<'info>,
    #[account(
        mut,
        seeds = [RUN_SEED, run.player.as_ref(), nonce.to_le_bytes().as_ref()],
        bump = run.bump,
        constraint = session.key() == run.session @ VaultError::WrongSession
    )]
    pub run: Box<Account<'info, Run>>,
    /// CHECK: EphemeralPermission PDA of the run, created on the private rollup
    #[account(mut)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: MagicBlock ephemeral vault (collects ephemeral rent)
    #[account(mut, address = ephemeral_rollups_sdk::consts::EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: MagicBlock magic program
    #[account(address = ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: MagicBlock permission program
    #[account(address = ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
}

/// Shared ER trading context. `session` is deliberately NOT writable: it is a
/// base-layer keypair and the ER rejects writable non-delegated accounts.
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct TradeCtx<'info> {
    pub session: Signer<'info>,
    #[account(
        mut,
        seeds = [RUN_SEED, run.player.as_ref(), nonce.to_le_bytes().as_ref()],
        bump = run.bump,
        constraint = session.key() == run.session @ VaultError::WrongSession
    )]
    pub run: Box<Account<'info, Run>>,
    /// CHECK: price feed, address-checked inside `read_price`
    pub feed: UncheckedAccount<'info>,
}

/// ER extract: the owner authorises, the session pays, the loot is banked.
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct ExtractCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub player: Signer<'info>,
    #[account(
        mut,
        seeds = [RUN_SEED, player.key().as_ref(), nonce.to_le_bytes().as_ref()],
        bump = run.bump,
        has_one = player @ VaultError::NotOwner
    )]
    pub run: Box<Account<'info, Run>>,
    /// CHECK: price feed, address-checked inside `read_price`
    pub feed: UncheckedAccount<'info>,
}

/// ER lockdown: no wallet popup. The session can mark the dead run at any
/// time; after `run.deadline` any signer can, so an abandoned run still closes.
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct LockdownCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [RUN_SEED, run.player.as_ref(), nonce.to_le_bytes().as_ref()],
        bump = run.bump
    )]
    pub run: Box<Account<'info, Run>>,
}

/// ER commit: the `#[commit]` macro appends `magic_program` and
/// `magic_context`. No state is written here besides the commit itself.
#[commit]
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct CommitRunCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [RUN_SEED, run.player.as_ref(), nonce.to_le_bytes().as_ref()],
        bump = run.bump
    )]
    pub run: Box<Account<'info, Run>>,
}

/// BASE settlement. Anyone can crank a finished run (cranker pays the fee and
/// the progress rent); the payout always goes to `run.player`, and the run PDA
/// seeds bind `player` to the run. `close = player` makes the run single-use.
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct Settle<'info> {
    #[account(mut)]
    pub cranker: Signer<'info>,
    /// CHECK: the run's owner; seed-derived to the run PDA below, receives payout
    #[account(mut)]
    pub player: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [RUN_SEED, player.key().as_ref(), nonce.to_le_bytes().as_ref()],
        bump = run.bump,
        close = player
    )]
    pub run: Box<Account<'info, Run>>,
    /// CHECK: house PDA, signed by seeds
    #[account(mut, seeds = [HOUSE_SEED], bump)]
    pub house: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = cranker,
        space = PROGRESS_SPACE,
        seeds = [PROGRESS_SEED, player.key().as_ref()],
        bump
    )]
    pub progress: Box<Account<'info, PlayerProgress>>,
    pub system_program: Program<'info, System>,
}
