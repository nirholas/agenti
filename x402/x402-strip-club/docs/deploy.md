# Deploy

The club is one Node process. Put it behind HTTPS, give it Postgres if you want
tips to survive restarts, and point it at your own RPC for real payments.

## Docker

```sh
docker build -t x402-strip-club .
docker run -d -p 8787:8787 --env-file .env --name x402-strip-club x402-strip-club
```

The image runs as an unprivileged user, has a health check on `/api/health` and
stops cleanly on `SIGTERM`. On shutdown it waits up to 70 seconds for payments
that are settling, so stop it with `docker stop -t 75 x402-strip-club` (plain
`docker stop` kills it after 10 seconds). The Compose file sets
`stop_grace_period: 75s` and the systemd unit `TimeoutStopSec=80`.

## Docker Compose with Postgres

[docker-compose.yml](../docker-compose.yml) runs the club and Postgres 17:

```sh
cp .env.example .env     # edit it
docker compose up -d --build
docker compose logs -f club
```

Migrations run automatically at startup. Set `POSTGRES_PASSWORD` in `.env` to
something other than the default. The walkthrough is in
[tutorial 4](tutorials/04-deploy-with-docker-and-postgres.md).

## Without Docker

```sh
npm ci
npm run build
NODE_ENV=production npm start
```

A systemd unit is in [deploy/x402-strip-club.service](../deploy/x402-strip-club.service).
Or run the package's binary: `npx x402-strip-club` (same as `node server/index.mjs`;
it reads `.env` from the working directory). The package does not ship the built
client, so run that way it serves the API, `/mcp` and the discovery documents
only; build from a clone (or use Docker) for the 3D page.

## Reverse proxy

Server-Sent Events need a proxy that does not buffer responses. The server sends
`X-Accel-Buffering: no` for nginx. Set `CLUB_TRUST_PROXY=1` so rate limits see
real client addresses, and `CLUB_PUBLIC_URL` so discovery documents carry your
public URL.

Caddy, which also gets the HTTPS certificate for you ([deploy/Caddyfile](../deploy/Caddyfile)):

```text
club.example.com {
	reverse_proxy 127.0.0.1:8787 {
		flush_interval -1
	}
}
```

nginx ([deploy/nginx.conf](../deploy/nginx.conf)):

```nginx
location / {
	proxy_pass http://127.0.0.1:8787;
	proxy_http_version 1.1;
	proxy_set_header Host $host;
	proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
	proxy_set_header X-Forwarded-Proto $scheme;
	proxy_buffering off;
	proxy_read_timeout 1h;
}
```

## Static hosting

```sh
npm run build:static
```

Upload `dist-static/` anywhere: GitHub Pages, Cloudflare Pages, Netlify, S3, a
folder on an existing site. It works under any path. Tips are simulated in the
browser; for real payments you need the server.

`npm run build:site` builds the project website (landing page, these docs and
the static demo under `/demo/`) into `_site/`. The
[Pages workflow](../.github/workflows/pages.yml) publishes it. `_site/_headers`
carries the server's Content-Security-Policy, enforced, for hosts that read
that file (Cloudflare Pages, Netlify); GitHub Pages ignores it. Build with the
same `CLUB_ASSET_ORIGIN` as the demo uses.

## Scaling

Run several instances against one Postgres database behind a load balancer.
Tips, payments and bans live in the database, and `LISTEN/NOTIFY` fans each tip
out to every instance's viewers. Presence counts are per instance. SSE
connections are long-lived, so prefer least-connections balancing.

## Production checklist

- [ ] `CLUB_PAYMENTS=x402` and `SOLANA_NETWORK=mainnet`
- [ ] `CLUB_PAY_TO` is a wallet you control and its USDC token account exists
- [ ] `SOLANA_RPC_URL` is your own endpoint, not the public one
- [ ] `DATABASE_URL` is set and backed up. Without it the club warns at startup in x402 mode: the memory store must run as exactly one instance, and a restart forgets which payments were settled
- [ ] `CLUB_PUBLIC_URL` is your HTTPS URL (the club warns at startup in x402 mode when it is missing)
- [ ] `CLUB_TRUST_PROXY=1` if behind a proxy, and the proxy does not buffer SSE
- [ ] If sponsoring fees: `CLUB_FEE_PAYER_KEY` is a separate wallet with a small SOL balance, and you watch that balance
- [ ] `CLUB_ADMIN_TOKEN` is long and random, or unset
- [ ] `CLUB_METRICS_TOKEN` is set, or your proxy keeps `/metrics` private
- [ ] `CLUB_CSP=enforce` once a real tip from each wallet you support logged no `CSP violation` (the default, `report-only`, only reports)
- [ ] You paid a real tip end to end and saw it on Solscan
- [ ] `/metrics` is scraped, or at least `/api/health` is monitored
