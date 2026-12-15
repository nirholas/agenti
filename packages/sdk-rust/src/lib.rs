//! Give a Rust agent a wallet that can pay x402 APIs in USDC, on EVM chains and on Solana.
//!
//! The protocol work and signing come from the [`r402`](https://docs.rs/r402) crates. This crate
//! adds key parsing, a spending limit in atomic units that is checked before anything is signed,
//! balances, and facilitator verification.
//!
//! ```no_run
//! # async fn run() -> Result<(), Box<dyn std::error::Error>> {
//! use agenti::{ClientOptions, Wallet, client, receipt};
//!
//! let wallet = Wallet::from_keys(Some(&std::env::var("EVM_PRIVATE_KEY")?), None)?;
//! let http = client(&wallet, ClientOptions {
//!     max_amount: Some(100_000), // never more than 0.10 USDC per request
//!     ..Default::default()
//! })?;
//! let response = http.get("https://api.example.com/report").send().await?;
//! println!("{:?}", receipt(&response)?);
//! # Ok(())
//! # }
//! ```

#![forbid(unsafe_code)]

mod balance;
mod pay;
mod verify;
mod wallet;

pub use balance::{Balance, balances};
pub use pay::{ClientOptions, SolanaCluster, client, receipt};
pub use r402_protocol::payment::{SettleResponse, VerifyResponse};
pub use verify::verify;
pub use wallet::{ExportedKeys, Wallet};

/// Everything that can go wrong outside a paid request. Payment failures during a request come
/// back from `reqwest_middleware` with an `r402_protocol::ClientError` inside.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum Error {
    /// The wallet has no key to use.
    #[error("pass an EVM private key, a Solana private key, or both")]
    NoKeys,
    /// An EVM key could not be read. The message never repeats the key.
    #[error("not a valid EVM private key (expected 32 bytes as hex)")]
    EvmKey,
    /// A Solana key could not be read. The message never repeats the key.
    #[error("not a valid Solana private key (expected 32 or 64 bytes as hex, or base58)")]
    SolanaKey,
    /// An address does not belong to the network it was used with.
    #[error("not a valid address for {network}: {address}")]
    Address {
        /// Network the address was used with.
        network: String,
        /// The rejected address.
        address: String,
    },
    /// The network name is not one [`balances`] knows.
    #[error("unknown network \"{0}\"")]
    Network(String),
    /// A chain could not be read. Never reported as a zero balance.
    #[error("{method} failed: {reason}")]
    Rpc {
        /// JSON-RPC method.
        method: &'static str,
        /// What went wrong.
        reason: String,
    },
    /// A payment receipt header was present but unreadable.
    #[error("unreadable payment receipt: {0}")]
    Receipt(String),
    /// The facilitator could not be reached or answered with something unexpected.
    #[error("facilitator: {0}")]
    Facilitator(String),
}

/// Compiles the README examples as part of `cargo test`.
#[cfg(doctest)]
#[doc = include_str!("../README.md")]
struct ReadmeExamples;
