package agenti

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/gagliardetto/solana-go"
	evmmech "github.com/x402-foundation/x402/go/v2/mechanisms/evm"
	"github.com/x402-foundation/x402/go/v2/mechanisms/svm"
)

// Balance is an exact amount in the token's smallest unit.
type Balance struct {
	Token    string
	Network  string
	Amount   *big.Int
	Decimals int
}

// String formats the amount without going through a float.
func (b Balance) String() string {
	digits := b.Amount.String()
	if b.Decimals > 0 {
		if len(digits) <= b.Decimals {
			digits = strings.Repeat("0", b.Decimals-len(digits)+1) + digits
		}
		split := len(digits) - b.Decimals
		digits = strings.TrimRight(digits[:split]+"."+digits[split:], "0")
		digits = strings.TrimSuffix(digits, ".")
	}
	return fmt.Sprintf("%s %s (%s)", digits, b.Token, b.Network)
}

type chain struct {
	caip2 string
	rpc   string
}

var chains = map[string]chain{
	"base":          {"eip155:8453", "https://mainnet.base.org"},
	"base-sepolia":  {"eip155:84532", "https://sepolia.base.org"},
	"ethereum":      {"eip155:1", "https://ethereum-rpc.publicnode.com"},
	"arbitrum":      {"eip155:42161", "https://arb1.arbitrum.io/rpc"},
	"polygon":       {"eip155:137", "https://polygon-bor-rpc.publicnode.com"},
	"solana":        {svm.SolanaMainnetCAIP2, "https://api.mainnet-beta.solana.com"},
	"solana-devnet": {svm.SolanaDevnetCAIP2, "https://api.devnet.solana.com"},
}

// Networks lists the names Balances accepts.
func Networks() []string {
	names := make([]string, 0, len(chains))
	for name := range chains {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// BalanceOptions configures Balances.
type BalanceOptions struct {
	// RPCURLs overrides the public endpoints, keyed by network name.
	RPCURLs map[string]string
	// HTTPClient defaults to a client with a 10 second timeout.
	HTTPClient *http.Client
}

// Balances reads USDC on each network for an address, plus SOL on Solana networks. It returns an
// error if any network cannot be read, so a failed read is never reported as zero.
func Balances(ctx context.Context, address string, networks []string, opts BalanceOptions) ([]Balance, error) {
	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	var found []Balance
	for _, network := range networks {
		info, ok := chains[network]
		if !ok {
			return nil, fmt.Errorf("unknown network %q, supported: %s", network, strings.Join(Networks(), ", "))
		}
		url := info.rpc
		if override := opts.RPCURLs[network]; override != "" {
			url = override
		}
		read := rpcReader{client: client, url: url}
		var (
			got []Balance
			err error
		)
		if strings.HasPrefix(info.caip2, "solana:") {
			got, err = solanaBalances(ctx, read, address, network, info.caip2)
		} else {
			got, err = evmBalance(ctx, read, address, network, info.caip2)
		}
		if err != nil {
			return nil, fmt.Errorf("read %s balance: %w", network, err)
		}
		found = append(found, got...)
	}
	return found, nil
}

func evmBalance(ctx context.Context, rpc rpcReader, address, network, caip2 string) ([]Balance, error) {
	if !common.IsHexAddress(address) {
		return nil, fmt.Errorf("not an EVM address: %s", address)
	}
	assets := evmmech.DefaultAssets[caip2]
	if len(assets) == 0 {
		return nil, errors.New("no USDC address is known for this network")
	}
	usdc := assets[0]
	data := "0x70a08231" + strings.Repeat("0", 24) + strings.ToLower(common.HexToAddress(address).Hex()[2:])
	var result string
	if err := rpc.call(ctx, "eth_call", []any{map[string]string{"to": usdc.Asset, "data": data}, "latest"}, &result); err != nil {
		return nil, err
	}
	amount, ok := new(big.Int).SetString(strings.TrimPrefix(result, "0x"), 16)
	if !ok {
		return nil, fmt.Errorf("eth_call returned %q instead of a balance", result)
	}
	return []Balance{{Token: "USDC", Network: network, Amount: amount, Decimals: usdc.Decimals}}, nil
}

func solanaBalances(ctx context.Context, rpc rpcReader, address, network, caip2 string) ([]Balance, error) {
	if _, err := solana.PublicKeyFromBase58(address); err != nil {
		return nil, fmt.Errorf("not a Solana address: %s", address)
	}
	assets := svm.DefaultAssets[caip2]
	if len(assets) == 0 {
		return nil, errors.New("no USDC mint is known for this network")
	}
	usdc := assets[0]

	var lamports struct {
		Value *uint64 `json:"value"`
	}
	if err := rpc.call(ctx, "getBalance", []any{address}, &lamports); err != nil {
		return nil, err
	}
	if lamports.Value == nil {
		return nil, errors.New("getBalance returned no value")
	}

	var accounts struct {
		Value []struct {
			Account struct {
				Data struct {
					Parsed struct {
						Info struct {
							TokenAmount struct {
								Amount string `json:"amount"`
							} `json:"tokenAmount"`
						} `json:"info"`
					} `json:"parsed"`
				} `json:"data"`
			} `json:"account"`
		} `json:"value"`
	}
	params := []any{address, map[string]string{"mint": usdc.Asset}, map[string]string{"encoding": "jsonParsed"}}
	if err := rpc.call(ctx, "getTokenAccountsByOwner", params, &accounts); err != nil {
		return nil, err
	}
	total := new(big.Int)
	for _, account := range accounts.Value {
		amount, ok := parseAtomic(account.Account.Data.Parsed.Info.TokenAmount.Amount)
		if !ok {
			return nil, errors.New("getTokenAccountsByOwner returned an unreadable amount")
		}
		total.Add(total, amount)
	}
	return []Balance{
		{Token: "SOL", Network: network, Amount: new(big.Int).SetUint64(*lamports.Value), Decimals: 9},
		{Token: "USDC", Network: network, Amount: total, Decimals: usdc.Decimals},
	}, nil
}

type rpcReader struct {
	client *http.Client
	url    string
}

func (r rpcReader) call(ctx context.Context, method string, params []any, out any) error {
	body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := r.client.Do(req)
	if err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: RPC answered %s", method, resp.Status)
	}
	var reply struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 10<<20)).Decode(&reply); err != nil {
		return fmt.Errorf("%s: %w", method, err)
	}
	if reply.Error != nil {
		return fmt.Errorf("%s: %s (%d)", method, reply.Error.Message, reply.Error.Code)
	}
	if len(reply.Result) == 0 || string(reply.Result) == "null" {
		return fmt.Errorf("%s: RPC returned no result", method)
	}
	return json.Unmarshal(reply.Result, out)
}
