import { describe, expect, it } from 'vitest'
import { assertPayee, isBlockedPayee } from '../index.js'

const BURNED = '0x40252CFDF8B20Ed757D61ff157719F33Ec332402'

describe('payees', () => {
  it('refuses the burned address in any case', () => {
    expect(isBlockedPayee(BURNED.toLowerCase())).toBe(true)
    expect(() => assertPayee(BURNED)).toThrow(/burned/)
    expect(() => assertPayee(BURNED.toUpperCase().replace('0X', '0x'))).toThrow(/burned/)
  })
  it('has no default: a missing or malformed payee fails closed', () => {
    for (const bad of [undefined, '', '  ', 'not-an-address', '0x1234']) expect(() => assertPayee(bad)).toThrow()
  })
  it('accepts an ordinary EVM or Solana address', () => {
    expect(() => assertPayee('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')).not.toThrow()
    expect(() => assertPayee('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM')).not.toThrow()
  })
})
