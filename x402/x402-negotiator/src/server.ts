import "dotenv/config";
import { usingSuiteDefaultPayTo } from "./payments.js";
import { PRICES, app, rails } from "./app.js";
import { usingDevSecret } from "./sign.js";

const PORT = Number(process.env.PORT ?? 4045);

app.listen(PORT, () => {
  console.log(`x402-negotiator listening on http://localhost:${PORT}`);
  console.log("  Payment rails (client picks one):");
  for (const rail of rails) {
    console.log(`    ${rail.rail.padEnd(7)} ${rail.network.padEnd(14)} USDC → ${rail.payTo}`);
    console.log(`            facilitator: ${rail.facilitator}`);
  }
  if (usingSuiteDefaultPayTo()) {
    console.log(
      "  NOTE: using suite default payTo — set PAY_TO_ADDRESS / SOLANA_PAY_TO_ADDRESS to receive funds yourself.",
    );
  }
  if (usingDevSecret()) {
    console.log("  WARNING: using built-in dev SIGNING_SECRET — set SIGNING_SECRET in production.");
    console.log("           Instruments are signed with it; rotating it invalidates every issued instrument.");
  }
  console.log("  Paid routes:");
  for (const [route, price] of Object.entries(PRICES)) {
    console.log(`    ${route.padEnd(26)} ${price}`);
  }
  console.log("  Free routes: GET /threads/:id, POST /verify, POST /verify-chain, GET /healthz, GET /.well-known/x402");
});
