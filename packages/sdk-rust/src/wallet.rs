use std::fmt;
use std::sync::Arc;

use alloy_primitives::B256;
use alloy_signer_local::PrivateKeySigner;
use solana_keypair::Keypair;
use solana_signer::Signer;

use crate::Error;

/// An EVM key, a Solana key, or both. Debug output shows addresses only.
#[derive(Clone)]
pub struct Wallet {
    pub(crate) evm: Option<Arc<PrivateKeySigner>>,
    pub(crate) solana: Option<Arc<Keypair>>,
}

/// Private keys from [`Wallet::export_keys`]. There is no Debug, so they are not printed by accident.
#[non_exhaustive]
pub struct ExportedKeys {
    /// `0x`-prefixed hex.
    pub evm: Option<String>,
    /// Base58 64-byte secret key.
    pub solana: Option<String>,
}

impl Wallet {
    /// Creates a new EVM and Solana wallet. Call [`Wallet::export_keys`] to save it.
    #[must_use]
    pub fn generate() -> Self {
        Self {
            evm: Some(Arc::new(PrivateKeySigner::random())),
            solana: Some(Arc::new(Keypair::new())),
        }
    }

    /// Builds a wallet from keys you already hold.
    ///
    /// The Solana key can be base58, a 64-byte secret key in hex, or a 32-byte seed in hex.
    ///
    /// # Errors
    ///
    /// When both keys are missing, or one cannot be read.
    pub fn from_keys(evm: Option<&str>, solana: Option<&str>) -> Result<Self, Error> {
        if evm.is_none() && solana.is_none() {
            return Err(Error::NoKeys);
        }
        let evm = evm
            .map(|key| {
                key.parse::<PrivateKeySigner>()
                    .map(Arc::new)
                    .map_err(|_| Error::EvmKey)
            })
            .transpose()?;
        let solana = solana
            .map(|key| parse_solana(key).map(Arc::new))
            .transpose()?;
        Ok(Self { evm, solana })
    }

    /// Checksummed EVM address, when the wallet has an EVM key.
    #[must_use]
    pub fn evm_address(&self) -> Option<String> {
        self.evm
            .as_ref()
            .map(|signer| signer.address().to_checksum(None))
    }

    /// Base58 Solana address, when the wallet has a Solana key.
    #[must_use]
    pub fn solana_address(&self) -> Option<String> {
        self.solana
            .as_ref()
            .map(|keypair| keypair.pubkey().to_string())
    }

    /// The private keys, for storage.
    #[must_use]
    pub fn export_keys(&self) -> ExportedKeys {
        ExportedKeys {
            evm: self
                .evm
                .as_ref()
                .map(|signer| B256::from(signer.to_bytes()).to_string()),
            solana: self
                .solana
                .as_ref()
                .map(|keypair| bs58::encode(keypair.to_bytes()).into_string()),
        }
    }
}

impl fmt::Debug for Wallet {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Wallet")
            .field("evm", &self.evm_address())
            .field("solana", &self.solana_address())
            .finish()
    }
}

fn parse_solana(key: &str) -> Result<Keypair, Error> {
    let bytes = hex::decode(key.strip_prefix("0x").unwrap_or(key))
        .or_else(|_| bs58::decode(key).into_vec())
        .map_err(|_| Error::SolanaKey)?;
    match bytes.len() {
        32 => {
            let seed: [u8; 32] = bytes.try_into().map_err(|_| Error::SolanaKey)?;
            Ok(Keypair::new_from_array(seed))
        }
        // Checks that the public half matches, so a corrupted key cannot sign for another address.
        64 => Keypair::try_from(bytes.as_slice()).map_err(|_| Error::SolanaKey),
        _ => Err(Error::SolanaKey),
    }
}
