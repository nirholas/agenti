---
'@agenti/mcp': minor
---

Add a pre-trade policy. Set `AGENTI_POLICY` (or `AGENTI_POLICY_FILE`) and every tool that moves funds or signs is checked before anything is signed: allowed and denied tools, SOL per trade and per rolling 24 hours, maximum slippage, token allow and deny lists, per-token amount caps, transfer recipients, and an x402 payment cap. Denials name the rule, go to an audit line on stderr (and `AGENTI_POLICY_AUDIT_LOG`), and an invalid policy stops the server from starting. `PolicyGuard`, `parsePolicy` and `FUND_MOVING_TOOLS` are exported, and `createServer({ policy })` accepts a guard from code.
