'use client'

import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import './money.css'

interface Totals { count: number; spentUsd: string; earnedUsd: string; netUsd: string; unconfirmed: number }
interface Group { key: string; count: number; spentUsd: string; earnedUsd: string; netUsd: string }
interface Item {
  id: string; at: number; direction: 'spend' | 'earn'; amountUsd: string; counterparty: string
  merchant?: string; category?: string; network: string; txHash?: string; confirmed: boolean
}
interface Data { totals: Totals; groups: Group[]; items: Item[] }

const GROUPS = { merchant: 'Service', counterparty: 'Address', category: 'Category', network: 'Network', agent: 'Agent', day: 'Day', month: 'Month' } as const
type GroupKey = keyof typeof GROUPS
const PERIODS = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['365', 'Last 12 months'], ['', 'All time']] as const
const TOKEN_KEY = 'agenti-dashboard-token'

const since = (days: string): string => (days ? `since=${new Date(Date.now() - Number(days) * 86_400_000).toISOString()}` : '')
const NETWORKS: Record<string, string> = {
  'eip155:1': 'Ethereum', 'eip155:10': 'Optimism', 'eip155:56': 'BNB Chain', 'eip155:137': 'Polygon', 'eip155:8453': 'Base',
  'eip155:42161': 'Arbitrum', 'eip155:43114': 'Avalanche', 'eip155:84532': 'Base Sepolia',
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': 'Solana', 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': 'Solana devnet',
}
const networkName = (id: string): string => NETWORKS[id] ?? id
const money = (value: string): string => (value.startsWith('-') ? `−$${value.slice(1)}` : `$${value}`)

export default function MoneyPage() {
  const [token, setToken] = useState('')
  const [draft, setDraft] = useState('')
  const [days, setDays] = useState('30')
  const [group, setGroup] = useState<GroupKey>('merchant')
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')

  useEffect(() => setToken(sessionStorage.getItem(TOKEN_KEY) ?? ''), [])

  const request = useCallback(async (path: string): Promise<Response> => {
    const response = await fetch(`/api/activity/${path}`, { headers: { authorization: `Bearer ${token}` } })
    if (response.status === 401) {
      sessionStorage.removeItem(TOKEN_KEY)
      setToken('')
      throw new Error('That token was not accepted.')
    }
    if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? `The server answered ${response.status}.`)
    return response
  }, [token])

  useEffect(() => {
    if (!token) return
    let current = true
    const query = since(days)
    Promise.all([request(`summary?${query}`), request(`groups/${group}?${query}`), request(`items?limit=100&${query}`)])
      .then(async ([totals, groups, items]) => {
        const next = { totals: await totals.json(), groups: await groups.json(), items: await items.json() } as Data
        if (current) { setData(next); setError('') }
      })
      .catch((err: Error) => { if (current) { setData(null); setError(err.message) } })
    return () => { current = false }
  }, [token, days, group, request])

  const signIn = (event: FormEvent): void => {
    event.preventDefault()
    sessionStorage.setItem(TOKEN_KEY, draft)
    setError('')
    setToken(draft)
    setDraft('')
  }

  const download = async (): Promise<void> => {
    try {
      const href = URL.createObjectURL(await (await request(`export.csv?${since(days)}`)).blob())
      const link = document.createElement('a')
      link.href = href
      link.download = 'agenti-activity.csv'
      link.click()
      URL.revokeObjectURL(href)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <main className="money">
      <header>
        <div>
          <a href="/">← Live view</a>
          <h1>Earnings and spending</h1>
        </div>
        {token && (
          <div className="controls">
            <label>Period
              <select value={days} onChange={(e) => setDays(e.target.value)}>
                {PERIODS.map(([value, label]) => <option key={label} value={value}>{label}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => void download()}>Download CSV</button>
          </div>
        )}
      </header>

      {error && <p role="alert" className="error">{error}</p>}

      {!token && (
        <form onSubmit={signIn}>
          <label>Dashboard token
            <input type="password" autoComplete="current-password" value={draft} onChange={(e) => setDraft(e.target.value)} required />
          </label>
          <button type="submit">Open</button>
        </form>
      )}

      {token && data && (
        <>
          <dl className="totals">
            <div><dt>Earned</dt><dd>{money(data.totals.earnedUsd)}</dd></div>
            <div><dt>Spent</dt><dd>{money(data.totals.spentUsd)}</dd></div>
            <div><dt>Net</dt><dd>{money(data.totals.netUsd)}</dd></div>
            <div><dt>Payments</dt><dd>{data.totals.count}</dd></div>
          </dl>
          {data.totals.unconfirmed > 0 && (
            <p className="note">Signed but never confirmed by the other side: {data.totals.unconfirmed}. The totals include these, because they can still settle.</p>
          )}

          <section>
            <div className="heading">
              <h2>Totals</h2>
              <label>Group by
                <select value={group} onChange={(e) => setGroup(e.target.value as GroupKey)}>
                  {Object.entries(GROUPS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
            {data.groups.length === 0 ? <p className="note">No payments in this period.</p> : (
              <div className="scroll">
                <table>
                  <thead><tr><th>{GROUPS[group]}</th><th className="num">Payments</th><th className="num">Earned</th><th className="num">Spent</th><th className="num">Net</th></tr></thead>
                  <tbody>
                    {data.groups.map((g) => (
                      <tr key={g.key}><td>{networkName(g.key)}</td><td className="num">{g.count}</td><td className="num">{money(g.earnedUsd)}</td><td className="num">{money(g.spentUsd)}</td><td className="num">{money(g.netUsd)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {data.items.length > 0 && (
            <section>
              <h2>Latest payments</h2>
              <div className="scroll">
                <table>
                  <thead><tr><th>Time</th><th>Type</th><th className="num">Amount</th><th>With</th><th>Network</th><th>Status</th></tr></thead>
                  <tbody>
                    {data.items.map((i) => (
                      <tr key={i.id}>
                        <td>{new Date(i.at).toLocaleString()}</td>
                        <td>{i.direction === 'earn' ? 'Earned' : 'Spent'}</td>
                        <td className="num">{money(i.amountUsd)}</td>
                        <td title={i.counterparty}>{i.merchant ?? `${i.counterparty.slice(0, 8)}…${i.counterparty.slice(-6)}`}</td>
                        <td title={i.network}>{networkName(i.network)}</td>
                        <td title={i.txHash}>{i.confirmed ? 'Confirmed' : 'Unconfirmed'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </main>
  )
}
