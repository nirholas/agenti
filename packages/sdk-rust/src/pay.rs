use std::sync::Arc;

use r402_client::{
    AllowedAssets, MaxAmountPerPayment, MaxAmountPolicy, NetworkPolicy, PreferChain, SpendControls,
};
use r402_evm::Eip155ExactClient;
use r402_http::{WithPayments, X402Client};
use r402_protocol::ChainIdPattern;
use r402_protocol::payment::SettleResponse;
use r402_svm::SolanaExactClient;
use reqwest_middleware::ClientWithMiddleware;
use solana_client::nonblocking::rpc_client::RpcClient;

use crate::{Error, Wallet};

/// The Solana cluster payments are made on. The RPC endpoint must belong to it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum SolanaCluster {
    /// Mainnet.
    #[default]
    Mainnet,
    /// Devnet.
    Devnet,
}

impl SolanaCluster {
    const fn caip2(self) -> &'static str {
        match self {
            Self::Mainnet => "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
            Self::Devnet => "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
        }
    }

    pub(crate) const fn rpc(self) -> &'static str {
        match self {
            Self::Mainnet => "https://api.mainnet-beta.solana.com",
            Self::Devnet => "https://api.devnet.solana.com",
        }
    }
}

/// How [`client`] may spend. The default pays at most $1 per request in a known stablecoin.
#[derive(Debug, Clone, Default)]
pub struct ClientOptions {
    /// Most one request may cost, in the asset's smallest unit (1000000 = 1 USDC). Replaces the
    /// $1 default when set.
    pub max_amount: Option<u128>,
    /// Networks to choose first when a server offers several: `solana:*`, `eip155:8453`.
    pub prefer_networks: Vec<ChainIdPattern>,
    /// Cluster for Solana payments.
    pub solana_cluster: SolanaCluster,
    /// RPC for Solana payments. Defaults to the cluster's public endpoint.
    pub solana_rpc_url: Option<String>,
    /// HTTP client to pay with. Defaults to `reqwest::Client::new()`.
    pub http: Option<reqwest::Client>,
}

/// An HTTP client that pays x402 challenges from the wallet.
///
/// Each request is paid at most once, and a second 402 comes back as the response. When every
/// option costs more than `max_amount` the request fails with `ClientError::NoMatchingPaymentOption`
/// and nothing is signed. A request whose body is a stream cannot be repeated, so its 402 is
/// returned unpaid.
///
/// # Errors
///
/// When the wallet has no keys.
///
/// # Panics
///
/// Never: the built-in network patterns are constants covered by the tests.
pub fn client(wallet: &Wallet, options: ClientOptions) -> Result<ClientWithMiddleware, Error> {
    if wallet.evm.is_none() && wallet.solana.is_none() {
        return Err(Error::NoKeys);
    }
    let cluster = options.solana_cluster;
    let pattern = |text: &str| {
        text.parse::<ChainIdPattern>()
            .expect("built-in network pattern")
    };

    let mut x402 = X402Client::new().with_selector(PreferChain::new(options.prefer_networks));
    if let Some(signer) = &wallet.evm {
        x402 = x402.register(Eip155ExactClient::new(Arc::clone(signer)));
    }
    if let Some(keypair) = &wallet.solana {
        let url = options
            .solana_rpc_url
            .unwrap_or_else(|| cluster.rpc().to_owned());
        x402 = x402.register(SolanaExactClient::new(
            Arc::clone(keypair),
            Arc::new(RpcClient::new(url)),
        ));
    }
    // The Solana signer is tied to one RPC endpoint, so options on other clusters are dropped.
    x402 = x402.with_policy(NetworkPolicy::new(vec![
        pattern("eip155:*"),
        pattern(cluster.caip2()),
    ]));
    if let Some(max) = options.max_amount {
        x402 = x402
            .with_spend_controls(SpendControls {
                max_amount_per_payment: MaxAmountPerPayment::Disabled,
                allowed_assets: AllowedAssets::DefaultOnly,
            })
            .with_policy(MaxAmountPolicy(max));
    }
    Ok(options.http.unwrap_or_default().with_payments(x402))
}

/// The settlement the server reported for a paid response, or `None` when it sent none.
///
/// # Errors
///
/// When the receipt header is present but unreadable.
pub fn receipt(response: &reqwest::Response) -> Result<Option<SettleResponse>, Error> {
    use r402_protocol::Base64Bytes;

    let Some(header) = response.headers().get(r402_http::headers::PAYMENT_RESPONSE) else {
        return Ok(None);
    };
    let bytes = Base64Bytes::from(header.as_bytes())
        .decode()
        .map_err(|e| Error::Receipt(e.to_string()))?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| Error::Receipt(e.to_string()))
}
