package agenti

import (
	"context"
	"encoding/json"
	"errors"

	x402 "github.com/x402-foundation/x402/go/v2"
	x402http "github.com/x402-foundation/x402/go/v2/http"
)

// Verify asks an x402 facilitator whether a payment is valid for these requirements. It moves no
// funds, and a valid payment is final only after it settles on chain.
//
// A payment the facilitator rejects comes back with IsValid false and a reason, not as an error.
func Verify(ctx context.Context, facilitatorURL string, payload x402.PaymentPayload, requirements x402.PaymentRequirements) (*x402.VerifyResponse, error) {
	if facilitatorURL == "" {
		return nil, errors.New("facilitatorURL is required")
	}
	payloadBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	requirementsBytes, err := json.Marshal(requirements)
	if err != nil {
		return nil, err
	}
	client := x402http.NewHTTPFacilitatorClient(&x402http.FacilitatorConfig{URL: facilitatorURL})
	result, err := client.Verify(ctx, payloadBytes, requirementsBytes)
	var rejected *x402.VerifyError
	if errors.As(err, &rejected) {
		return &x402.VerifyResponse{
			IsValid:        false,
			InvalidReason:  rejected.InvalidReason,
			InvalidMessage: rejected.InvalidMessage,
			Payer:          rejected.Payer,
		}, nil
	}
	return result, err
}
