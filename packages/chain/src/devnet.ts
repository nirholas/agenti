import { zeroAddress } from 'viem'
import type { Address, Hex } from 'viem'
import { AGENTI_CHAIN_ID, agentiChainConfig, BLOCK_INTERVAL_MS } from './config.js'

/** Pinned so every run is the same node. */
export const NITRO_IMAGE = 'offchainlabs/nitro-node:v3.13.0-b72783f-slim'

/** The account Nitro funds in dev mode. Its key is published in Nitro's documentation: devnet only. */
export const DEVNET_ACCOUNT: { address: Address; privateKey: Hex } = {
  address: '0x3f1Eae7D46d88F08fc2F8ed27FCb2AB183EB2d0E',
  privateKey: '0xb6b15c8cb491557369f3c7d2c287b053eb229daa9c22138887752191c9520659',
}

/** `docker run` arguments for a single sequencer that runs Agenti Chain's own genesis configuration. */
export function devnetDockerArgs(options: { name?: string; port?: number } = {}): string[] {
  const port = options.port ?? 18547
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`Invalid port ${port}`)
  const info = [{
    'chain-id': AGENTI_CHAIN_ID,
    'parent-chain-id': 421614,
    'parent-chain-is-arbitrum': true,
    'chain-name': 'agenti-devnet',
    'chain-config': agentiChainConfig(DEVNET_ACCOUNT.address),
    rollup: {
      bridge: zeroAddress, inbox: zeroAddress, 'sequencer-inbox': zeroAddress, rollup: zeroAddress,
      'validator-utils': zeroAddress, 'validator-wallet-creator': zeroAddress, 'deployed-at': 0,
    },
  }]
  return [
    'run', '-d', '--rm', '--name', options.name ?? 'agenti-devnet',
    // Loopback only: the dev account's key is public.
    '-p', `127.0.0.1:${port}:8547`,
    NITRO_IMAGE, '--dev',
    `--chain.id=${AGENTI_CHAIN_ID}`, `--chain.info-json=${JSON.stringify(info)}`,
    '--http.addr=0.0.0.0', '--http.port=8547', '--http.vhosts=*', '--http.api=net,web3,eth',
    `--execution.sequencer.max-block-speed=${BLOCK_INTERVAL_MS}ms`,
  ]
}
