package agenti

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/math"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/signer/core/apitypes"
	"github.com/gagliardetto/solana-go"
	x402 "github.com/x402-foundation/x402/go/v2"
	"github.com/x402-foundation/x402/go/v2/mechanisms/svm"
)

const (
	usdcBase   = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
	usdcSolana = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
	seller     = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C"
)

func newWallet(t *testing.T) *Wallet {
	t.Helper()
	w, err := GenerateWallet()
	if err != nil {
		t.Fatal(err)
	}
	return w
}

func baseOption(amount string) x402.PaymentRequirements {
	return x402.PaymentRequirements{
		Scheme: "exact", Network: "eip155:8453", Asset: usdcBase, Amount: amount, PayTo: seller,
		MaxTimeoutSeconds: 60, Extra: map[string]any{"name": "USD Coin", "version": "2"},
	}
}

func solanaOption(t *testing.T, amount string) x402.PaymentRequirements {
	return x402.PaymentRequirements{
		Scheme: "exact", Network: svm.SolanaMainnetCAIP2, Asset: usdcSolana, Amount: amount,
		PayTo: newWallet(t).SolanaAddress(), MaxTimeoutSeconds: 60,
		Extra: map[string]any{"feePayer": newWallet(t).SolanaAddress()},
	}
}

type shop struct {
	*httptest.Server
	payments []map[string]any
	bodies   []string
	refuse   bool
}

// newShop is an x402 v2 seller: 402 until a payment header arrives, then 200 and a receipt.
func newShop(t *testing.T, accepts ...x402.PaymentRequirements) *shop {
	t.Helper()
	s := &shop{}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		s.bodies = append(s.bodies, string(body))
		header := r.Header.Get("PAYMENT-SIGNATURE")
		if header != "" {
			raw, _ := base64.StdEncoding.DecodeString(header)
			var payment map[string]any
			_ = json.Unmarshal(raw, &payment)
			s.payments = append(s.payments, payment)
		}
		if header == "" || s.refuse {
			required, _ := json.Marshal(map[string]any{
				"x402Version": 2, "resource": map[string]any{"url": s.URL}, "accepts": accepts,
			})
			w.Header().Set("PAYMENT-REQUIRED", base64.StdEncoding.EncodeToString(required))
			w.WriteHeader(http.StatusPaymentRequired)
			return
		}
		receipt, _ := json.Marshal(map[string]any{"success": true, "transaction": "0xabc", "network": "eip155:8453"})
		w.Header().Set("PAYMENT-RESPONSE", base64.StdEncoding.EncodeToString(receipt))
		_, _ = io.WriteString(w, "paid")
	}))
	t.Cleanup(s.Close)
	return s
}

func recoverPayer(t *testing.T, payment map[string]any) string {
	t.Helper()
	payload := payment["payload"].(map[string]any)
	auth := payload["authorization"].(map[string]any)
	chainID := math.HexOrDecimal256(*big.NewInt(8453))
	data := apitypes.TypedData{
		Types: apitypes.Types{
			"EIP712Domain": {{Name: "name", Type: "string"}, {Name: "version", Type: "string"}, {Name: "chainId", Type: "uint256"}, {Name: "verifyingContract", Type: "address"}},
			"TransferWithAuthorization": {{Name: "from", Type: "address"}, {Name: "to", Type: "address"}, {Name: "value", Type: "uint256"},
				{Name: "validAfter", Type: "uint256"}, {Name: "validBefore", Type: "uint256"}, {Name: "nonce", Type: "bytes32"}},
		},
		PrimaryType: "TransferWithAuthorization",
		Domain:      apitypes.TypedDataDomain{Name: "USD Coin", Version: "2", ChainId: &chainID, VerifyingContract: usdcBase},
		Message:     auth,
	}
	hash, _, err := apitypes.TypedDataAndHash(data)
	if err != nil {
		t.Fatal(err)
	}
	signature := common.FromHex(payload["signature"].(string))
	signature[64] -= 27
	key, err := crypto.SigToPub(hash, signature)
	if err != nil {
		t.Fatal(err)
	}
	return crypto.PubkeyToAddress(*key).Hex()
}

func TestPaysOnBaseWithASignatureUSDCWouldAccept(t *testing.T) {
	wallet, shop := newWallet(t), newShop(t, baseOption("10000"))
	client, err := NewClient(wallet, ClientOptions{MaxAmount: big.NewInt(10000)})
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Post(shop.URL, "application/json", strings.NewReader(`{"q":1}`))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	receipt, err := Receipt(resp)
	if err != nil || receipt == nil || receipt.Transaction != "0xabc" || resp.StatusCode != 200 {
		t.Fatalf("status %d, receipt %+v, err %v", resp.StatusCode, receipt, err)
	}
	if len(shop.payments) != 1 || recoverPayer(t, shop.payments[0]) != wallet.EVMAddress() {
		t.Fatal("the payment was not signed by the wallet")
	}
	auth := shop.payments[0]["payload"].(map[string]any)["authorization"].(map[string]any)
	if auth["value"] != "10000" || !strings.EqualFold(auth["to"].(string), seller) {
		t.Fatalf("signed the wrong terms: %v", auth)
	}
	if len(shop.bodies) != 2 || shop.bodies[0] != shop.bodies[1] {
		t.Fatalf("the retry changed the body: %q", shop.bodies)
	}
}

