from decimal import Decimal

import httpx

USDC_DECIMALS = 6
SOL_DECIMALS = 9

# USDC contract addresses by network
USDC_ADDRESSES = {
    'base': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    'base-sepolia': '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    'ethereum': '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    'arbitrum': '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    'polygon': '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
}

USDC_MINTS = {
    'solana': 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    'solana-devnet': '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
}

RPC_URLS = {
    'base': 'https://mainnet.base.org',
    'base-sepolia': 'https://sepolia.base.org',
    'ethereum': 'https://ethereum-rpc.publicnode.com',
    'arbitrum': 'https://arb1.arbitrum.io/rpc',
    'polygon': 'https://polygon-bor-rpc.publicnode.com',
    'solana': 'https://api.mainnet-beta.solana.com',
    'solana-devnet': 'https://api.devnet.solana.com',
}

ERC20_BALANCE_OF_SIG = '0x70a08231'  # balanceOf(address)


class RpcError(Exception):
    """The chain could not be read. A balance is never reported as zero because of an RPC failure."""


async def _rpc(url: str, method: str, params: list, transport: httpx.AsyncBaseTransport | None):
    payload = {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}
    try:
        async with httpx.AsyncClient(transport=transport) as client:
            resp = await client.post(url, json=payload, timeout=10)
            resp.raise_for_status()
            body = resp.json()
    except (httpx.HTTPError, ValueError) as err:
        raise RpcError(f'{method} failed: {err}') from err
    if not isinstance(body, dict) or body.get('error') or body.get('result') is None:
        raise RpcError(f'{method} failed: {body.get("error") if isinstance(body, dict) else body}')
    return body['result']


def _network(network: str, table: dict[str, str]) -> str:
    if network not in table:
        raise ValueError(f'Unknown network "{network}". Supported: {", ".join(table)}')
    return table[network]


async def _usdc_evm(address: str, network: str, rpc_url: str | None, transport) -> int:
    usdc = _network(network, USDC_ADDRESSES)
    digits = address.lower().removeprefix('0x')
    if len(digits) != 40 or any(c not in '0123456789abcdef' for c in digits):
        raise ValueError(f'Not an EVM address: {address}')
    call = {'to': usdc, 'data': ERC20_BALANCE_OF_SIG + digits.zfill(64)}
    result = await _rpc(rpc_url or RPC_URLS[network], 'eth_call', [call, 'latest'], transport)
    if result == '0x':
        raise RpcError(f'eth_call returned no data for USDC on {network}')
    return int(result, 16)


async def _lamports(address: str, network: str, rpc_url: str | None, transport) -> int:
    _network(network, USDC_MINTS)
    result = await _rpc(rpc_url or RPC_URLS[network], 'getBalance', [address], transport)
    return int(result['value'])


async def _usdc_solana(address: str, network: str, rpc_url: str | None, transport) -> int:
    mint = _network(network, USDC_MINTS)
    params = [address, {'mint': mint}, {'encoding': 'jsonParsed'}]
    result = await _rpc(rpc_url or RPC_URLS[network], 'getTokenAccountsByOwner', params, transport)
    # A wallet can hold one mint in several accounts, and in none at all before it is first funded.
    return sum(int(a['account']['data']['parsed']['info']['tokenAmount']['amount']) for a in result['value'])


async def get_token_balances(
    evm_address: str | None = None,
    sol_address: str | None = None,
    *,
    evm_networks: list[str] | None = None,
    solana_network: str = 'solana',
    rpc_urls: dict[str, str] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> list[dict]:
    """
    Balances as exact integers in each token's smallest unit, one entry for each token and network.

    Raises RpcError if any chain cannot be read, so a missing balance is never mistaken for zero.
    """
    urls = rpc_urls or {}
    found: list[dict] = []
    if evm_address:
        for network in evm_networks or ['base']:
            amount = await _usdc_evm(evm_address, network, urls.get(network), transport)
            found.append({'token': 'USDC', 'network': network, 'amount': amount, 'decimals': USDC_DECIMALS})
    if sol_address:
        url = urls.get(solana_network)
        lamports = await _lamports(sol_address, solana_network, url, transport)
        usdc = await _usdc_solana(sol_address, solana_network, url, transport)
        found.append({'token': 'SOL', 'network': solana_network, 'amount': lamports, 'decimals': SOL_DECIMALS})
        found.append({'token': 'USDC', 'network': solana_network, 'amount': usdc, 'decimals': USDC_DECIMALS})
    return found


def _display(amount: int, decimals: int) -> float:
    return float(Decimal(amount).scaleb(-decimals))


async def get_evm_usdc_balance(address: str, network: str = 'base-sepolia') -> float:
    """USDC balance for an EVM address, for display. Use get_token_balances for exact amounts."""
    return _display(await _usdc_evm(address, network, None, None), USDC_DECIMALS)


async def get_sol_balance(address: str) -> float:
    """SOL balance for a Solana address, for display. Use get_token_balances for exact amounts."""
    return _display(await _lamports(address, 'solana', None, None), SOL_DECIMALS)


async def get_balances(
    evm_address: str | None = None,
    sol_address: str | None = None,
    network: str = 'base-sepolia',
    solana_network: str = 'solana',
) -> dict:
    """USDC (EVM), SOL and USDC (Solana) balances as numbers for display."""
    result: dict = {}
    if evm_address:
        result['usdc'] = await get_evm_usdc_balance(evm_address, network)
        result['evm_address'] = evm_address
    if sol_address:
        sol, usdc = await get_token_balances(sol_address=sol_address, solana_network=solana_network)
        result['sol'] = _display(sol['amount'], SOL_DECIMALS)
        result['sol_usdc'] = _display(usdc['amount'], USDC_DECIMALS)
        result['sol_address'] = sol_address
    return result
