import "dotenv/config";
import { app, PRICE_TABLE } from "./app.js";
import { activeRails, usingSuiteDefaultPayTo } from "./payments.js";
import { RULES, SKILL_MD_VERSION } from "./spec.js";

const PORT = Number(process.env.PORT || 4029);

app.listen(PORT, () => {
  console.log(`\nx402-skill-md listening on http://localhost:${PORT}`);
  console.log(`SKILL-MD format version ${SKILL_MD_VERSION} · ${Object.keys(RULES).length} rules`);
  console.log("Payment rails (USDC — the client picks):");
  for (const r of activeRails()) {
    console.log(`  ${r.rail.padEnd(7)} ${r.network.padEnd(14)} → ${r.payTo}  via ${r.facilitator}`);
  }
  if (usingSuiteDefaultPayTo()) {
    console.log(
      "  note: using suite default payTo — set PAY_TO_ADDRESS / SOLANA_PAY_TO_ADDRESS to receive funds yourself",
    );
  }
  console.log("Routes:");
  for (const r of PRICE_TABLE) console.log(`  ${r.route.padEnd(22)} ${r.price}`);
  console.log(
    "Free discovery: GET /  /health  /rules  /spec  /skill.md  /.well-known/x402  /openapi.json\n",
  );
});
