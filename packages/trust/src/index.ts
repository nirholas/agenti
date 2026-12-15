export {
  parseWallet, requireWallet, sameWallet, parseAccountId, toAccountId,
  evmSigner, solanaSigner, verifyWalletSignature,
  SOLANA_MAINNET, SOLANA_DEVNET,
} from './wallet.js'
export type { Rail, Wallet, WalletSigner } from './wallet.js'

export { safeFetch, safeFetchJson, assertSafeUrl, isPublicAddress, UnsafeUrlError } from './safe-fetch.js'
export type { SafeFetchOptions, SafeResponse } from './safe-fetch.js'

export { STABLE_ASSETS, findStableAsset, usdMicros, parseUsd, formatUsd } from './assets.js'
export type { StableAsset } from './assets.js'

// Payments read from the chain
export { verifyPayment, createPaymentVerifier, paymentId, EvidenceError } from './evidence.js'
export type { PaymentClaim, VerifiedPayment, PaymentVerifier, EvidenceOptions } from './evidence.js'

// Reputation from signed reviews of verified payments
export { signReview, verifyReview, scoreReviews, buildReputation, OUTCOME_CREDIT, HALF_LIFE_DAYS, MAX_REVIEWER_SHARE } from './reputation.js'
export type { Outcome, PaymentReview, SignedReview, VerifiedReview, ReputationReport, RejectedReview } from './reputation.js'

// ERC-8004 reputation and validation registries
export {
  getFeedbackClients, readFeedback, getFeedbackSummary, giveFeedback, revokeFeedback,
  requestValidation, respondToValidation, getValidationStatus, getValidationSummary,
  REPUTATION_ABI, VALIDATION_ABI,
} from './registries.js'
export type { FeedbackEntry, RegistryReadOptions, RegistryWriteOptions } from './registries.js'

// DIDs
export { walletDid, walletFromDid, walletDidDocument, webDid, webDidUrl, buildWebDidDocument, createDidResolver } from './did.js'

// Verifiable credentials
export { issuePaymentCredential, verifyPaymentCredential, PAYMENT_CREDENTIAL_TYPE } from './credentials.js'
export type { CredentialKey, VerifiedPaymentCredential } from './credentials.js'

// /.well-known/agent.json
export {
  buildAgentDocument, signAgentDocument, verifyAgentDocument, parseAgentDocument,
  createWellKnownApp, fetchAgentDocument, siteClaimsAgent, agentRegistration,
} from './agent-document.js'
export type { AgentDocument, AgentRegistration, PaidEndpoint, PaymentOption, FetchedAgentDocument } from './agent-document.js'

// Public agent registry
export {
  signListing, verifyListing, signRemoval, verifyRemoval, parseListing, listingId, searchListings, ListingError,
} from './registry/listing.js'
export type { AgentListing, ListingResource, SignedListing, ListingRemoval, RegistryEntry, SearchOptions, SearchHit } from './registry/listing.js'
export { ListingStore } from './registry/store.js'
export type { StoreLimits } from './registry/store.js'
export { createRegistryApp, RegistryClient } from './registry/app.js'
export type { RegistryAppOptions } from './registry/app.js'
export { importBazaar, fromBazaarItem, BAZAAR_URLS } from './registry/bazaar.js'

// Trust decisions
export { Blocklist, detectPaymentFraud, evaluateTrust, assertTrusted, TrustError } from './trust.js'
export type { BlocklistEntry, FraudSignal, TrustSubject, TrustInput, TrustFactor, TrustReport } from './trust.js'
