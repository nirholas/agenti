# modelcontextprotocol.name examples

x402 payment-facilitator content for the modelcontextprotocol.name domain: TypeScript facilitator source and the Sperax facilitator listing.

## Ask a running facilitator what it supports

```bash
curl http://localhost:3402/supported
```

## Query the hosted Sperax facilitator

```bash
curl https://x402.sperax.io/supported
```

## List tools on a gateway server

```bash
curl -X POST https://modelcontextprotocol.name/mcp/binance-mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

See the [README](https://github.com/nirholas/modelcontextprotocol.name#readme) for the full context.
