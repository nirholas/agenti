import base64
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpx
import pytest
from eth_account import Account
from eth_account.messages import encode_typed_data
from solders.keypair import Keypair
from solders.pubkey import Pubkey
from solders.transaction import VersionedTransaction
from x402.http.utils import encode_payment_required_header, encode_payment_response_header
from x402.schemas import PaymentRequired, SettleResponse

from agenti import PaymentLimitError, generate_wallet, pay, payment_receipt

USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
USDC_SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
SELLER = Account.create().address


def base_option(amount='10000'):
    return {
        'scheme': 'exact', 'network': 'eip155:8453', 'asset': USDC_BASE, 'amount': amount,
        'payTo': SELLER, 'maxTimeoutSeconds': 60, 'extra': {'name': 'USD Coin', 'version': '2'},
    }


class Shop:
    """An x402 v2 seller: 402 until a payment header arrives, then 200 and a receipt."""

    def __init__(self, *accepts):
        self.accepts = list(accepts)
        self.payments = []
        self.bodies = []

    def transport(self):
        return httpx.MockTransport(self.handle)

    def handle(self, request):
        self.bodies.append(request.content)
        header = request.headers.get('PAYMENT-SIGNATURE')
        if not header:
            required = PaymentRequired.model_validate(
                {'x402Version': 2, 'resource': {'url': str(request.url)}, 'accepts': self.accepts}
            )
            return httpx.Response(402, headers={'PAYMENT-REQUIRED': encode_payment_required_header(required)})
        self.payments.append(json.loads(base64.b64decode(header)))
        receipt = SettleResponse(success=True, transaction='0xabc', network=self.payments[-1]['accepted']['network'])
        return httpx.Response(200, text='paid', headers={'PAYMENT-RESPONSE': encode_payment_response_header(receipt)})


def recover(payment):
    auth = payment['payload']['authorization']
    fields = [('from', 'address'), ('to', 'address'), ('value', 'uint256'),
              ('validAfter', 'uint256'), ('validBefore', 'uint256'), ('nonce', 'bytes32')]
    message = encode_typed_data(
        domain_data={'name': 'USD Coin', 'version': '2', 'chainId': 8453, 'verifyingContract': USDC_BASE},
        message_types={'TransferWithAuthorization': [{'name': n, 'type': t} for n, t in fields]},
        message_data={n: int(auth[n]) if t == 'uint256' else auth[n] for n, t in fields},
    )
    return Account.recover_message(message, signature=payment['payload']['signature'])


async def test_pays_on_base_with_a_signature_usdc_would_accept():
    wallet = generate_wallet()['evm']
    shop = Shop(base_option())
    response = await pay('https://shop.test/a', wallet['private_key'], 'POST', json={'q': 1}, transport=shop.transport())

    assert response.status_code == 200
    assert payment_receipt(response).transaction == '0xabc'
    [payment] = shop.payments
    assert recover(payment) == wallet['address']
    assert payment['payload']['authorization']['to'] == SELLER
    assert payment['payload']['authorization']['value'] == '10000'
    assert shop.bodies[0] == shop.bodies[1] == b'{"q":1}'


async def test_refuses_to_sign_above_max_amount():
    shop = Shop(base_option('10001'))
    with pytest.raises(PaymentLimitError, match='exceeds max_amount 10000'):
        await pay('https://shop.test/a', generate_wallet()['evm']['private_key'], max_amount=10_000, transport=shop.transport())
    assert shop.payments == []


async def test_max_amount_allows_the_exact_price_and_picks_the_affordable_option():
    shop = Shop(base_option('50000'), base_option('10000'))
    await pay('https://shop.test/a', generate_wallet()['evm']['private_key'], max_amount='10000', transport=shop.transport())
    assert shop.payments[0]['payload']['authorization']['value'] == '10000'


async def test_default_limit_is_one_dollar():
    shop = Shop(base_option('1000001'))
    with pytest.raises(Exception, match='spend_controls'):
        await pay('https://shop.test/a', generate_wallet()['evm']['private_key'], transport=shop.transport())
    assert shop.payments == []


async def test_unknown_tokens_are_refused_even_with_a_cap():
    option = {**base_option('1'), 'asset': Account.create().address}
    shop = Shop(option)
    with pytest.raises(Exception, match='default assets'):
        await pay('https://shop.test/a', generate_wallet()['evm']['private_key'], max_amount=10, transport=shop.transport())
    assert shop.payments == []


