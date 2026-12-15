// Package agenti gives a Go agent a wallet that can pay x402 APIs in USDC on EVM chains and Solana.
//
// Protocol handling and signing come from the official x402 Go module. This package adds key
// parsing, a spending limit in atomic units that is checked before anything is signed, balances,
// and facilitator verification.
package agenti

import (
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"sort"

	x402 "github.com/x402-foundation/x402/go/v2"
	x402http "github.com/x402-foundation/x402/go/v2/http"
	evm "github.com/x402-foundation/x402/go/v2/mechanisms/evm/exact/client"
	evmv1 "github.com/x402-foundation/x402/go/v2/mechanisms/evm/exact/v1/client"
	evmnets "github.com/x402-foundation/x402/go/v2/mechanisms/evm/v1"
	"github.com/x402-foundation/x402/go/v2/mechanisms/svm"
	svmexact "github.com/x402-foundation/x402/go/v2/mechanisms/svm/exact/client"
	svmv1 "github.com/x402-foundation/x402/go/v2/mechanisms/svm/exact/v1/client"
	evmsigners "github.com/x402-foundation/x402/go/v2/signers/evm"
	svmsigners "github.com/x402-foundation/x402/go/v2/signers/svm"
)

// ErrOverLimit means every payment option the server offered costs more than MaxAmount.
// Nothing was signed.
var ErrOverLimit = errors.New("payment exceeds MaxAmount")

// ClientOptions configures NewClient. The zero value pays at most $1 per request in a known stablecoin.
type ClientOptions struct {
	// MaxAmount is the most one request may cost, in the asset's smallest unit (1000000 = 1 USDC).
	// When set it replaces the official client's $1 default.
	MaxAmount *big.Int
	// PreferNetworks orders the server's options, most preferred first: "solana:*", "eip155:8453".
	PreferNetworks []string
	// SolanaRPCURL is used to build Solana payments. Defaults to the cluster's public endpoint.
	SolanaRPCURL string
	// Base is the HTTP client to wrap. Defaults to http.DefaultClient, which is not modified.
	Base *http.Client
}

// NewClient returns an *http.Client that pays x402 challenges from the wallet. It pays once per
// request: a second 402 comes back to you as the response.
func NewClient(wallet *Wallet, opts ClientOptions) (*http.Client, error) {
	client, err := newX402Client(wallet, opts)
	if err != nil {
		return nil, err
	}
	paying := x402http.WrapHTTPClientWithPayment(opts.Base, x402http.Newx402HTTPClient(client))
	if opts.MaxAmount != nil {
		paying.Transport = &limitTransport{next: paying.Transport, max: opts.MaxAmount}
	}
	return paying, nil
}

func newX402Client(wallet *Wallet, opts ClientOptions) (*x402.X402Client, error) {
	if wallet == nil || (wallet.evmKey == "" && wallet.solKey == nil) {
		return nil, errors.New("the wallet has no keys")
	}
	client := x402.Newx402Client()

	if wallet.evmKey != "" {
		signer, err := evmsigners.NewClientSignerFromPrivateKey(wallet.evmKey)
		if err != nil {
			return nil, err
		}
		client.Register("eip155:*", evm.NewExactEvmScheme(signer, nil))
		v1 := evmv1.NewExactEvmSchemeV1(signer)
		for _, network := range evmnets.Networks {
			client.RegisterV1(x402.Network(network), v1)
		}
	}
	if wallet.solKey != nil {
		signer, err := svmsigners.NewClientSignerFromPrivateKey(wallet.solKey.String())
		if err != nil {
			return nil, err
		}
		config := &svm.ClientConfig{RPCURL: opts.SolanaRPCURL}
		client.Register("solana:*", svmexact.NewExactSvmScheme(signer, config))
		v1 := svmv1.NewExactSvmSchemeV1(signer, config)
		for _, network := range []string{"solana", "solana-devnet"} {
			client.RegisterV1(x402.Network(network), v1)
		}
	}

	if opts.MaxAmount != nil {
		if opts.MaxAmount.Sign() < 0 {
			return nil, errors.New("MaxAmount cannot be negative")
		}
		limit := new(big.Int).Set(opts.MaxAmount)
		client.SetSpendControls(x402.SpendControls{DisableMaxAmountPerPayment: true})
		client.RegisterPolicy(func(options []x402.PaymentRequirementsView) []x402.PaymentRequirementsView {
			kept := make([]x402.PaymentRequirementsView, 0, len(options))
			for _, option := range options {
				if within(option.GetAmount(), limit) {
					kept = append(kept, option)
				}
			}
			return kept
		})
	}

	if len(opts.PreferNetworks) > 0 {
		prefer := append([]string(nil), opts.PreferNetworks...)
		rank := func(option x402.PaymentRequirementsView) int {
			for i, want := range prefer {
				if x402.Network(option.GetNetwork()).Match(x402.Network(want)) {
					return i
				}
			}
			return len(prefer)
		}
		client.RegisterPolicy(func(options []x402.PaymentRequirementsView) []x402.PaymentRequirementsView {
			ordered := append([]x402.PaymentRequirementsView(nil), options...)
			sort.SliceStable(ordered, func(a, b int) bool { return rank(ordered[a]) < rank(ordered[b]) })
			return ordered
		})
	}
	return client, nil
}

func within(amount string, limit *big.Int) bool {
	value, ok := parseAtomic(amount)
	return ok && value.Cmp(limit) <= 0
}

func parseAtomic(amount string) (*big.Int, bool) {
	if amount == "" {
		return nil, false
	}
	for _, c := range amount {
		if c < '0' || c > '9' {
			return nil, false
		}
	}
	return new(big.Int).SetString(amount, 10)
}

// Receipt returns the settlement a server reported for a paid response, or nil when it sent none.
func Receipt(resp *http.Response) (*x402.SettleResponse, error) {
	headers := map[string]string{}
	for _, name := range []string{"PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE"} {
		if value := resp.Header.Get(name); value != "" {
			headers[name] = value
		}
	}
	if len(headers) == 0 {
		return nil, nil
	}
	receipt, err := x402http.Newx402HTTPClient(x402.Newx402Client()).GetPaymentSettleResponse(headers)
	if err != nil {
		return nil, fmt.Errorf("decode payment receipt: %w", err)
	}
	return receipt, nil
}

// limitTransport turns the official client's "filtered out" error into ErrOverLimit. The limit
// policy is the only one NewClient registers that can drop every option.
type limitTransport struct {
	next http.RoundTripper
	max  *big.Int
}

func (t *limitTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := t.next.RoundTrip(req)
	var payment *x402.PaymentError
	if errors.As(err, &payment) && payment.Message == "all payment requirements were filtered out by policies" {
		return nil, fmt.Errorf("%w of %s: refusing to pay %s", ErrOverLimit, t.max, req.URL.Redacted())
	}
	return resp, err
}