func TestRefusesToSignAboveTheLimit(t *testing.T) {
	shop := newShop(t, baseOption("10001"))
	client, _ := NewClient(newWallet(t), ClientOptions{MaxAmount: big.NewInt(10000)})
	if _, err := client.Get(shop.URL); !errors.Is(err, ErrOverLimit) {
		t.Fatalf("want ErrOverLimit, got %v", err)
	}
	if len(shop.payments) != 0 {
		t.Fatal("a payment was sent")
	}
}

func TestDefaultLimitIsOneDollarAndUnknownTokensAreRefused(t *testing.T) {
	unknown := baseOption("1")
	unknown.Asset = newWallet(t).EVMAddress()
	for name, test := range map[string]struct {
		option x402.PaymentRequirements
		opts   ClientOptions
	}{
		"over $1":                {baseOption("1000001"), ClientOptions{}},
		"unknown token":          {unknown, ClientOptions{}},
		"unknown token with cap": {unknown, ClientOptions{MaxAmount: big.NewInt(10)}},
	} {
		t.Run(name, func(t *testing.T) {
			shop := newShop(t, test.option)
			client, _ := NewClient(newWallet(t), test.opts)
			if _, err := client.Get(shop.URL); err == nil || len(shop.payments) != 0 {
				t.Fatalf("paid, err %v", err)
			}
		})
	}
}

