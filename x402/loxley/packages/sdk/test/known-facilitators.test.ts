import { describe, expect, it } from "vitest";
import { KNOWN_FACILITATORS } from "../src/router.js";

// Hosts that KNOWN_FACILITATORS once listed and that stopped serving on 2026-12-10:
// loxley.dev is parked for sale on a domain marketplace (whoever buys it would receive every
// seller's verify and settle traffic), and the canopy Railway app answers "Application not found".
const RETIRED_HOSTS = ["loxley.dev", "canopyfinance.io"];

describe("KNOWN_FACILITATORS", () => {
  it("lists at least one facilitator, each over https with a unique name", () => {
    expect(KNOWN_FACILITATORS.length).toBeGreaterThan(0);
    for (const f of KNOWN_FACILITATORS) expect(new URL(f.url).protocol).toBe("https:");
    const names = KNOWN_FACILITATORS.map((f) => f.name ?? new URL(f.url).host);
    expect(new Set(names).size).toBe(names.length);
  });

  it("does not route payments to a host the project no longer operates", () => {
    for (const f of KNOWN_FACILITATORS) {
      const host = new URL(f.url).host;
      for (const retired of RETIRED_HOSTS) {
        expect(host === retired || host.endsWith(`.${retired}`), `${f.url} is on retired host ${retired}`).toBe(false);
      }
    }
  });

  // Live check against the real endpoints: LOXLEY_LIVE=1 pnpm --filter @loxley/sdk test
  it.runIf(process.env.LOXLEY_LIVE === "1")(
    "every listed facilitator advertises Robinhood Chain mainnet in /supported",
    async () => {
      for (const f of KNOWN_FACILITATORS) {
        const res = await fetch(`${f.url.replace(/\/+$/, "")}/supported`, { signal: AbortSignal.timeout(15_000) });
        expect(res.status, `${f.url}/supported`).toBe(200);
        const body = (await res.json()) as { kinds: Array<{ network: string; scheme: string }> };
        expect(body.kinds.some((k) => k.network === "eip155:4663" && k.scheme === "exact"), f.url).toBe(true);
      }
    },
    60_000,
  );
});
