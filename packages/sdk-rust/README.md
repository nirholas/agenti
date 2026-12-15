# agenti for Rust

Give a Rust agent a wallet that can pay x402 APIs in USDC, on EVM chains and on Solana.

This is a thin layer over the [`r402`](https://github.com/qntx/r402) crates, which do the protocol
work and the signing. agenti adds key parsing, a spending limit in atomic units that is checked
before anything is signed, balances, and facilitator verification.

## Install

The crate is not on crates.io yet. Use it from git:

```toml
[dependencies]
agenti = { git = "https://github.com/nirholas/agenti" }
```

Rust 1.95 or newer.

## Pay for a request

```rust,no_run
use agenti::{ClientOptions, Wallet, client, receipt};

async fn report() -> Result<String, Box<dyn std::error::Error>> {
    let key = std::env::var("EVM_PRIVATE_KEY")?;
    let wallet = Wallet::from_keys(Some(&key), None)?;
    let http = client(&wallet, ClientOptions {
        max_amount: Some(100_000), // never more than 0.10 USDC per request
        ..Default::default()
    })?;
    let response = http.get("https://api.example.com/report").send().await?;
    if let Some(settled) = receipt(&response)? {
        println!("{settled:?}");
    }
    Ok(response.text().await?)
}
```

`client` returns a `reqwest` client with the payment step added. Without `max_amount` the limit is $1
per request. Only the stablecoins `r402` knows can be paid. When every option costs too much, the
request fails with `ClientError::NoMatchingPaymentOption` and nothing is signed. Each request is paid
at most once, and a second 402 comes back as the response. The limit applies to each request, not to
a total: keep your own running budget.

## Solana

Give `Wallet::from_keys` a Solana key (base58, or hex of 32 or 64 bytes). Payments are made on one
cluster, mainnet unless you set `solana_cluster`, and `solana_rpc_url` must belong to that cluster.
The server has to name a facilitator fee payer, as the x402 `exact` scheme requires. Before signing,
the RPC simulates the transfer to size its compute budget.

## Balances

```rust,no_run
async fn show(address: &str) -> Result<(), agenti::Error> {
    for balance in agenti::balances(address, &["base", "arbitrum"], &Default::default()).await? {
        println!("{balance}"); // 1.5 USDC (base)
    }
    Ok(())
}
```

Amounts are exact integers (`U256`). A network that cannot be read is an error, never a zero. The
default RPC endpoints are public and rate limited, so pass your own for real use.

## Limits

- x402 version 2 only. Servers that still speak version 1 work with the TypeScript, Python and Go SDKs.
- Dependencies are large (alloy and the Solana client), so the first build takes several minutes.
