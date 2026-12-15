use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::VaultError;

/// Everything the program needs to know about a vault. The client mirrors this
/// table so the name, art and copy stay off chain.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct VaultParams {
    pub feed: Pubkey,
    pub duration_secs: i64,
    pub trade_cost_secs: i64,
    pub hold_drain_secs: i64,
    pub max_leverage: u8,
    pub modifiers: u8,
    pub start_bankroll: u64,
    pub entry_fee: u64,
    pub payout_cap_bps: u16,
    pub clear_bps: u16,
}

#[account]
pub struct VaultConfig {
    pub authority: Pubkey,
    /// Campaign position: 0 is the tutorial, the highest id is the boss.
    pub id: u8,
    /// Pyth Lazer feed account for the vault's asset.
    pub feed: Pubkey,
    pub duration_secs: i64,
    /// Seconds burnt from the clock by every order (open and close).
    pub trade_cost_secs: i64,
    /// Extra seconds burnt per second held while a position is open.
    pub hold_drain_secs: i64,
    pub max_leverage: u8,
    pub modifiers: u8,
    pub start_bankroll: u64,
    pub entry_fee: u64,
    pub payout_cap_bps: u16,
    pub clear_bps: u16,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum RunStatus {
    #[default]
    Open,
    Extracted,
    Locked,
}

/// A single solo run. Created on the base layer, delegated to the ER, mutated
/// there for its whole life, and committed only when the player extracts (or
/// the vault locks). Nothing here is durable until `settle` on base.
#[account]
pub struct Run {
    pub player: Pubkey,
    pub vault: Pubkey,
    /// Trade signer. It can open/close/lockdown but never receives the payout.
    pub session: Pubkey,
    pub feed: Pubkey,
    pub start_ts: i64,
    /// Absolute unix ts when the vault locks. Every order pulls it closer.
    pub deadline: i64,
    pub entry_ts: i64,
    pub bankroll: u64,
    pub entry_fee: u64,
    pub realized: i64,
    pub notional: u64,
    pub entry_price: u64,
    pub equity_at_end: i64,
    pub trade_cost_secs: i64,
    pub hold_drain_secs: i64,
    pub max_leverage: u8,
    pub modifiers: u8,
    /// 0 = flat, 1 = long, -1 = short
    pub side: i8,
    pub status: RunStatus,
    pub trades: u8,
    pub vault_id: u8,
    pub payout_cap_bps: u16,
    pub clear_bps: u16,
    pub bump: u8,
}

impl Run {
    /// Bankroll + realised pnl, floored at zero. Unrealised is only relevant
    /// while a position is open; callers that need it use `equity_at`.
    pub fn equity_now(&self) -> i128 {
        (self.bankroll as i128 + self.realized as i128).max(0)
    }

    /// Equity marked at `price`, floored at zero.
    pub fn equity_at(&self, price: u64) -> Result<i128> {
        let mut equity = self.bankroll as i128 + self.realized as i128;
        if self.side != 0 && self.entry_price > 0 {
            equity += position_pnl(self.side, self.notional, self.entry_price, price)?;
        }
        Ok(equity.max(0))
    }

    /// Burn `secs` from the clock. A trade can push the deadline into the past;
    /// that is the point: the vault locks on the next read.
    pub fn burn(&mut self, secs: i64) -> Result<()> {
        self.deadline = self
            .deadline
            .checked_sub(secs)
            .ok_or(VaultError::MathOverflow)?;
        Ok(())
    }

