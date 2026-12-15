export { agenti } from './agenti.js'
export type { AgentiConfig, AgentiInstance } from './agenti.js'
export { pay } from './pay.js'
export type { PayOptions } from './pay.js'
// Official x402 client (@x402/core + evm + svm) wired with agenti wallets,
// usable directly with @x402/fetch or @x402/axios.
export {
  createAgentiX402Client,
  LEGACY_EVM_NETWORKS,
  LEGACY_SOLANA_NETWORKS,
  SOLANA_MAINNET_CAIP2,
  SOLANA_DEVNET_CAIP2,
} from './x402/client.js'
export type { AgentiX402ClientOptions } from './x402/client.js'
export { getBalances } from './balance.js'
export {
  generateWallet, walletFromKeys,
  generateMnemonic, validateMnemonic,
  walletFromMnemonic, evmWalletFromMnemonic, solanaWalletFromMnemonic,
} from '@agenti/core'
export type { Chain, AgentiWallet, Balance, Invoice } from '@agenti/core'
export { NATIVE, listChains, findChain, getChainInfo, findToken, rpcUrlFor, explorerTxUrl, toAtomic, fromAtomic } from '@agenti/core'
export { MemoryReplayStore } from '@agenti/core'
export type { ChainInfo, TokenInfo, ReplayStore } from '@agenti/core'
// Every chain at once, with unreadable chains reported instead of shown as zero.
export { getAllBalances } from './balances.js'
export type { BalanceReport, ChainBalance, GetAllBalancesOptions } from './balances.js'
// Sending money: to addresses, .eth and .sol names, with or without gas.
export { send, TransferUnconfirmedError } from './send.js'
export type { SendParams, SendResult } from './send.js'
export { sendGasless } from './gasless.js'
export type { GaslessSendParams } from './gasless.js'
export { resolveRecipient, parsePayTarget } from './names.js'
export type { ResolvedRecipient, ResolveOptions, PayTarget } from './names.js'
export { EIP2612_GAS_SPONSORING, ERC20_APPROVAL_GAS_SPONSORING, transferMethodExtra, gasSponsoringExtensions } from './x402/transfer-method.js'
// Pay a USDC price with another token.
export { payWithAnyToken, jupiterFunding, assertFairQuote } from './fund.js'
export type { AnyTokenOptions, AnyTokenResult } from './fund.js'
export { signEIP712, verifyEIP712, signMessage, verifyMessage } from './signing.js'
export type { TypedDataDomain } from './signing.js'

// Solana trading
export {
  solana,
  buy,
  sell,
  getCoinState,
  watchMigration,
  watchMigrationLogs,
  USDC_MAINNET,
} from './solana/index.js'
export type { SolanaConfig, SolanaInstance } from './solana/index.js'
export type { BuyParams, SellParams, TradeResult } from './solana/trade.js'
export type { CoinState, CoinPhase } from './solana/coin.js'
export type { MigrationEvent, WatchOptions } from './solana/monitor.js'

// Solana event monitoring — pump.fun launches, graduations, trades, claims
export { watchPumpEvents, decodePumpLog, MemoryStore, FileStore } from './solana/index.js'
export type { PumpEvent, EventMonitorOptions, EventStore } from './solana/index.js'

// Smart wallet tracking — GMGN + Helius
export { getTopWallets, getWalletTrades, isSmartWallet, watchWallets } from './solana/index.js'
export type { WalletRank, WalletTrade } from './solana/index.js'

// Bonding curve math & RPC failover
export {
  getBuyTokenAmount, getSellSolAmount, getBuyPriceImpact, getSellPriceImpact,
  getTokenPrice, getGraduationProgress, estimateFee, createFallbackConnection, getPriorityFee,
} from './solana/index.js'
export type { BondingCurveState, RpcEndpoint, PriorityLevel } from './solana/index.js'

// Helius — RPC, DAS, enriched transactions
export {
  heliusRpcUrl,
  createHeliusConnection,
  createHeliusClient,
  getSPLTokenBalances,
  getAssetsByOwner,
  getEnrichedHistory,
} from './solana/helius.js'
export type { TokenBalance, EnhancedTransaction, HeliusCluster } from './solana/helius.js'

