from x402.http import HTTPFacilitatorClient
from x402.schemas import PaymentPayload, PaymentRequirements, VerifyResponse


async def verify_payment(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
    facilitator_url: str = 'https://x402.org/facilitator',
) -> VerifyResponse:
    """
    Ask an x402 facilitator whether a payment is valid for these requirements. Moves no funds.

    The default facilitator covers test networks. Pass your own for mainnet. A valid answer is not
    a settlement: the payment is final only after it settles on chain.
    """
    facilitator = HTTPFacilitatorClient({'url': facilitator_url})
    try:
        return await facilitator.verify(payload, requirements)
    finally:
        await facilitator.aclose()