    pub fn close_at(&mut self, price: u64) -> Result<i128> {
        if self.side == 0 {
            return Ok(self.equity_now());
        }
        let pnl = position_pnl(self.side, self.notional, self.entry_price, price)?;
        let realized = (self.realized as i128)
            .checked_add(pnl)
            .ok_or(VaultError::MathOverflow)?;
        let floor = -(self.bankroll as i128);
        self.realized = realized.max(floor).min(i64::MAX as i128) as i64;
        self.side = 0;
        self.notional = 0;
        self.entry_price = 0;
        Ok(self.equity_now())
    }
}

/// What the player keeps between runs: which vaults they cleared and their
/// best equity in each one. Lives on the base layer.
#[account]
pub struct PlayerProgress {
    pub player: Pubkey,
    /// Bit `i` set means vault `i` was extracted at or above its clear ratio.
    pub cleared: u16,
    pub best: [u64; MAX_VAULTS],
    pub runs: u16,
    pub bump: u8,
}

/// PnL of an open position, fixed-point, signed by side.
pub fn position_pnl(side: i8, notional: u64, entry: u64, now: u64) -> Result<i128> {
    require!(entry > 0, VaultError::BadPrice);
    let diff = now as i128 - entry as i128;
    let raw = (notional as i128)
        .checked_mul(diff)
        .ok_or(VaultError::MathOverflow)?
        / entry as i128;
    Ok(if side > 0 { raw } else { -raw })
}

/// Read and validate a MagicBlock price feed account.
///
/// Identity is enforced by address (`expected` is the feed recorded in the run),
/// freshness by the upstream publish timestamp. The exponent is normalised to 1e9
/// regardless of its sign, because the on-chain field carries the magnitude of
/// decimals while the published feed list carries the signed exponent.
pub fn read_price(feed: &AccountInfo, expected: &Pubkey, now: i64) -> Result<u64> {
    require_keys_eq!(feed.key(), *expected, VaultError::WrongFeed);

    let data = feed.try_borrow_data()?;
    require!(data.len() >= MIN_FEED_LEN, VaultError::BadFeedData);

    let raw = i64::from_le_bytes(
        data[PRICE_OFFSET..PRICE_OFFSET + 8]
            .try_into()
            .map_err(|_| VaultError::BadFeedData)?,
    );
    let exponent = i32::from_le_bytes(
        data[EXPONENT_OFFSET..EXPONENT_OFFSET + 4]
            .try_into()
            .map_err(|_| VaultError::BadFeedData)?,
    );
    let publish_time = i64::from_le_bytes(
        data[PUBLISH_TIME_OFFSET..PUBLISH_TIME_OFFSET + 8]
            .try_into()
            .map_err(|_| VaultError::BadFeedData)?,
    );

    require!(raw > 0, VaultError::BadPrice);
    require!(publish_time > 0, VaultError::StalePrice);
    require!(
        now.saturating_sub(publish_time) <= MAX_PRICE_AGE_SECS,
        VaultError::StalePrice
    );

    normalize(raw, exponent)
}

fn pow10(n: u32) -> i128 {
    let mut out: i128 = 1;
    let mut i = 0;
    while i < n {
        out *= 10;
        i += 1;
    }
    out
}

/// Scale a raw integer price to 1e9 fixed point.
fn normalize(raw: i64, exponent: i32) -> Result<u64> {
    let mag = exponent.unsigned_abs();
    let v = raw as i128;
    let scaled = if mag <= 9 {
        v.checked_mul(pow10(9 - mag))
            .ok_or(VaultError::MathOverflow)?
    } else {
        v / pow10(mag - 9)
    };
    require!(scaled > 0 && scaled <= u64::MAX as i128, VaultError::BadPrice);
    debug_assert_eq!(FIXED, 1_000_000_000);
    Ok(scaled as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_sol_price_with_negative_exponent() {
        // 74.13526414 USD with -8 exponent
        assert_eq!(normalize(7_413_526_414, -8).unwrap(), 74_135_264_140);
    }

    #[test]
    fn normalizes_sol_price_with_magnitude_exponent() {
        assert_eq!(normalize(7_413_526_414, 8).unwrap(), 74_135_264_140);
    }

    #[test]
    fn rejects_non_positive_price() {
        assert!(normalize(0, -8).is_err());
        assert!(normalize(-1, -8).is_err());
    }

    #[test]
    fn pnl_is_symmetric() {
        let long = position_pnl(1, 1_000_000_000, 100_000_000_000, 110_000_000_000).unwrap();
        let short = position_pnl(-1, 1_000_000_000, 100_000_000_000, 110_000_000_000).unwrap();
        assert_eq!(long, 100_000_000);
        assert_eq!(short, -100_000_000);
    }

    fn run_with(bankroll: u64, realized: i64) -> Run {
        Run {
            player: Pubkey::default(),
            vault: Pubkey::default(),
            session: Pubkey::default(),
            feed: Pubkey::default(),
            start_ts: 0,
            deadline: 100,
            entry_ts: 0,
            bankroll,
            entry_fee: 10_000_000,
            realized,
            notional: 0,
            entry_price: 0,
            equity_at_end: 0,
            trade_cost_secs: 5,
            hold_drain_secs: 0,
            max_leverage: 5,
            modifiers: 0,
            side: 0,
            status: RunStatus::Open,
            trades: 0,
            vault_id: 0,
            payout_cap_bps: 30_000,
            clear_bps: 10_500,
            bump: 0,
        }
    }

    #[test]
    fn equity_floors_at_zero() {
        let r = run_with(1_000 * FIXED, -(1_000 * FIXED as i64));
        assert_eq!(r.equity_now(), 0);
    }

    #[test]
    fn burn_pulls_the_deadline_closer() {
        let mut r = run_with(1_000 * FIXED, 0);
        r.burn(30).unwrap();
        assert_eq!(r.deadline, 70);
    }

    #[test]
    fn close_clamps_losses_to_the_bankroll() {
        let mut r = run_with(1_000 * FIXED, 0);
        r.side = 1;
        r.notional = 10_000 * FIXED;
        r.entry_price = 100 * FIXED;
        // price goes to zero-ish: loss is far beyond the bankroll
        let equity = r.close_at(1).unwrap();
        assert_eq!(equity, 0);
        assert_eq!(r.side, 0);
    }

    #[test]
    fn close_marks_a_ten_percent_gain() {
        let mut r = run_with(1_000 * FIXED, 0);
        r.side = 1;
        r.notional = 2_000 * FIXED;
        r.entry_price = 100 * FIXED;
        let equity = r.close_at(105 * FIXED).unwrap();
        // 2,000 * 5% = +100 credits
        assert_eq!(equity, 1_100 * FIXED as i128);
    }
}
