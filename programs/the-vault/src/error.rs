use anchor_lang::prelude::*;

#[error_code]
pub enum VaultError {
    #[msg("Invalid parameter")]
    InvalidParam,
    #[msg("Vault id out of range")]
    BadVaultId,
    #[msg("Run is not open")]
    RunNotOpen,
    #[msg("The vault is locked")]
    Locked,
    #[msg("A position is already open")]
    PositionOpen,
    #[msg("No open position")]
    NoPosition,
    #[msg("Side must be 1 or -1")]
    InvalidSide,
    #[msg("Leverage out of range for this vault")]
    InvalidLeverage,
    #[msg("Price feed does not match the run")]
    WrongFeed,
    #[msg("Malformed price feed")]
    BadFeedData,
    #[msg("Bad price")]
    BadPrice,
    #[msg("Stale price")]
    StalePrice,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Wrong session signer")]
    WrongSession,
    #[msg("The house cannot cover the payout")]
    HouseUnderfunded,
    #[msg("Only the run owner can do that")]
    NotOwner,
    #[msg("Run already extracted")]
    AlreadySettled,
    #[msg("Only the deployment authority can do that")]
    Unauthorized,
}
