import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { checkDomain } from "../src/service.ts";

const realFetch = globalThis.fetch;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/rdap+json" },
  });
}

/** Serve a one-TLD IANA bootstrap and answer everything else with `handler`. */
function stubFetch(handler: (url: string) => Response): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://data.iana.org/rdap/dns.json") {
      return json({ services: [[["com"], ["https://rdap.registry.test/"]]] });
    }
    return handler(url);
  }) as typeof fetch;
}

beforeEach(() => {
  globalThis.fetch = realFetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a 404 from the TLD's own RDAP server means available", async () => {
  stubFetch(() => json({ errorCode: 404, title: "Not Found" }, 404));
  const r = await checkDomain("free-name.com");
  assert.equal(r.status, "available");
  assert.equal(r.available, true);
});

test("a TLD with no RDAP service is unknown, never available", async () => {
  // rdap.org answers 404 "No RDAP service is available" for a TLD that is not
  // in the IANA bootstrap. That says nothing about the domain.
  stubFetch(() =>
    json(
      {
        rdapConformance: ["rdap_level_0"],
        lang: "en",
        errorCode: 404,
        title: "No RDAP service is available for this resource",
      },
      404,
    ),
  );
  const r = await checkDomain("example.nosuchtld");
  assert.equal(r.status, "unknown");
  assert.equal(r.available, null);
  assert.match(r.note ?? "", /RDAP/);
});

test("a registry 404 reached through the rdap.org fallback still means available", async () => {
  stubFetch(() => json({ errorCode: 404, title: "Not Found" }, 404));
  const r = await checkDomain("free-name.example");
  assert.equal(r.status, "available");
});

test("a registered domain returns registrar, dates and nameservers", async () => {
  stubFetch(() =>
    json({
      ldhName: "taken.com",
      status: ["client transfer prohibited"],
      events: [
        { eventAction: "registration", eventDate: "2001-01-01T00:00:00Z" },
        { eventAction: "expiration", eventDate: "2030-01-01T00:00:00Z" },
      ],
      nameservers: [{ ldhName: "NS1.EXAMPLE.TEST" }],
      secureDNS: { delegationSigned: true },
      entities: [
        {
          roles: ["registrar"],
          vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]],
          publicIds: [{ type: "IANA Registrar ID", identifier: "999" }],
        },
      ],
    }),
  );
  const r = await checkDomain("taken.com");
  assert.equal(r.status, "registered");
  assert.equal(r.registrar, "Example Registrar");
  assert.equal(r.registrarIanaId, "999");
  assert.equal(r.expiresAt, "2030-01-01T00:00:00Z");
  assert.deepEqual(r.nameservers, ["ns1.example.test"]);
  assert.equal(r.dnssecSigned, true);
});
