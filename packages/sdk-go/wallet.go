package agenti

import (
	"crypto/ed25519"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"github.com/ethereum/go-ethereum/crypto"
	"github.com/gagliardetto/solana-go"
)

// Wallet holds an EVM key, a Solana key, or both. Keys stay unexported, so printing a Wallet with
// any fmt verb, or marshalling it to JSON, shows addresses only.
type Wallet struct {
	evmKey     string
	evmAddress string
	solKey     solana.PrivateKey
}

// GenerateWallet creates a new EVM and Solana wallet. Call ExportKeys to save it.
func GenerateWallet() (*Wallet, error) {
	evm, err := crypto.GenerateKey()
	if err != nil {
		return nil, fmt.Errorf("generate EVM key: %w", err)
	}
	sol, err := solana.NewRandomPrivateKey()
	if err != nil {
		return nil, fmt.Errorf("generate Solana key: %w", err)
	}
	return WalletFromKeys(hex.EncodeToString(crypto.FromECDSA(evm)), sol.String())
}

// WalletFromKeys builds a wallet from keys you already hold. Pass "" for a chain you do not use.
// The Solana key can be base58, a 64-byte secret key in hex, or a 32-byte seed in hex.
func WalletFromKeys(evmPrivateKey, solanaPrivateKey string) (*Wallet, error) {
	if evmPrivateKey == "" && solanaPrivateKey == "" {
		return nil, errors.New("pass an EVM private key, a Solana private key, or both")
	}
	w := &Wallet{}
	if evmPrivateKey != "" {
		key, err := crypto.HexToECDSA(strings.TrimPrefix(evmPrivateKey, "0x"))
		if err != nil {
			return nil, errors.New("not a valid EVM private key (expected 32 bytes as hex)")
		}
		w.evmKey = hex.EncodeToString(crypto.FromECDSA(key))
		w.evmAddress = crypto.PubkeyToAddress(key.PublicKey).Hex()
	}
	if solanaPrivateKey != "" {
		key, err := parseSolanaKey(solanaPrivateKey)
		if err != nil {
			return nil, err
		}
		w.solKey = key
	}
	return w, nil
}

func parseSolanaKey(text string) (solana.PrivateKey, error) {
	invalid := errors.New("not a valid Solana private key (expected 32 or 64 bytes as hex, or base58)")
	raw, err := hex.DecodeString(strings.TrimPrefix(text, "0x"))
	if err != nil {
		key, err := solana.PrivateKeyFromBase58(text)
		if err != nil {
			return nil, invalid
		}
		raw = key
	}
	switch len(raw) {
	case ed25519.SeedSize:
		raw = ed25519.NewKeyFromSeed(raw)
	case ed25519.PrivateKeySize:
		// The second half is the public key. A mismatch would sign for an address nobody holds.
		if !ed25519.NewKeyFromSeed(raw[:ed25519.SeedSize]).Equal(ed25519.PrivateKey(raw)) {
			return nil, invalid
		}
	default:
		return nil, invalid
	}
	return solana.PrivateKey(raw), nil
}

// EVMAddress is the checksummed EVM address, or "" when the wallet has no EVM key.
func (w *Wallet) EVMAddress() string { return w.evmAddress }

// SolanaAddress is the base58 Solana address, or "" when the wallet has no Solana key.
func (w *Wallet) SolanaAddress() string {
	if w.solKey == nil {
		return ""
	}
	return w.solKey.PublicKey().String()
}

// ExportKeys returns the private keys: EVM as 0x hex and Solana as base58.
func (w *Wallet) ExportKeys() (evm, solana string) {
	if w.evmKey != "" {
		evm = "0x" + w.evmKey
	}
	if w.solKey != nil {
		solana = w.solKey.String()
	}
	return evm, solana
}

// String shows addresses only.
func (w *Wallet) String() string {
	return fmt.Sprintf("Wallet(evm=%s, solana=%s)", w.EVMAddress(), w.SolanaAddress())
}

// Format keeps every fmt verb, %#v included, from reaching the unexported keys.
func (w *Wallet) Format(f fmt.State, _ rune) { _, _ = f.Write([]byte(w.String())) }
