import secrets

from eth_account import Account
from solders.keypair import Keypair


def generate_wallet() -> dict:
    """Create a new EVM and Solana wallet. The private keys are in the result, so store it safely."""
    return wallet_from_keys('0x' + secrets.token_hex(32), Keypair().secret().hex())


def wallet_from_keys(evm_private_key: str | None = None, solana_private_key: str | None = None) -> dict:
    """Build a wallet from keys you already hold. Only the halves you pass are present in the result."""
    wallet: dict = {}
    if evm_private_key:
        account = Account.from_key(evm_private_key)
        wallet['evm'] = {'address': account.address, 'private_key': evm_private_key}
    if solana_private_key:
        keypair = parse_solana_key(solana_private_key)
        wallet['solana'] = {'address': str(keypair.pubkey()), 'private_key': solana_private_key}
    return wallet


def parse_solana_key(private_key: str | bytes) -> Keypair:
    """
    Read a Solana key in any format the agenti tools write: a 32-byte seed in hex (what
    generate_wallet returns), a 64-byte secret key in hex, a base58 secret key (Phantom and the
    agenti MCP server), or raw bytes.
    """
    raw: bytes | None = None
    if isinstance(private_key, bytes):
        raw = private_key
    else:
        try:
            raw = bytes.fromhex(private_key.removeprefix('0x'))
        except ValueError:
            raw = None
    try:
        if raw is None:
            return Keypair.from_base58_string(private_key)
        if len(raw) == 32:
            return Keypair.from_seed(raw)
        return Keypair.from_bytes(raw)
    except BaseException as err:
        # solders raises a Rust panic type that is not an Exception, and its text can repeat the input.
        if isinstance(err, (KeyboardInterrupt, SystemExit)):
            raise
        raise ValueError('Not a valid Solana private key (expected 32 or 64 bytes as hex, or base58)') from None
