import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { decision } from "../src/service.js";

/**
 * Outside US jurisdictions the NWS alerts endpoint does not return an empty
 * set: it answers HTTP 400 ("Parameter \"point\" is invalid: out of bounds").
 * A calm forecast for such a point must still be a "go", but the verdict text
 * may not claim that no alerts are in effect, because none were checked.
 *
 * Both upstreams are replaced with local responses shaped like the real ones,
 * so the whole forecast -> decision path runs without the network.
 */

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function calmOpenMeteo(startMs: number, hours: number): Record<string, unknown> {
  const time: string[] = [];
  for (let i = -1; i < hours; i++) {
    time.push(new Date(startMs + i * 3_600_000).toISOString().slice(0, 16));
  }
  const fill = (v: number) => time.map(() => v);
  return {
    latitude: 35.68,
    longitude: 139.69,
    elevation: 40,
    hourly: {
      time,
      temperature_2m: fill(20),
      apparent_temperature: fill(20),
      relative_humidity_2m: fill(50),
      precipitation_probability: fill(0),
      precipitation: fill(0),
      wind_speed_10m: fill(5),
      wind_gusts_10m: fill(8),
      cloud_cover: fill(10),
      visibility: fill(24_000),
      weather_code: fill(0),
    },
  };
}

function stubUpstreams(startMs: number, nws: () => Response): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    if (url.startsWith("https://api.open-meteo.com/")) {
      return new Response(JSON.stringify(calmOpenMeteo(startMs, 240)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.startsWith("https://api.weather.gov/")) return nws();
    throw new Error(`unexpected upstream ${url}`);
  }) as typeof fetch;
  return calls;
}

const startMs = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 2 * 3_600_000;
const start = new Date(startMs).toISOString();
const end = new Date(startMs + 3 * 3_600_000).toISOString();

test("a calm window in Tokyo, where NWS answers 400 out of bounds, says alerts were not checked", async () => {
  const calls = stubUpstreams(startMs, () =>
    new Response(
      JSON.stringify({
        title: "Invalid Parameter",
        status: 400,
        detail: 'Parameter "point" is invalid: out of bounds',
      }),
      { status: 400, headers: { "Content-Type": "application/problem+json" } },
    ),
  );

  const result = await decision({ lat: 35.68, lon: 139.69, start, end, activity: "generic" });

  assert.ok(calls.some((u) => u.startsWith("https://api.weather.gov/alerts/active?point=35.6800,139.6900")));
  assert.equal(result.verdict, "go");
  assert.deepEqual(result.alerts, []);
  assert.match(result.alertStatus, /^unavailable: /);
  assert.doesNotMatch(result.summary, /no alerts are in effect/);
  assert.match(result.summary, /alerts were not checked for this location/);
});

test("a calm window inside NWS coverage with an empty alert set still says no alerts are in effect", async () => {
  stubUpstreams(startMs, () =>
    new Response(JSON.stringify({ type: "FeatureCollection", features: [] }), {
      status: 200,
      headers: { "Content-Type": "application/geo+json" },
    }),
  );

  const result = await decision({ lat: 39.74, lon: -104.99, start, end, activity: "generic" });

  assert.equal(result.verdict, "go");
  assert.equal(result.alertStatus, "ok (no active alerts)");
  assert.match(result.summary, /no alerts are in effect/);
});
