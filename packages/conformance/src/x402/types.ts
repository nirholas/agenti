import type { PaymentRequired, SettleResponse } from './buyer.js'

export type CheckStatus =
  | 'pass'
  /** Broken: content or money moved when it must not, or the wire format is wrong. */
  | 'fail'
  /** Works, but departs from the spec or the checklist in a way a person should look at. */
  | 'warn'
  /** Not applicable or could not run; the detail says why. */
  | 'skip'
  /** Needs chain state this run does not have (a funded payer or a settled payment): run it against a fork. */
  | 'needs-fork'

export type Severity = 'critical' | 'high' | 'medium' | 'low'

export interface CheckResult {
  /** Attack id from docs/x402-correctness.md §6 (A1–A14) or a check id (R1, W1, F1, ...). */
  id: string
  title: string
  status: CheckStatus
  detail: string
  /** For failures: critical means money lost or content given away. */
  severity?: Severity
}

/** How a payment travels with one request. */
export type Attach =
  /** A payment payload, encoded the way the transport carries it. */
  | { kind: 'payload'; payload: unknown }
  /** Exactly these bytes where the payment goes: for malformed-input attacks. */
  | { kind: 'raw'; value: unknown }
  /** An x402 v1 payment: `X-PAYMENT` on HTTP (and `PAYMENT-SIGNATURE`), `_meta` on MCP. */
  | { kind: 'v1'; payload: unknown }

/** What came back from one request for a paid resource. */
export interface Exchange {
  /** The paid content was released: HTTP 2xx, or an MCP tool result without isError. */
  delivered: boolean
  /** Short description for reports, e.g. "HTTP 402" or "isError". */
  status: string
  httpStatus?: number
  paymentRequired?: PaymentRequired
  paymentRequiredProblem?: string
  paymentResponse?: SettleResponse
  paymentResponseProblem?: string
  /** Response body, or the text of the tool result. */
  content: string
  timedOut?: boolean
}

export interface CallOptions {
  attach?: Attach
  /** Add price-like parameters the buyer controls (query, headers, body or tool arguments). */
  inject?: boolean
  timeoutMs?: number
}

/** One way of reaching a paid resource: HTTP routes or MCP tools. */
export interface PaidTransport {
  kind: 'http' | 'mcp'
  /** One label per paid resource, e.g. "GET /weather" or "tool forecast". */
  offers: string[]
  call(offer: number, options?: CallOptions): Promise<Exchange>
  /** Malformed payments to throw at the first resource. */
  malformed(): Array<{ label: string; attach: Attach; acceptStatus?: number[] }>
  /** Is the server still answering? */
  alive(): Promise<boolean>
  /** Transport-specific checks (CORS for HTTP). */
  extraChecks?(): Promise<CheckResult[]>
  close?(): Promise<void>
}
