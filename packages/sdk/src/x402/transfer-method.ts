import type { TokenInfo } from '@agenti/core'

/** Keys of the official x402 extensions that let a facilitator pay for the Permit2 approval. */
export const EIP2612_GAS_SPONSORING = 'eip2612GasSponsoring'
export const ERC20_APPROVAL_GAS_SPONSORING = 'erc20ApprovalGasSponsoring'

/**
 * The `extra` an x402 requirement needs so a payer can authorize this token.
 * EIP-3009 where the contract has it, Permit2 everywhere else.
 */
export function transferMethodExtra(token: TokenInfo): Record<string, string> {
  if (token.eip3009 && token.domain) return { name: token.domain.name, version: token.domain.version }
  return {
    assetTransferMethod: 'permit2',
    // The domain lets the payer sign an EIP-2612 permit for the Permit2 approval.
    ...(token.eip2612 && token.domain ? { name: token.domain.name, version: token.domain.version } : {}),
  }
}

/** The extension declarations that let a first-time payer skip the Permit2 approval transaction. */
export function gasSponsoringExtensions(token: TokenInfo, offered: readonly string[]): Record<string, unknown> {
  if (token.eip3009 && token.domain) return {}
  const declare = (key: string, description: string) => (offered.includes(key) ? { [key]: { info: { description, version: '1' }, schema: {} } } : {})
  return {
    ...(token.eip2612 && token.domain ? declare(EIP2612_GAS_SPONSORING, 'EIP-2612 permit for Permit2, submitted by the facilitator') : {}),
    ...declare(ERC20_APPROVAL_GAS_SPONSORING, 'ERC-20 approval for Permit2, gas paid by the facilitator'),
  }
}
