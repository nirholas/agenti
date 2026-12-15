# 4. Deploy with Docker and Postgres

In this tutorial you run the club as a service: the club container plus Postgres
with Docker Compose, then HTTPS with Caddy.

## Before you start

- A Linux server with Docker and the Compose plugin (`docker compose version`).
- For HTTPS: a domain whose DNS points at the server, and ports 80 and 443 open.

## Step 1: get the code onto the server

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
```

## Step 2: configure

```sh
cp .env.example .env
```

Edit `.env`. For a first run on devnet:

```sh
CLUB_PAYMENTS=x402
SOLANA_NETWORK=devnet
CLUB_PAY_TO=<your devnet address>
POSTGRES_PASSWORD=<a long random password>
CLUB_PUBLIC_URL=https://club.example.com
CLUB_TRUST_PROXY=1
```

Generate passwords and tokens with `openssl rand -hex 24`.

## Step 3: start

```sh
docker compose up -d --build
docker compose ps
```

Both services should become `healthy`. The club waits for Postgres, then runs
its database migrations.

```sh
curl -s localhost:8787/api/health
```

```json
{"ok":true,"payments":"x402","network":"devnet","store":"postgres","version":"1.0.0"}
```

## Step 4: prove tips survive a restart

Tip a dancer (in the browser, or with the agent from tutorial 3), then:

```sh
docker compose restart club
curl -s "localhost:8787/api/club/leaderboard?window=all"
```

The tip is still counted. Tips, payments, bans and the replay guard all live in
the `club-db` volume.

## Step 5: add HTTPS

Install [Caddy](https://caddyserver.com/docs/install) on the host and use
[deploy/Caddyfile](../../deploy/Caddyfile):

```text
club.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8787 {
		flush_interval -1
	}
}
```

```sh
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # after editing the domain
sudo systemctl reload caddy
```

Caddy gets a certificate automatically. `flush_interval -1` streams the live tip
feed without buffering. Open `https://club.example.com`.

Wallets refuse to sign for pages that are not HTTPS (except localhost), so this
step is required before real users can pay.

## Step 6: operate it

| Task | Command |
|---|---|
| Logs | `docker compose logs -f club` (one JSON object per line) |
| Health | `curl -s https://club.example.com/api/health` |
| Metrics | `curl -s localhost:8787/metrics` (Prometheus format) |
| Update | `git pull && docker compose up -d --build` |
| Back up | `docker compose exec db pg_dump -U club club > club-$(date +%F).sql` |
| Ban a wallet | set `CLUB_ADMIN_TOKEN`, then `curl -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"wallet":"…","reason":"…"}' localhost:8787/api/admin/bans` |

## Step 7: go to mainnet

When devnet works end to end, follow the
[production checklist](../deploy.md#production-checklist): mainnet, your own RPC,
a real receiving wallet with a USDC account, and a test tip of your own.

## What you learned

- Compose runs the club and Postgres with health checks and automatic migrations.
- Caddy adds HTTPS and streams Server-Sent Events.
- Logs, health, metrics, backups and bans are each one command.

Next: [customize the club](05-customize-dancers-music-and-venue.md).
