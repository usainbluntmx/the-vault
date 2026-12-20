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

/// Vaults can only be created/retuned by the deployment authority. Anyone
/// else creating a vault with a feed they control could mint loot at will.
pub const ADMIN: Pubkey = pubkey!("Dj9VvhrDUMtumbkiY9dZPZQczmJHAwDvrdLY6kHoUDNS");

/// Faucet wallet: receives the house's net losses (`sweep_house`) and funds
/// new accounts off-chain. Pinned so a sweep can never be sent elsewhere.
pub const FAUCET: Pubkey = pubkey!("4GJEpywsWJm98jzaoKKViZxuXyLZMNxkhYmhemyGvdhB");

/// Known Pyth Lazer feeds on devnet (SOL, BTC, ETH). A vault may only point at
/// one of these; a custom feed that the attacker can rewrite is a free mint.
pub const FEED_SOL: Pubkey = pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
pub const FEED_BTC: Pubkey = pubkey!("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr");
pub const FEED_ETH: Pubkey = pubkey!("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG");

pub fn is_allowed_feed(feed: &Pubkey) -> bool {
    *feed == FEED_SOL || *feed == FEED_BTC || *feed == FEED_ETH
}

/// Leverage is 1..=MAX_LEVERAGE
pub const MAX_LEVERAGE: u8 = 250;

/// Vault modifiers. Data, not code: a new combination is a new row.
/// HIDDEN_LOOT: the HUD does not render equity, only the price.
/// HOLD_DRAIN: every second with an open position also burns clock.
pub const M_HIDDEN_LOOT: u8 = 1 << 0;
pub const M_HOLD_DRAIN: u8 = 1 << 1;
/// CUSTOM: the player picks leverage, entry fee and clock length at start_run_custom.
pub const M_CUSTOM: u8 = 1 << 2;
/// PRIVATE: the run is delegated to the Private Ephemeral Rollup (TEE) and its
/// EphemeralPermission makes it readable only by its members.
pub const M_PRIVATE: u8 = 1 << 3;

/// MagicBlock TEE validator (same identity on devnet and mainnet).
pub const TEE_VALIDATOR: Pubkey = pubkey!("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");

/// Members of a private run's EphemeralPermission: the session key (trades and
/// reads from the browser), the player (owner) and the pinned faucet wallet
/// (operator recovery, so an abandoned private run can still be locked down).
pub const PERMISSION_MEMBERS: usize = 3;

/// Maximum accepted age of an oracle update, in seconds. The oracle pushes
/// every 50-200 ms inside the ER, so a 10 s window already means "the pusher
/// stopped"; a wider one would let a bot trade on a stale price.
/// The oracle refreshes every 50–200 ms; at 250× a 10 s stale price is ±7 %
/// of the stake, so only accept a price this fresh.
pub const MAX_PRICE_AGE_SECS: i64 = 3;

/// MagicBlock oracle program that owns every whitelisted feed account.
pub const ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");

/// All whitelisted feeds publish with exponent -8. The exponent field inside
/// the account always reports +8 per MagicBlock docs, so the real scale is
/// fixed here instead of read from the account.
pub const PRICE_EXPONENT: i32 = -8;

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
