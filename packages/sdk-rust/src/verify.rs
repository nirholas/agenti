use r402_facilitator::http::FacilitatorClient;
use r402_protocol::payment::{VerifyRequest, VerifyResponse};
use serde_json::{Value, json};

use crate::Error;

/// Asks an x402 facilitator whether a payment is valid for these requirements.
///
/// It moves no funds, and a valid payment is final only after it settles on chain. A payment the
/// facilitator rejects comes back as `VerifyResponse::Invalid`, not as an error.
///
/// # Errors
///
/// When the URL is invalid or the facilitator does not answer.
pub async fn verify(
    facilitator_url: &str,
    payload: &Value,
    requirements: &Value,
) -> Result<VerifyResponse, Error> {
    let failed = |e: &dyn std::fmt::Display| Error::Facilitator(e.to_string());
    let url = facilitator_url
        .parse::<url::Url>()
        .map_err(|e| failed(&e))?;
    let client = FacilitatorClient::try_new(url).map_err(|e| failed(&e))?;
    let request = VerifyRequest::from(json!({
        "x402Version": 2, "paymentPayload": payload, "paymentRequirements": requirements,
    }));
    client.verify(&request).await.map_err(|e| failed(&e))
}
