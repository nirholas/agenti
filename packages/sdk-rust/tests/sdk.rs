//! Runs the SDK against local HTTP servers: a seller that checks real signatures, and a JSON-RPC stub.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use agenti::{ClientOptions, Error, VerifyResponse, Wallet, balances, client, receipt, verify};
use alloy_primitives::{Address, B256, Signature, U256, address};
use alloy_sol_types::{SolStruct, eip712_domain, sol};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};

const USDC_BASE: &str = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const USDC_SOLANA: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN_PROGRAM: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SELLER: &str = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";

sol! {
    struct TransferWithAuthorization {
        address from;
        address to;
        uint256 value;
        uint256 validAfter;
        uint256 validBefore;
        bytes32 nonce;
    }
}

async fn serve(app: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

#[derive(Clone)]
struct Shop {
    accepts: Value,
    refuse: bool,
    payments: Arc<Mutex<Vec<Value>>>,
    bodies: Arc<Mutex<Vec<Vec<u8>>>>,
}

impl Shop {
    fn new(accepts: Value) -> Self {
        Self {
            accepts,
            refuse: false,
            payments: Arc::default(),
            bodies: Arc::default(),
        }
    }

    async fn start(&self) -> String {
        serve(Router::new().fallback(sell).with_state(self.clone())).await
    }

    fn payments(&self) -> Vec<Value> {
        self.payments.lock().unwrap().clone()
    }
}

/// An x402 v2 seller: 402 until a payment header arrives, then 200 and a receipt.
async fn sell(State(shop): State<Shop>, headers: HeaderMap, request: Request) -> Response {
    let body = axum::body::to_bytes(request.into_body(), usize::MAX)
        .await
        .unwrap();
    shop.bodies.lock().unwrap().push(body.to_vec());
    let paid = headers.get("payment-signature").map(|header| {
        let payment: Value = serde_json::from_slice(&STANDARD.decode(header).unwrap()).unwrap();
        shop.payments.lock().unwrap().push(payment);
    });
    if paid.is_none() || shop.refuse {
        let required = json!({ "x402Version": 2, "resource": { "url": "https://shop.test/a" }, "accepts": shop.accepts });
        let header = STANDARD.encode(required.to_string());
        return (StatusCode::PAYMENT_REQUIRED, [("payment-required", header)]).into_response();
    }
    let settled = json!({ "success": true, "transaction": "0xabc", "network": "eip155:8453" });
    (
        [("payment-response", STANDARD.encode(settled.to_string()))],
        "paid",
    )
        .into_response()
}

fn base_option(amount: &str) -> Value {
    json!({
        "scheme": "exact", "network": "eip155:8453", "asset": USDC_BASE, "amount": amount, "payTo": SELLER,
        "maxTimeoutSeconds": 60, "extra": { "name": "USD Coin", "version": "2" },
    })
}

fn capped(max: u128) -> ClientOptions {
    ClientOptions {
        max_amount: Some(max),
        ..Default::default()
    }
}

fn recover(payment: &Value) -> Address {
    let auth = &payment["payload"]["authorization"];
    let number = |name: &str| auth[name].as_str().unwrap().parse::<U256>().unwrap();
    let message = TransferWithAuthorization {
        from: auth["from"].as_str().unwrap().parse().unwrap(),
        to: auth["to"].as_str().unwrap().parse().unwrap(),
        value: number("value"),
        validAfter: number("validAfter"),
        validBefore: number("validBefore"),
        nonce: auth["nonce"].as_str().unwrap().parse::<B256>().unwrap(),
    };
    let domain = eip712_domain! {
        name: "USD Coin", version: "2", chain_id: 8453,
        verifying_contract: address!("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
    };
    let signature: Signature = payment["payload"]["signature"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    signature
        .recover_address_from_prehash(&message.eip712_signing_hash(&domain))
        .unwrap()
}

#[tokio::test]
async fn pays_on_base_with_a_signature_usdc_would_accept() {
    let (wallet, shop) = (Wallet::generate(), Shop::new(json!([base_option("10000")])));
    let url = shop.start().await;
    let response = client(&wallet, capped(10_000))
        .unwrap()
        .post(url)
        .body("{\"q\":1}")
        .send()
        .await
        .unwrap();

    assert_eq!(response.status(), 200);
    assert!(receipt(&response).unwrap().is_some());
    let payments = shop.payments();
    assert_eq!(payments.len(), 1);
    assert_eq!(
        recover(&payments[0]).to_checksum(None),
        wallet.evm_address().unwrap()
    );
    assert_eq!(payments[0]["payload"]["authorization"]["value"], "10000");
    let bodies = shop.bodies.lock().unwrap().clone();
    assert_eq!(bodies, [b"{\"q\":1}".to_vec(), b"{\"q\":1}".to_vec()]);
}

#[tokio::test]
async fn never_signs_above_the_limit_or_for_an_unknown_token() {
    let mut unknown = base_option("1");
    unknown["asset"] = json!(Wallet::generate().evm_address());
    for (option, options) in [
        (base_option("10001"), capped(10_000)),
        (base_option("1000001"), ClientOptions::default()),
        (unknown.clone(), ClientOptions::default()),
        (unknown, capped(10)),
    ] {
        let shop = Shop::new(json!([option]));
        let url = shop.start().await;
        assert!(
            client(&Wallet::generate(), options)
                .unwrap()
                .get(url)
                .send()
                .await
                .is_err()
        );
        assert!(shop.payments().is_empty());
    }
}

#[tokio::test]
async fn a_second_402_comes_back_after_one_payment() {
    let mut shop = Shop::new(json!([base_option("10000")]));
    shop.refuse = true;
    let url = shop.start().await;
    let response = client(&Wallet::generate(), ClientOptions::default())
        .unwrap()
        .get(url)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 402);
    assert_eq!(shop.payments().len(), 1);
}

async fn rpc(answers: Value) -> String {
    let app = Router::new().fallback(move |Json(call): Json<Value>| {
        let answer = answers.get(call["method"].as_str().unwrap()).cloned();
        async move {
            Json(match answer {
                Some(result) => json!({ "jsonrpc": "2.0", "id": call["id"], "result": result }),
                None => json!({ "jsonrpc": "2.0", "id": call["id"], "error": { "code": -32601, "message": "no method" } }),
            })
        }
    });
    serve(app).await
}

#[tokio::test]
async fn pays_on_solana_with_a_transfer_the_wallet_signed() {
    let mut mint = vec![0u8; 82];
    (mint[44], mint[45]) = (6, 1);
    let context = json!({ "slot": 1, "apiVersion": "3.0.0" });
    let blockhash = Wallet::generate().solana_address();
    let rpc_url = rpc(json!({
        "getAccountInfo": { "context": context, "value": {
            "data": [STANDARD.encode(&mint), "base64"], "executable": false, "lamports": 1,
            "owner": TOKEN_PROGRAM, "rentEpoch": 0, "space": 82 } },
        "getLatestBlockhash": { "context": context, "value": { "blockhash": blockhash, "lastValidBlockHeight": 1 } },
        "getRecentPrioritizationFees": [],
        "simulateTransaction": { "context": context, "value": {
            "err": null, "logs": [], "accounts": null, "unitsConsumed": 5000, "returnData": null } },
        "getVersion": { "solana-core": "3.0.0", "feature-set": 1 },
    }))
    .await;

    let solana = |network: &str| {
        json!({
            "scheme": "exact", "network": network, "asset": USDC_SOLANA, "amount": "10000",
            "payTo": Wallet::generate().solana_address(), "maxTimeoutSeconds": 60,
            "extra": { "feePayer": Wallet::generate().solana_address() },
        })
    };
    let wallet = Wallet::generate();
    let options = || ClientOptions {
        max_amount: Some(10_000),
        prefer_networks: vec!["solana:*".parse().unwrap()],
        solana_rpc_url: Some(rpc_url.clone()),
        ..Default::default()
    };

    let mainnet = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
    let shop = Shop::new(json!([base_option("10000"), solana(mainnet)]));
    let url = shop.start().await;
    let response = client(&wallet, options())
        .unwrap()
        .get(url)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);

    let payments = shop.payments();
    assert_eq!(payments[0]["accepted"]["network"], mainnet);
    let tx = STANDARD
        .decode(payments[0]["payload"]["transaction"].as_str().unwrap())
        .unwrap();
    // Wire format: signature count, 64-byte signatures, then the signed message. A v0 message starts
    // with a version byte, three header bytes and the account list, signers first.
    let signers = usize::from(tx[0]);
    let message = &tx[1 + signers * 64..];
    let payer = bs58::decode(wallet.solana_address().unwrap())
        .into_vec()
        .unwrap();
    let position = (0..signers)
        .find(|i| message[5 + i * 32..][..32] == payer[..])
        .expect("the wallet must sign");
    let signature = solana_signature(&tx[1 + position * 64..][..64]);
    assert!(
        signature.verify(&payer, message),
        "the wallet's signature must cover the message"
    );
    let transfer = [&[12u8][..], &10_000u64.to_le_bytes(), &[6]].concat();
    assert!(
        message
            .windows(transfer.len())
            .any(|window| window == transfer),
        "must move exactly 10000 units"
    );

    // The RPC above is mainnet, so a devnet option must not be signed against it.
    let devnet = Shop::new(json!([solana("solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1")]));
    let url = devnet.start().await;
    assert!(
        client(&wallet, options())
            .unwrap()
            .get(url)
            .send()
            .await
            .is_err()
    );
    assert!(devnet.payments().is_empty());
}

fn solana_signature(bytes: &[u8]) -> solana_signature::Signature {
    solana_signature::Signature::try_from(bytes).unwrap()
}

#[test]
fn keys_round_trip_and_are_never_printed() {
    let wallet = Wallet::generate();
    let keys = wallet.export_keys();
    let (evm, solana) = (keys.evm.unwrap(), keys.solana.unwrap());
    let secret = bs58::decode(&solana).into_vec().unwrap();
    for key in [
        solana.clone(),
        hex::encode(&secret),
        format!("0x{}", hex::encode(&secret[..32])),
    ] {
        let again = Wallet::from_keys(Some(&evm), Some(&key)).unwrap();
        assert_eq!(
            (again.evm_address(), again.solana_address()),
            (wallet.evm_address(), wallet.solana_address())
        );
    }
    let mismatched = hex::encode([&secret[..32], &[0u8; 32]].concat());
    for bad in ["not-a-key", "abcd", mismatched.as_str()] {
        let error = Wallet::from_keys(None, Some(bad)).unwrap_err();
        assert!(matches!(error, Error::SolanaKey) && !error.to_string().contains(bad));
    }
    assert!(matches!(
        Wallet::from_keys(Some("0x12"), None),
        Err(Error::EvmKey)
    ));
    assert!(matches!(Wallet::from_keys(None, None), Err(Error::NoKeys)));
    let shown = format!("{wallet:?} {wallet:#?}");
    assert!(!shown.contains(&evm[2..]) && !shown.contains(&solana));
}

#[tokio::test]
async fn balances_are_exact_and_failures_are_errors() {
    let account = |amount: &str| json!({ "account": { "data": { "parsed": { "info": { "tokenAmount": { "amount": amount } } } } } });
    let good = rpc(json!({
        "eth_call": format!("0x{:064x}", (1u128 << 60) + 1),
        "getBalance": { "value": 9_007_199_254_740_993u64 },
        "getTokenAccountsByOwner": { "value": [account("1"), account("1500000")] },
    }))
    .await;
    let urls =
        |url: &str| HashMap::from(["base", "solana"].map(|name| (name.to_owned(), url.to_owned())));
    let wallet = Wallet::generate();
    let (evm, solana) = (
        wallet.evm_address().unwrap(),
        wallet.solana_address().unwrap(),
    );

    let found = balances(&evm, &["base"], &urls(&good)).await.unwrap();
    assert_eq!(found[0].amount, U256::from((1u128 << 60) + 1));
    let shown: Vec<String> = balances(&solana, &["solana"], &urls(&good))
        .await
        .unwrap()
        .iter()
        .map(ToString::to_string)
        .collect();
    assert_eq!(
        shown,
        ["9007199.254740993 SOL (solana)", "1.500001 USDC (solana)"]
    );

    for bad in [
        json!({}),
        json!({ "eth_call": null }),
        json!({ "eth_call": "0x" }),
    ] {
        let url = rpc(bad).await;
        assert!(matches!(
            balances(&evm, &["base"], &urls(&url)).await,
            Err(Error::Rpc { .. })
        ));
    }
    assert!(matches!(
        balances(&evm, &["nope"], &HashMap::new()).await,
        Err(Error::Network(_))
    ));
    assert!(matches!(
        balances(&solana, &["base"], &HashMap::new()).await,
        Err(Error::Address { .. })
    ));
}

#[tokio::test]
async fn verify_reports_the_facilitators_answer() {
    let url = serve(Router::new().fallback(|Json(body): Json<Value>| async move {
        if body["paymentRequirements"]["amount"] == "1" {
            (StatusCode::OK, Json(json!({ "isValid": true, "payer": "0x1" })))
        } else {
            let answer = json!({ "isValid": false, "invalidReason": "insufficient_funds", "payer": "0x1" });
            (StatusCode::OK, Json(answer))
        }
    }))
    .await;
    let payload = |option: &Value| json!({ "x402Version": 2, "accepted": option, "payload": {} });
    let (good, bad) = (base_option("1"), base_option("2"));
    assert!(matches!(
        verify(&url, &payload(&good), &good).await,
        Ok(VerifyResponse::Valid { .. })
    ));
    assert!(matches!(
        verify(&url, &payload(&bad), &bad).await,
        Ok(VerifyResponse::Invalid { .. })
    ));
    assert!(
        verify("http://127.0.0.1:1", &payload(&good), &good)
            .await
            .is_err()
    );
}