// Helius webhooks — monitor wallet addresses for incoming transfers
export {
  createAddressWebhook,
  deleteAddressWebhook,
  listAddressWebhooks,
  updateAddressWebhook,
} from './solana/webhooks.js'
export type { CreateWatchOptions, WebhookInfo } from './solana/webhooks.js'

// ERC-8004 agent identity
export {
  registerAgent, getAgentIdentity, getAgentsByOwner,
  ERC8004_CHAINS, getERC8004Chain,
  agentWalletTypedData, getAgentWallet, linkAgentWallet, unlinkAgentWallet,
} from './identity.js'
export type {
  AgentIdentity, ERC8004Registration, ERC8004Service,
  ERC8004Chain, ERC8004Contracts, IdentityRpcOptions,
} from './identity.js'

// x402 payment gating
export { withPaymentExpress, withPaymentHono, withPayment, LOCAL_FACILITATOR } from './serve.js'
export type { PaymentGateMode } from './serve.js'

// Retry-safe payments: attach an Idempotency-Key header to pay() and several
// attempts replay one authorization instead of settling more than once.
export { clearIdempotencyCache, readIdempotencyKey } from './idempotency.js'
export type { PaymentIdentity } from './idempotency.js'
export type { PaymentConfig } from './serve.js'

// x402scan discovery
export {
  withDiscoveryExpress,
  buildOpenAPI,
  buildWellKnown,
  openApiNextHandler,
  wellKnownNextHandler,
  withSiwx,
  SIWX_HEADER,
} from './discovery.js'
export type { RouteSpec, PayableRouteSpec, SiwxRouteSpec, FreeRouteSpec, OpenAPIOptions } from './discovery.js'

// Market data — CoinGecko, DeFiLlama, CryptoPanic (no API key required)
export {
  getCoinPrice,
  getTrendingCoins,
  getProtocolTvl,
  getTopProtocols,
  getCryptoNews,
  getOhlcv,
  searchCoins,
  getGlobalStats,
} from './market-data.js'
export type {
  CoinPrice,
  TrendingCoin,
  ProtocolTvl,
  TopProtocol,
  NewsItem,
  OhlcvCandle,
  CoinSearchResult,
  GlobalStats,
} from './market-data.js'

// Bitrefill — gift cards, eSIMs, and mobile top-ups via crypto
export { searchProducts, createInvoice, waitForOrder, getFeaturedProducts } from './bitrefill.js'
export type { BitrefillProduct, BitrefillInvoice, BitrefillOrder, BitrefillConfig } from './bitrefill.js'

// BNB Chain
export { bnb, getBnbTokenPrice, swapBnbTokens, parseUnits } from './bnb.js'
export type { BNBConfig, BNBInstance } from './bnb.js'
export { TOKENS } from './serve.js'

// Solana Agent Kit — wrap sendaifun/solana-agent-kit for 100+ on-chain actions
export {
  createSolanaAgentKit,
  getSolanaAgentKitLangchainTools,
  getSolanaAgentKitVercelTools,
} from './solana/agent-kit.js'
export type { SolanaAgentKitConfig, SolanaAgentKit } from './solana/agent-kit.js'

// Trade thesis extraction, routing, and P&L tracking
export { extractTradingIdeas, routeIdea, calculatePnl } from './trade-router.js'
export type { TradingIdea, Market, TradeRecord } from './trade-router.js'

// Agent activity events
export { agentiEvents, emitEvent, onAgentiEvent } from './events.js'
export type { AgentiEvent } from './events.js'

// Framework adapters live on their own subpaths (@agenti/sdk/langchain,
// @agenti/sdk/vercel-ai, @agenti/sdk/eliza) so the root never loads an
// optional peer dependency the consumer did not install.

// Price oracle — Pyth + CoinGecko
export { getPrice, usdToTokenAmount, tokenAmountToUsd, PYTH_FEEDS, COINGECKO_IDS } from './solana/price-oracle.js'
export type { PriceResult, PriceOracleOptions } from './solana/price-oracle.js'