func TestASecond402ComesBackAfterOnePayment(t *testing.T) {
	shop := newShop(t, baseOption("10000"))
	shop.refuse = true
	client, _ := NewClient(newWallet(t), ClientOptions{})
	resp, err := client.Get(shop.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusPaymentRequired || len(shop.payments) != 1 {
		t.Fatalf("status %d after %d payments", resp.StatusCode, len(shop.payments))
	}
}

// rpcServer answers JSON-RPC calls from a table of raw results.
func rpcServer(t *testing.T, results map[string]string) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var call struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
		}
		_ = json.NewDecoder(r.Body).Decode(&call)
		result, ok := results[call.Method]
		w.Header().Set("Content-Type", "application/json")
		if !ok {
			fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"error":{"code":-32601,"message":"no %s"}}`, call.ID, call.Method)
			return
		}
		fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"result":%s}`, call.ID, result)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func TestPaysOnSolanaWithATransferTheWalletSigned(t *testing.T) {
	mint := make([]byte, 82)
	mint[44], mint[45] = 6, 1
	rpc := rpcServer(t, map[string]string{
		"getAccountInfo": fmt.Sprintf(`{"context":{"slot":1},"value":{"data":[%q,"base64"],"executable":false,"lamports":1,"owner":%q,"rentEpoch":0,"space":82}}`,
			base64.StdEncoding.EncodeToString(mint), solana.TokenProgramID),
		"getLatestBlockhash": fmt.Sprintf(`{"context":{"slot":1},"value":{"blockhash":%q,"lastValidBlockHeight":1}}`, newWallet(t).SolanaAddress()),
	})
	wallet := newWallet(t)
	shop := newShop(t, baseOption("10000"), solanaOption(t, "10000"))
	client, _ := NewClient(wallet, ClientOptions{
		MaxAmount: big.NewInt(10000), PreferNetworks: []string{"solana:*"}, SolanaRPCURL: rpc,
	})
	resp, err := client.Get(shop.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	raw, _ := base64.StdEncoding.DecodeString(shop.payments[0]["payload"].(map[string]any)["transaction"].(string))
	tx, err := solana.TransactionFromBytes(raw)
	if err != nil {
		t.Fatal(err)
	}
	message, _ := tx.Message.MarshalBinary()
	signed := false
	for i, key := range tx.Message.AccountKeys[:len(tx.Signatures)] {
		if key.String() == wallet.SolanaAddress() {
			signed = ed25519.Verify(key[:], message, tx.Signatures[i][:])
		}
	}
	if !signed {
		t.Fatal("the transfer does not carry the wallet's signature")
	}
	want := []byte{12, 0x10, 0x27, 0, 0, 0, 0, 0, 0, 6}
	transfers := 0
	for _, ix := range tx.Message.Instructions {
		if tx.Message.AccountKeys[ix.ProgramIDIndex] == solana.TokenProgramID {
			transfers++
			if string(ix.Data) != string(want) {
				t.Fatalf("transfer data %v, want %v", []byte(ix.Data), want)
			}
		}
	}
	if transfers != 1 {
		t.Fatalf("%d token instructions, want 1", transfers)
	}
}

func TestWalletKeyFormatsAndRedaction(t *testing.T) {
	wallet := newWallet(t)
	evm, sol := wallet.ExportKeys()
	secret, _ := solana.PrivateKeyFromBase58(sol)
	for _, key := range []string{sol, hex.EncodeToString(secret), "0x" + hex.EncodeToString(secret[:32])} {
		again, err := WalletFromKeys(evm, key)
		if err != nil || again.SolanaAddress() != wallet.SolanaAddress() || again.EVMAddress() != wallet.EVMAddress() {
			t.Fatalf("key did not round trip: %v", err)
		}
	}
	mismatched := append(append([]byte{}, secret[:32]...), make([]byte, 32)...)
	for _, bad := range []string{"not-a-key", "abcd", hex.EncodeToString(mismatched)} {
		if _, err := WalletFromKeys("", bad); err == nil || strings.Contains(err.Error(), bad) {
			t.Fatalf("bad key: %v", err)
		}
	}
	if _, err := WalletFromKeys("", ""); err == nil {
		t.Fatal("an empty wallet was accepted")
	}
	asJSON, _ := json.Marshal(wallet)
	shown := fmt.Sprintf("%v %+v %#v %s %d %s", wallet, wallet, wallet, wallet, wallet, asJSON)
	if strings.Contains(shown, evm[2:]) || strings.Contains(shown, sol) {
		t.Fatal("a private key was printed")
	}
}

func TestBalancesAreExactAndFailuresAreErrors(t *testing.T) {
	account := func(amount string) string {
		return fmt.Sprintf(`{"account":{"data":{"parsed":{"info":{"tokenAmount":{"amount":%q}}}}}}`, amount)
	}
	good := rpcServer(t, map[string]string{
		"eth_call":                `"0x` + strings.Repeat("0", 48) + `1000000000000001"`,
		"getBalance":              `{"value":9007199254740993}`,
		"getTokenAccountsByOwner": `{"value":[` + account("1") + `,` + account("1500000") + `]}`,
	})
	wallet := newWallet(t)
	got, err := Balances(context.Background(), wallet.EVMAddress(), []string{"base"}, BalanceOptions{RPCURLs: map[string]string{"base": good}})
	if err != nil || got[0].Amount.String() != "1152921504606846977" {
		t.Fatalf("%v %v", got, err)
	}
	got, err = Balances(context.Background(), wallet.SolanaAddress(), []string{"solana"}, BalanceOptions{RPCURLs: map[string]string{"solana": good}})
	if err != nil || fmt.Sprint(got) != "[9007199.254740993 SOL (solana) 1.500001 USDC (solana)]" {
		t.Fatalf("%v %v", got, err)
	}
	for name, results := range map[string]map[string]string{
		"rpc error": {}, "null": {"eth_call": "null"}, "empty": {"eth_call": `"0x"`},
	} {
		bad := rpcServer(t, results)
		if got, err := Balances(context.Background(), wallet.EVMAddress(), []string{"base"}, BalanceOptions{RPCURLs: map[string]string{"base": bad}}); err == nil {
			t.Fatalf("%s was reported as %v", name, got)
		}
	}
	if _, err := Balances(context.Background(), wallet.EVMAddress(), []string{"nope"}, BalanceOptions{}); err == nil {
		t.Fatal("an unknown network was accepted")
	}
}

func TestVerifyReportsTheFacilitatorsAnswer(t *testing.T) {
	facilitator := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.Header().Set("Content-Type", "application/json")
		if body["paymentRequirements"].(map[string]any)["amount"] == "1" {
			_, _ = io.WriteString(w, `{"isValid":true,"payer":"0x1"}`)
			return
		}
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, `{"isValid":false,"invalidReason":"insufficient_funds","payer":"0x1"}`)
	}))
	defer facilitator.Close()
	for amount, want := range map[string]bool{"1": true, "2": false} {
		option := baseOption(amount)
		got, err := Verify(context.Background(), facilitator.URL, x402.PaymentPayload{X402Version: 2, Accepted: option}, option)
		if err != nil || got.IsValid != want || (!want && got.InvalidReason != "insufficient_funds") {
			t.Fatalf("amount %s: %+v %v", amount, got, err)
		}
	}
	if _, err := Verify(context.Background(), "http://127.0.0.1:1", x402.PaymentPayload{X402Version: 2}, baseOption("1")); err == nil {
		t.Fatal("an unreachable facilitator was not an error")
	}
}
