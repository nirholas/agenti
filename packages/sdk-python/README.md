# agenti for Python

Give a Python agent a wallet that can pay x402 APIs in USDC, on EVM chains and on Solana.

Signing, parsing and headers come from the official [`x402`](https://pypi.org/project/x402/)
package. agenti adds key handling, a spending limit that is checked before anything is signed,
balances, and CrewAI tools.

## Install

The package is not on PyPI yet. Install it from a clone:

```bash
git clone https://github.com/nirholas/agenti
pip install ./agenti/packages/sdk-python
pip install './agenti/packages/sdk-python[crewai]'   # with the CrewAI tools
```

Python 3.11 or newer.

## Pay for a request

```python
import asyncio, os
from agenti import pay, payment_receipt

async def main():
    response = await pay(
        'https://api.example.com/report',
        os.environ['EVM_PRIVATE_KEY'],
        max_amount=100_000,          # never more than 0.10 USDC
    )
    print(response.status_code, response.text)
    receipt = payment_receipt(response)
    if receipt:
        print(receipt.transaction, receipt.network)

asyncio.run(main())
```

`max_amount` is an integer in the asset's smallest unit (1000000 is 1 USDC). Options above it are
dropped before signing, and `PaymentLimitError` is raised when none are left. Without `max_amount`
the limit is $1. Only the stablecoins the official client knows can be paid.

A payment is attempted once. If the server answers 402 again, you get that response back.

## Pay on Solana

```python
response = await pay(
    url,
    solana_private_key=os.environ['SOLANA_PRIVATE_KEY'],
    max_amount=100_000,
    solana_rpc_url='https://your-rpc.example.com',
)
```

The key can be base58 (Phantom), 64-byte hex, or the 32-byte hex that `generate_wallet` returns.
Pass both `private_key` and `solana_private_key` to pay on whichever chain the server offers, and
`prefer_networks=['solana:*']` to choose the order.

The server must name a facilitator fee payer, as the x402 `exact` scheme on Solana requires. Servers
that expect the buyer to submit the transfer (the `pump-agent` scheme) work with the TypeScript SDK
only.

## Balances

```python
from agenti import get_token_balances

await get_token_balances(evm_address='0x...', sol_address='...', evm_networks=['base', 'arbitrum'])
# [{'token': 'USDC', 'network': 'base', 'amount': 1500000, 'decimals': 6}, ...]
```

Amounts are exact integers. If a chain cannot be read you get `RpcError`, never a zero.
`get_balances` returns the same data as floats for display. The default RPC endpoints are public and
rate limited; pass `rpc_urls={'base': 'https://...'}` for real use.

## Check a payment

`verify_payment(payload, requirements, facilitator_url)` asks a facilitator whether a signed payment
is valid. It moves no funds, and a valid payment is not yet a settled one.

## CrewAI

```python
from agenti.tools import agenti_tools

tools = agenti_tools(os.environ['EVM_PRIVATE_KEY'], max_amount=50_000)
```

The model chooses the URL and the method. It cannot see the keys or change the limit.

## Tests

```bash
pip install -e '.[dev]'
pytest
```
