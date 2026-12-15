import json

import httpx
import pytest
from eth_account import Account
from solders.keypair import Keypair

from agenti import RpcError, generate_wallet, get_token_balances, wallet_from_keys

ADDRESS = Account.create().address


def test_generated_keys_rebuild_the_same_wallet():
    wallet = generate_wallet()
    assert wallet_from_keys(wallet['evm']['private_key'], wallet['solana']['private_key']) == wallet


def test_solana_key_formats_all_give_the_same_address():
    keypair = Keypair()
    formats = [keypair.secret().hex(), bytes(keypair).hex(), '0x' + bytes(keypair).hex(), str(keypair), bytes(keypair)]
    for key in formats:
        assert wallet_from_keys(solana_private_key=key)['solana']['address'] == str(keypair.pubkey())


@pytest.mark.parametrize('bad', ['not-a-key', 'abcd', 'zz' * 32])
def test_a_bad_solana_key_fails_without_repeating_it(bad):
    with pytest.raises(ValueError) as err:
        wallet_from_keys(solana_private_key=bad)
    assert bad not in str(err.value)


def rpc(answers):
    def handle(request):
        call = json.loads(request.content)
        answer = answers[call['method']]
        return answer if isinstance(answer, httpx.Response) else httpx.Response(200, json=answer)

    return httpx.MockTransport(handle)


async def test_balances_are_exact_integers():
    account = lambda amount: {'account': {'data': {'parsed': {'info': {'tokenAmount': {'amount': amount}}}}}}
    transport = rpc({
        'eth_call': {'result': '0x' + f'{2**60 + 1:064x}'},
        'getBalance': {'result': {'value': 9007199254740993}},
        'getTokenAccountsByOwner': {'result': {'value': [account('1'), account('2')]}},
    })
    found = await get_token_balances(ADDRESS, str(Keypair().pubkey()), evm_networks=['base', 'arbitrum'], transport=transport)
    assert [(b['token'], b['network'], b['amount']) for b in found] == [
        ('USDC', 'base', 2**60 + 1), ('USDC', 'arbitrum', 2**60 + 1), ('SOL', 'solana', 9007199254740993), ('USDC', 'solana', 3),
    ]


@pytest.mark.parametrize('answer', [
    {'error': {'code': -32005, 'message': 'rate limited'}}, {'result': None}, {'result': '0x'}, httpx.Response(503),
])
async def test_a_failed_read_is_an_error_not_zero(answer):
    with pytest.raises(RpcError):
        await get_token_balances(ADDRESS, transport=rpc({'eth_call': answer}))


async def test_bad_input_is_rejected():
    with pytest.raises(ValueError):
        await get_token_balances(ADDRESS, evm_networks=['nope'])
    with pytest.raises(ValueError):
        await get_token_balances('0x123')
