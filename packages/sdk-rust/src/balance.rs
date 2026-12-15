use std::collections::HashMap;
use std::fmt;
use std::time::Duration;

use alloy_primitives::{Address, U256};
use r402_evm::chain::Eip155ChainReference;
use r402_evm::usdc_evm_deployment;
use r402_svm::chain::SolanaChainReference;
use r402_svm::usdc_solana_deployment;
use serde_json::{Value, json};
use solana_pubkey::Pubkey;

use crate::{Error, SolanaCluster};

/// An exact amount in the token's smallest unit.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Balance {
    /// `USDC` or `SOL`.
    pub token: &'static str,
    /// Network name, as passed to [`balances`].
    pub network: String,
    /// Amount in the smallest unit.
    pub amount: U256,
    /// Decimal places.
    pub decimals: u8,
}

impl fmt::Display for Balance {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let places = usize::from(self.decimals);
        let digits = format!("{:0>width$}", self.amount.to_string(), width = places + 1);
        let (whole, part) = digits.split_at(digits.len() - places);
        let part = part.trim_end_matches('0');
        let dot = if part.is_empty() { "" } else { "." };
        write!(f, "{whole}{dot}{part} {} ({})", self.token, self.network)
    }
}

enum Chain {
    Evm(u64, &'static str),
    Solana(SolanaCluster),
}

fn chain(network: &str) -> Result<Chain, Error> {
    Ok(match network {
        "base" => Chain::Evm(8453, "https://mainnet.base.org"),
        "base-sepolia" => Chain::Evm(84532, "https://sepolia.base.org"),
        "ethereum" => Chain::Evm(1, "https://ethereum-rpc.publicnode.com"),
        "arbitrum" => Chain::Evm(42161, "https://arb1.arbitrum.io/rpc"),
        "polygon" => Chain::Evm(137, "https://polygon-bor-rpc.publicnode.com"),
        "solana" => Chain::Solana(SolanaCluster::Mainnet),
        "solana-devnet" => Chain::Solana(SolanaCluster::Devnet),
        other => return Err(Error::Network(other.to_owned())),
    })
}

/// Reads USDC on each network for an address, plus SOL on Solana networks.
///
/// Networks: `base`, `base-sepolia`, `ethereum`, `arbitrum`, `polygon`, `solana`, `solana-devnet`.
/// `rpc_urls` overrides the public endpoints by network name.
///
/// # Errors
///
/// When any network cannot be read, so a failed read is never mistaken for zero.
pub async fn balances(
    address: &str,
    networks: &[&str],
    rpc_urls: &HashMap<String, String>,
) -> Result<Vec<Balance>, Error> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| Error::Rpc {
            method: "connect",
            reason: e.to_string(),
        })?;
    let mut found = Vec::new();
    for &network in networks {
        let invalid = || Error::Address {
            network: network.to_owned(),
            address: address.to_owned(),
        };
        let custom = rpc_urls.get(network).map(String::as_str);
        match chain(network)? {
            Chain::Evm(id, url) => {
                let owner: Address = address.parse().map_err(|_| invalid())?;
                let usdc = usdc_evm_deployment(Eip155ChainReference::new(id))
                    .ok_or_else(|| Error::Network(network.to_owned()))?;
                let data = format!("0x70a08231{:0>64}", hex::encode(owner));
                let params = json!([{ "to": usdc.address, "data": data }, "latest"]);
                let result = call(&http, custom.unwrap_or(url), "eth_call", params).await?;
                let word = result.as_str().filter(|text| text.len() == 66);
                let amount = word
                    .and_then(|text| U256::from_str_radix(text.trim_start_matches("0x"), 16).ok())
                    .ok_or_else(|| unreadable("eth_call", &result))?;
                found.push(Balance {
                    token: "USDC",
                    network: network.to_owned(),
                    amount,
                    decimals: usdc.decimals,
                });
            }
            Chain::Solana(cluster) => {
                address.parse::<Pubkey>().map_err(|_| invalid())?;
                let reference = match cluster {
                    SolanaCluster::Mainnet => SolanaChainReference::SOLANA,
                    SolanaCluster::Devnet => SolanaChainReference::SOLANA_DEVNET,
                };
                let usdc = usdc_solana_deployment(&reference)
                    .ok_or_else(|| Error::Network(network.to_owned()))?;
                let url = custom.unwrap_or_else(|| cluster.rpc());

                let sol = call(&http, url, "getBalance", json!([address])).await?;
                let lamports = sol["value"]
                    .as_u64()
                    .ok_or_else(|| unreadable("getBalance", &sol))?;

                let params = json!([address, { "mint": usdc.address.to_string() }, { "encoding": "jsonParsed" }]);
                let result = call(&http, url, "getTokenAccountsByOwner", params).await?;
                let accounts = result["value"]
                    .as_array()
                    .ok_or_else(|| unreadable("getTokenAccountsByOwner", &result))?;
                let mut total = U256::ZERO;
                for account in accounts {
                    let amount =
                        account["account"]["data"]["parsed"]["info"]["tokenAmount"]["amount"]
                            .as_str();
                    total += amount
                        .and_then(|text| text.parse::<u64>().ok())
                        .map(U256::from)
                        .ok_or_else(|| unreadable("getTokenAccountsByOwner", account))?;
                }
                let network = network.to_owned();
                found.push(Balance {
                    token: "SOL",
                    network: network.clone(),
                    amount: U256::from(lamports),
                    decimals: 9,
                });
                found.push(Balance {
                    token: "USDC",
                    network,
                    amount: total,
                    decimals: usdc.decimals,
                });
            }
        }
    }
    Ok(found)
}

fn unreadable(method: &'static str, value: &Value) -> Error {
    Error::Rpc {
        method,
        reason: format!("unexpected answer {value}"),
    }
}

async fn call(
    http: &reqwest::Client,
    url: &str,
    method: &'static str,
    params: Value,
) -> Result<Value, Error> {
    let failed = |e: reqwest::Error| Error::Rpc {
        method,
        reason: e.without_url().to_string(),
    };
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
    let response = http.post(url).json(&body).send().await.map_err(failed)?;
    let mut reply: Value = response
        .error_for_status()
        .map_err(failed)?
        .json()
        .await
        .map_err(failed)?;
    if let Some(error) = reply.get("error").filter(|error| !error.is_null()) {
        return Err(Error::Rpc {
            method,
            reason: error.to_string(),
        });
    }
    match reply["result"].take() {
        Value::Null => Err(Error::Rpc {
            method,
            reason: "no result".to_owned(),
        }),
        result => Ok(result),
    }
}