@pytest.mark.parametrize('bad', [0.5, '0.5', '-1', -1, True, '$1'])
async def test_max_amount_must_be_atomic(bad):
    with pytest.raises(ValueError):
        await pay('https://shop.test/a', generate_wallet()['evm']['private_key'], max_amount=bad, transport=Shop().transport())


async def test_free_responses_pass_through_and_a_key_is_required():
    free = httpx.MockTransport(lambda request: httpx.Response(200, text='free'))
    response = await pay('https://shop.test/a', generate_wallet()['evm']['private_key'], transport=free)
    assert response.text == 'free' and payment_receipt(response) is None
    with pytest.raises(ValueError):
        await pay('https://shop.test/a', transport=free)


async def test_a_second_402_is_returned_after_one_payment():
    shop = Shop(base_option())
    refused = []

    def handle(request):
        if request.headers.get('PAYMENT-SIGNATURE'):
            refused.append(1)
            request = httpx.Request('GET', request.url)
        return shop.handle(request)

    response = await pay('https://shop.test/a', generate_wallet()['evm']['private_key'], transport=httpx.MockTransport(handle))
    assert response.status_code == 402 and refused == [1]


@pytest.fixture
def solana_rpc():
    """Answers only the reads needed to build a transfer: the USDC mint and a blockhash."""
    mint = bytearray(82)
    mint[44], mint[45] = 6, 1

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            call = json.loads(self.rfile.read(int(self.headers['content-length'])))
            if call['method'] == 'getAccountInfo':
                value = {'data': [base64.b64encode(bytes(mint)).decode(), 'base64'], 'executable': False,
                         'lamports': 1, 'owner': TOKEN_PROGRAM, 'rentEpoch': 0, 'space': 82}
            elif call['method'] == 'getLatestBlockhash':
                value = {'blockhash': str(Pubkey.new_unique()), 'lastValidBlockHeight': 1}
            else:
                raise AssertionError(call['method'])
            body = json.dumps({'jsonrpc': '2.0', 'id': call['id'], 'result': {'context': {'slot': 1}, 'value': value}}).encode()
            self.send_response(200)
            self.send_header('content-type', 'application/json')
            self.send_header('content-length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = HTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f'http://127.0.0.1:{server.server_port}'
    server.shutdown()


def solana_option(amount='10000'):
    return {
        'scheme': 'exact', 'network': SOLANA, 'asset': USDC_SOLANA, 'amount': amount, 'payTo': str(Keypair().pubkey()),
        'maxTimeoutSeconds': 60, 'extra': {'feePayer': str(Keypair().pubkey())},
    }


async def test_pays_on_solana_with_a_transfer_the_wallet_signed(solana_rpc):
    wallet = generate_wallet()['solana']
    shop = Shop(solana_option())
    response = await pay(
        'https://shop.test/a', solana_private_key=wallet['private_key'], max_amount=10_000,
        solana_rpc_url=solana_rpc, transport=shop.transport(),
    )
    assert response.status_code == 200

    tx = VersionedTransaction.from_bytes(base64.b64decode(shop.payments[0]['payload']['transaction']))
    keys = tx.message.account_keys
    payer = Pubkey.from_string(wallet['address'])
    assert payer in keys
    assert payer in [keys[i] for i, ok in enumerate(tx.verify_with_results()) if ok]
    transfers = [ix for ix in tx.message.instructions if str(keys[ix.program_id_index]) == TOKEN_PROGRAM]
    assert len(transfers) == 1
    assert bytes(transfers[0].data) == bytes([12]) + (10_000).to_bytes(8, 'little') + bytes([6])


async def test_solana_respects_max_amount_before_any_rpc_call():
    shop = Shop(solana_option('10001'))
    with pytest.raises(PaymentLimitError):
        await pay('https://shop.test/a', solana_private_key=generate_wallet()['solana']['private_key'],
                  max_amount=10_000, solana_rpc_url='http://127.0.0.1:1', transport=shop.transport())
    assert shop.payments == []


async def test_prefer_networks_chooses_the_chain(solana_rpc):
    wallet = generate_wallet()
    shop = Shop(base_option(), solana_option())
    keys = dict(private_key=wallet['evm']['private_key'], solana_private_key=wallet['solana']['private_key'],
                solana_rpc_url=solana_rpc, transport=shop.transport())
    await pay('https://shop.test/a', **keys)
    await pay('https://shop.test/a', prefer_networks=['solana:*'], **keys)
    assert [p['accepted']['network'] for p in shop.payments] == ['eip155:8453', SOLANA]
