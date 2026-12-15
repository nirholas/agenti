# agenti for Go

Give a Go agent a wallet that can pay x402 APIs in USDC, on EVM chains and on Solana.

This is a thin layer over the official
[x402 Go module](https://github.com/x402-foundation/x402/tree/main/go), which does the protocol work
and the signing. agenti adds key parsing, a spending limit in atomic units that is checked before
anything is signed, balances, and facilitator verification.

## Install

```bash
go get github.com/nirholas/agenti/packages/sdk-go@main
```

Go 1.26.10 or newer.

## Pay for a request

```go
package main

import (
	"fmt"
	"log"
	"math/big"
	"os"

	agenti "github.com/nirholas/agenti/packages/sdk-go"
)

func main() {
	wallet, err := agenti.WalletFromKeys(os.Getenv("EVM_PRIVATE_KEY"), os.Getenv("SOLANA_PRIVATE_KEY"))
	if err != nil {
		log.Fatal(err)
	}
	client, err := agenti.NewClient(wallet, agenti.ClientOptions{
		MaxAmount: big.NewInt(100_000), // never more than 0.10 USDC per request
	})
	if err != nil {
		log.Fatal(err)
	}
	resp, err := client.Get("https://api.example.com/report")
	if err != nil {
		log.Fatal(err) // errors.Is(err, agenti.ErrOverLimit) when it costs too much
	}
	defer resp.Body.Close()
	receipt, err := agenti.Receipt(resp)
	if err != nil {
		log.Fatal(err)
	}
	if receipt != nil {
		fmt.Println(receipt.Transaction, receipt.Network)
	}
}
```

`NewClient` returns an ordinary `*http.Client`. Without `MaxAmount` the limit is $1 per request. Only
the stablecoins the official module knows can be paid. Each request is paid at most once, and a
second 402 comes back as the response. The limit applies to each request, not to a total: keep your
own running budget.

Set `PreferNetworks: []string{"solana:*"}` to choose the chain when a server offers several, and
`SolanaRPCURL` to use your own RPC.

## Balances

```go
balances, err := agenti.Balances(ctx, wallet.EVMAddress(), []string{"base", "arbitrum"}, agenti.BalanceOptions{})
// balances[0].Amount is a *big.Int in the smallest unit
```

Networks: `base`, `base-sepolia`, `ethereum`, `arbitrum`, `polygon`, `solana`, `solana-devnet`. A
network that cannot be read is an error, never a zero. The default RPC endpoints are public and rate
limited, so pass `RPCURLs` for real use.

## Check a payment

`agenti.Verify(ctx, facilitatorURL, payload, requirements)` asks a facilitator whether a signed
payment is valid. It moves no funds, and a valid payment is not yet a settled one.

## Limits

- Solana payments need a server that names a facilitator fee payer, as the x402 `exact` scheme requires.
- The module pulls in go-ethereum and solana-go through the official client, so the first build is large.
