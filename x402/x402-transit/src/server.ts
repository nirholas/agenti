/** Starts the x402-transit app on PORT (default 4024). The app itself lives in `app.ts`. */
import { app, PRICES, rails } from "./app.js";
import { describeRails } from "./payments.js";
import { AGENCY_NAME, API_BASE } from "./gtfs.js";

const port = Number(process.env.PORT ?? 4024);
app.listen(port, () => {
  console.log(`\nx402-transit listening on http://localhost:${port}\n`);
  console.log("  Payment rails (USDC — the client picks):");
  for (const line of describeRails(rails)) console.log(`    ${line}`);
  console.log(`\n  Feed: ${API_BASE}`);
  console.log(`  Agency: ${AGENCY_NAME}`);
  console.log("  Public and keyless — called live, no fixture mode.\n");
  console.log("  Free routes:");
  console.log("    GET /health              service + feed");
  console.log("    GET /stops?query=        search stops by name");
  console.log("    GET /routes?stop=        routes, optionally at one stop");
  console.log("    GET /.well-known/x402    machine-readable price sheet");
  console.log("    GET /skill.md            agent instructions\n");
  console.log("  Paid routes (x402, USDC on Base or Solana):");
  console.log(`    GET /plan                ${PRICES.plan}  itinerary options`);
  console.log(`    GET /delays              ${PRICES.delays}  live delay snapshot\n`);
});
