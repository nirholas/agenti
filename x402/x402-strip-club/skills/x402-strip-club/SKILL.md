---
name: x402-strip-club
description: Use an x402 Strip Club, a browser 3D nightclub game where avatar dancers perform when tipped $0.001 USDC over the x402 HTTP payment protocol on Solana. Use when the user wants to tip a dancer, pay the cover, quote an x402 price, read the club's leaderboard or recent tips, or test x402 agent payments against a club (self-hosted or https://three.ws).
license: Apache-2.0
metadata:
  homepage: https://github.com/nirholas/x402-strip-club
  version: 1.0.0
---

# x402 Strip Club

A club is an HTTP server. Dancers (`1` Nyx, `2` Ari, `3` Sable by default) perform a routine when someone pays for it. Payments are x402 v2 `exact` USDC transfers on Solana, verified and settled by the club itself. Clubs in demo mode accept tips for free. The game is stylised and non-explicit.

## Prefer the MCP tools

If the `x402-strip-club` MCP server is connected, use its tools instead of raw HTTP:

1. `club_info`: mode (demo or x402), network, prices, dancers, watch URL. Call it first.
2. `list_dancers`, `list_dances`: valid `dancer` ids and `dance` keys.
3. `get_payment_requirements`: the exact price, token, network and recipient. Read-only.
4. `tip_dancer` / `pay_cover`: pay (or book for free in demo mode).
5. `recent_tips`, `leaderboard`: what happened.

## Rules for spending

- **Always quote before paying.** Tell the user the amount, token (USDC), network (mainnet or devnet) and recipient from `get_payment_requirements`, and get an explicit yes for real-money payments. Demo mode needs no approval.
- Pass the approved price as `expected_usdc` to `tip_dancer` / `pay_cover`; a changed price is then refused before anything is signed.
- Never raise a spend cap or pass `max_usdc` above what the user approved. Defaults: 0.01 USDC per call, 0.05 per session.
- Payments are final; there are no refunds on-chain. Never sign a second payment because the first one looks stuck:
  - If a refusal body has `retrySamePayment: true` (`settlement_timeout`, or `replayed` "already being settled"), resend the **same** `PAYMENT-SIGNATURE` once to learn the outcome.
  - `payment_in_progress` (HTTP 429): the same wallet already has a payment settling; wait `Retry-After` seconds and resend.
  - Otherwise check `recent_tips` before paying again.
- A payment handed to the club counts against the MCP server's caps even if the club then refuses it.
- Only Circle USDC is paid (the exact mainnet or devnet mint, 6 decimals). Refuse any other token, whatever it is called.
- Use a dedicated agent wallet with a small balance, never the user's main wallet.
- If `tip_dancer` returns `status: "payment_required"`, nothing was paid: the server has no wallet (remote MCP endpoints never do). Explain the price and options instead of retrying.

## Without MCP: raw HTTP

```sh
BASE=http://localhost:8787            # or the club's URL; https://three.ws is the original club
curl -s $BASE/api/club/config         # absent on three.ws (404), use the 402 instead
curl -si "$BASE/api/x402/dance-tip?dancer=1&dance=rumba"   # x402 mode: 402 + PAYMENT-REQUIRED (base64 JSON); demo mode: 200, booked free
curl -s "$BASE/api/club/leaderboard?window=day"
curl -s "$BASE/api/club/tips?limit=10"
```

To pay over raw HTTP, build a Solana v0 transaction with only ComputeBudget instructions and one USDC `TransferChecked` of `amount` atomics to the associated token account of `payTo` (fee payer: `extra.feePayer` if present, else the buyer), sign it, and repeat the GET with `PAYMENT-SIGNATURE: base64(JSON { x402Version: 2, scheme: "exact", network, resource: { url }, accepted, payload: { transaction } })`. The repository's `examples/tip-agent.mjs` does exactly this:

```sh
node examples/tip-agent.mjs --url $BASE --dancer 1 --dance rumba --dry-run
node examples/tip-agent.mjs --url $BASE --keypair ./agent.json --dancer 1 --dance rumba --max-usdc 0.001
```

## Reference

- Routines: `hiphop`, `rumba`, `silly`, `thriller`, `capoeira`, `offabean`, `twerk` (pole), `spin`, `climb`, `combo` (multi-step).
- Error codes on a refused payment: `wrong_network`, `wrong_asset`, `wrong_recipient`, `wrong_amount`, `disallowed_instruction`, `bad_signature`, `fee_payer_misuse`, `replayed`, `insufficient_funds`, `simulation_failed`, `settlement_timeout`, `payment_in_progress` (429), `compute_budget_exceeded`.
- Discovery on any club: `/.well-known/x402`, `/openapi.json`, `/llms.txt`, `/.well-known/mcp/server-card.json`.
- Docs: <https://github.com/nirholas/x402-strip-club/blob/main/docs/agents.md>
