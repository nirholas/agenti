import pytest

pytest.importorskip('crewai')

from agenti import generate_wallet  # noqa: E402
from agenti.tools import AgentiPayTool, agenti_tools  # noqa: E402
from agenti.tools import crewai as module  # noqa: E402


def test_the_model_sees_no_keys_or_limits():
    key = generate_wallet()['evm']['private_key']
    tool = agenti_tools(key, max_amount=5)[0]
    assert set(tool.args_schema.model_fields) == {'url', 'method'}
    assert key not in repr(tool) and key not in str(tool.model_dump()) and key not in tool.description


def test_pay_tool_forwards_keys_and_cap(monkeypatch):
    seen = {}

    async def fake_pay(url, private_key, **kwargs):
        import httpx

        seen.update(url=url, private_key=private_key, **kwargs)
        return httpx.Response(200, text='ok')

    monkeypatch.setattr(module, 'pay', fake_pay)
    tool = AgentiPayTool(private_key='0x1', solana_private_key='s', max_amount=7)
    assert tool.run(url='https://shop.test/a') == 'Status: 200\nok'
    assert seen == {'url': 'https://shop.test/a', 'private_key': '0x1', 'method': 'GET', 'solana_private_key': 's', 'max_amount': 7}
