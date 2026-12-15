from typing import Any

import httpx
from eth_account import Account
from x402 import x402Client
from x402.http.clients.httpx import PaymentError, x402AsyncTransport
from x402.http.utils import decode_payment_response_header
from x402.mechanisms.evm import EthAccountSigner
from x402.mechanisms.evm.exact.register import register_exact_evm_client
from x402.mechanisms.svm import KeypairSigner
from x402.mechanisms.svm.exact.register import register_exact_svm_client
from x402.schemas import SettleResponse
from x402.schemas.helpers import matches_network_pattern

from .wallet import parse_solana_key


class PaymentLimitError(PaymentError):
    """Every payment option the server offered costs more than max_amount. Nothing was signed."""


def _atomic(value: int | str) -> int:
    """An amount in the asset's smallest unit. Floats are refused: 0.5 is not an atomic amount."""
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ValueError('max_amount must be an integer in the asset\'s smallest unit (1000000 = 1 USDC)')
    if isinstance(value, str) and not (value.isascii() and value.isdigit()):
        raise ValueError('max_amount must be an integer in the asset\'s smallest unit (1000000 = 1 USDC)')
    amount = int(value)
    if amount < 0:
        raise ValueError('max_amount cannot be negative')
    return amount


def create_x402_client(
    private_key: str | None = None,
    *,
    solana_private_key: str | None = None,
    max_amount: int | str | None = None,
    prefer_networks: list[str] | None = None,
    solana_rpc_url: str | None = None,
) -> x402Client:
    """
    The official x402 client, holding the keys you pass and capped before signing.

    Use it when you want your own httpx client. `pay` builds one for each call.
    """
    if not private_key and not solana_private_key:
        raise ValueError('Pass private_key (EVM), solana_private_key, or both')

    client = x402Client()
    if private_key:
        register_exact_evm_client(client, EthAccountSigner(Account.from_key(private_key)))
    if solana_private_key:
        signer = KeypairSigner(parse_solana_key(solana_private_key))
        register_exact_svm_client(client, signer, rpc_url=solana_rpc_url)

    if max_amount is not None:
        cap = _atomic(max_amount)

        def within_cap(_version: int, options: list) -> list:
            affordable = [o for o in options if o.get_amount().isdigit() and int(o.get_amount()) <= cap]
            if not affordable:
                asked = ', '.join(f'{o.get_amount()} on {o.network}' for o in options)
                raise PaymentLimitError(f'Payment of {asked} exceeds max_amount {cap}: refusing to pay')
            return affordable

        # max_amount replaces the official client's $1 default. Only its known stablecoins stay payable.
        client.set_spend_controls({'max_amount_per_payment': False})
        client.register_policy(within_cap)

    if prefer_networks:
        def rank(option: Any) -> int:
            matches = (i for i, want in enumerate(prefer_networks) if matches_network_pattern(option.network, want))
            return next(matches, len(prefer_networks))

        client.register_policy(lambda _version, options: sorted(options, key=rank))
    return client


async def pay(
    url: str,
    private_key: str | None = None,
    method: str = 'GET',
    *,
    solana_private_key: str | None = None,
    max_amount: int | str | None = None,
    prefer_networks: list[str] | None = None,
    solana_rpc_url: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    **kwargs: Any,
) -> httpx.Response:
    """
    Make an HTTP request and pay if the server answers 402.

    max_amount is the most this call may spend, in the asset's smallest unit (1000000 = 1 USDC),
    and is checked before anything is signed. Without it the limit is $1 in a known stablecoin.
    The payment is attempted once: a second 402 comes back to you as the response.
    """
    client = create_x402_client(
        private_key,
        solana_private_key=solana_private_key,
        max_amount=max_amount,
        prefer_networks=prefer_networks,
        solana_rpc_url=solana_rpc_url,
    )
    async with httpx.AsyncClient(transport=x402AsyncTransport(client, transport)) as http:
        return await http.request(method, url, **kwargs)


def payment_receipt(response: httpx.Response) -> SettleResponse | None:
    """The settlement the server reported (transaction, network, payer), or None when there is none."""
    header = response.headers.get('PAYMENT-RESPONSE') or response.headers.get('X-PAYMENT-RESPONSE')
    return decode_payment_response_header(header) if header else None


__all__ = ['PaymentError', 'PaymentLimitError', 'create_x402_client', 'pay', 'payment_receipt']