// Vault — distribute and withdraw agent payment revenue
export { buildDistributeInstructions, buildWithdrawInstructions, getVaultBalances } from './solana/vault.js'
export type { DistributePaymentsParams, VaultBalances } from './solana/vault.js'

// Payment history & receipt verification
export { getPaymentHistory, verifyPaymentReceipt } from './solana/payments.js'
export type { PaymentRecord } from './solana/payments.js'

// Agent action schemas — Zod schemas for AI tool use
export { AgentActionSchemas } from './solana/agent-actions.js'

// Resilience — circuit breaker, retry with backoff, in-process cache
export { fetchWithRetry, createCircuitBreaker, ResponseCache } from './resilience.js'
export type { RetryOptions, CircuitBreakerOptions } from './resilience.js'

// Anomaly detection — Modified Z-Score, EWMA, volatility, rolling Z-score
export { detectAnomalies, ewma, getVolatility, rollingZScore } from './anomaly.js'
export type { Anomaly, AnomalyType, PricePoint } from './anomaly.js'

// GMGN token data — trending tokens, token stats, new pairs
export { getGmgnTrending, getGmgnTokenStat, getGmgnNewPairs } from './solana/index.js'
export type { GmgnToken, GmgnTokenStat, GmgnNewPair } from './solana/index.js'

// Jupiter v6 — quote, swap
export { getJupiterQuote, executeJupiterSwap, jupiterSwap } from './solana/index.js'
export type { JupiterQuote, JupiterQuoteParams, JupiterSwapResult } from './solana/index.js'

// Hyperliquid perpetuals — read + signed order placement
export { HyperliquidClient, signL1Action, formatHlPerpPrice, toHlWire } from './hyperliquid.js'
export type {
  HlMeta, HlUniverse, HlAssetCtx, HlL2Book, HlL2Level,
  HlPosition, HlAccountState, HlOrderResult, HlOrderStatus,
  HlFundingInfo, HlOrderParams,
} from './hyperliquid.js'

// Execution algorithms — TWAP, VWAP, Almgren-Chriss optimal execution
export {
  executeTwap,
  previewTwap,
} from './execution/twap.js'
export type { TwapConfig, TwapSlice, TwapResult, TwapCallbacks } from './execution/twap.js'

export {
  executeVwap,
  flatVolumeProfile,
  buildVolumeProfile,
  computeRealizedVwap,
  annotateMarketVwap,
} from './execution/vwap.js'
export type { VwapConfig, VwapSlice, VwapResult, VolumeBucket, VwapCallbacks } from './execution/vwap.js'

export {
  computeACSchedule,
  calibrateRiskAversion,
  formatACSchedule,
} from './execution/almgren-chriss.js'
export type { ACParams, ACPeriod, ACSchedule } from './execution/almgren-chriss.js'

// Jupiter Limit Orders — GTC limit buy/sell, cancel, query
export {
  createLimitOrder,
  cancelLimitOrders,
  getOpenLimitOrders,
  getLimitOrderHistory,
  limitBuy,
  limitSell,
} from './solana/limit-orders.js'
export type { LimitOrderParams, LimitOrderResult, OpenLimitOrder, CancelOrdersResult } from './solana/limit-orders.js'

// Market microstructure — L2 order book, VPIN, spread metrics, depth analysis
export {
  getOrderBook,
  computeSpreadMetrics,
  classifyTrade,
  classifyPriceSeries,
  computeVPIN,
  inferBucketSize,
  liquidityWithinBand,
  estimateFillPrice,
  watchOrderBook,
} from './solana/orderbook.js'
export type {
  L2Level,
  OrderBook,
  TradeTick,
  VPINBucket,
  VPINResult,
  SpreadMetrics,
} from './solana/orderbook.js'

// Funding: how a token the wallet lacks gets there (DEX, bridge, on-ramp)
export type { FundingProvider, FundingRequest, FundingQuote, FundingResult } from './funding.js'
