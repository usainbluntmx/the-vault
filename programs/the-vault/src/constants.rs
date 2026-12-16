use anchor_lang::prelude::*;

/// Seed prefixes
pub const VAULT_SEED: &[u8] = b"vault";
pub const RUN_SEED: &[u8] = b"run";
pub const PROGRESS_SEED: &[u8] = b"progress";
pub const HOUSE_SEED: &[u8] = b"house";

/// Fixed-point scale for prices, notional, bankroll and pnl. 1e9 == 1.0
pub const FIXED: u64 = 1_000_000_000;

/// A campaign is a fixed list of vault ids. The config lives on chain; the
/// name, art and copy live in the client.
pub const MAX_VAULTS: usize = 8;

/// Leverage is 1..=MAX_LEVERAGE
pub const MAX_LEVERAGE: u8 = 20;

/// Vault modifiers. Data, not code: a new combination is a new row.
/// HIDDEN_LOOT: the HUD does not render equity, only the price.
/// HOLD_DRAIN: every second with an open position also burns clock.
pub const M_HIDDEN_LOOT: u8 = 1 << 0;
pub const M_HOLD_DRAIN: u8 = 1 << 1;
/// CUSTOM: the player picks leverage, entry fee and clock length at start_run_custom.
pub const M_CUSTOM: u8 = 1 << 2;

/// Maximum accepted age of an oracle update, in seconds.
pub const MAX_PRICE_AGE_SECS: i64 = 120;

/// Oracle price feed account layout (PriceUpdateV3, Borsh):
///   0..8    discriminator
///   8..40   write_authority
///   40..41  verification_level
///   41..73  price_message.feed_id
///   73..81  price_message.price        (i64 LE)
///   81..89  price_message.conf         (u64 LE)
///   89..93  price_message.exponent     (i32 LE, magnitude of decimals)
///   93..101 price_message.publish_time (i64 LE, unix seconds)
pub const PRICE_OFFSET: usize = 73;
pub const EXPONENT_OFFSET: usize = 89;
pub const PUBLISH_TIME_OFFSET: usize = 93;
pub const MIN_FEED_LEN: usize = 101;

/// Account sizes (discriminator included).
/// VaultConfig: 8 + 32 + 1 + 32 + 8*3 + 1*2 + 8*2 + 2*2 + 1
pub const VAULT_SPACE: usize = 120;
/// Run: 8 + 32*4 + 8*10 + 1*7 + 2*2 = 227, rounded up.
pub const RUN_SPACE: usize = 248;
/// PlayerProgress: 8 + 32 + 2 + 8*8 + 2 + 1
pub const PROGRESS_SPACE: usize = 112;

/// Lamports handed to the session keypair so it can be the fee payer inside
/// the rollup. ER transactions are free; this only covers the base account.
pub const SESSION_FUNDING: u64 = 2_000_000;

/// Bounds for a CUSTOM vault run. Keeps the house's worst-case payout bounded:
/// 50_000_000 lamports entry * 2x cap = 0.10 SOL, plus the one-time clear bonus.
pub const CUSTOM_MIN_DURATION_SECS: i64 = 30;
pub const CUSTOM_MAX_DURATION_SECS: i64 = 180;
pub const CUSTOM_MIN_ENTRY: u64 = 10_000_000;
pub const CUSTOM_MAX_ENTRY: u64 = 50_000_000;

/// First clear of a vault pays `entry_fee * CLEAR_BONUS_MULT` on top of the
/// normal payout, once per vault per player, funded by the house.
pub const CLEAR_BONUS_MULT: u64 = 2;

/// Hard bounds for vault parameters.
pub const MIN_DURATION_SECS: i64 = 15;
pub const MAX_DURATION_SECS: i64 = 900;
pub const MAX_ENTRY_FEE: u64 = 1_000_000_000; // 1 SOL
pub const MAX_PAYOUT_CAP_BPS: u16 = 50_000;
pub const MIN_CLEAR_BPS: u16 = 10_000;
pub const MAX_CLEAR_BPS: u16 = 20_000;
