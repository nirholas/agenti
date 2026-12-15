# Security policy

Report vulnerabilities privately through GitHub Security Advisories:
https://github.com/nirholas/x402-arbitrage/security/advisories/new

Please include the affected route or tool, a request that reproduces it, and the version
(`npx -y @nirholas/x402-arbitrage --version`). Expect an acknowledgement within a week. Fixes ship in the
latest release only; there are no maintained older lines.

Scope notes:
- Every tool is read-only; nothing here holds keys or moves funds. Payments in the web UI run in the
  three.ws x402 modal in your own wallet.
- Facilitator URLs come from configuration (`X402_FACILITATORS`), never from requests, so the API
  cannot be used to fetch arbitrary hosts.
- Listing data (names, descriptions, icons, URLs) is third-party content: the normalizer keeps only
  http(s) resources and bounds every field, the UI escapes it and never follows it automatically.
- The website sends a Content-Security-Policy (`src/security-headers.js`) that allows scripts only from
  itself, three.ws (the pay modal) and the CDNs the pay modal loads wallet libraries from.
- Public endpoints are rate-limited per IP when the limiter bindings are configured.
