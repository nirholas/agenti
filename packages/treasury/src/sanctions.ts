/**
 * Screening against the sanctioned crypto addresses that the US Treasury
 * (OFAC) publishes in the SDN list. Uses the official XML file. The CSV file
 * cuts long entries short and misses many addresses.
 */
import { closeSync, existsSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { normalizeAddress } from './canonical.js'

export const OFAC_SDN_URL = 'https://www.treasury.gov/ofac/downloads/sdn.xml'

export interface SanctionedAddress {
  address: string
  /** Currency label used by OFAC, for example "ETH" or "SOL". */
  currency: string
  /** OFAC's id for the person or group. */
  entityId: string
  entity: string
  programs: string[]
}

const listSchema = z.object({
  version: z.literal(1),
  published: z.string(),
  fetchedAt: z.number(),
  entities: z.number().int().positive(),
  addresses: z
    .array(z.object({ address: z.string().min(1), currency: z.string(), entityId: z.string(), entity: z.string(), programs: z.array(z.string()) }))
    .min(1),
})
export type SanctionsList = z.infer<typeof listSchema>

export class SanctionsUnavailableError extends Error {
  constructor(reason: string) {
    super(`Sanctions screening is not available: ${reason}. Treat the address as not screened and do not pay it.`)
    this.name = 'SanctionsUnavailableError'
  }
}

export class SanctionedAddressError extends Error {
  constructor(readonly match: SanctionedAddress) {
    super(`${match.address} is on the OFAC SDN list (${match.entity}, ${match.programs.join(', ')})`)
    this.name = 'SanctionedAddressError'
  }
}

export interface SanctionsOptions {
  /** File that keeps the parsed list between runs. */
  file?: string
  url?: string
  /** Refuse to screen with a list fetched longer ago than this. Default 24 hours. */
  maxAgeMs?: number
  fetch?: typeof globalThis.fetch
  now?: () => number
}

export class SanctionsScreener {
  private list: SanctionsList | undefined
  private refreshing: Promise<SanctionsList> | undefined
  private readonly now: () => number
  private readonly maxAgeMs: number

  constructor(private readonly options: SanctionsOptions = {}) {
    this.now = options.now ?? Date.now
    this.maxAgeMs = options.maxAgeMs ?? 24 * 60 * 60 * 1000
    if (options.file && existsSync(options.file)) {
      const parsed = listSchema.safeParse(safeJson(readFileSync(options.file, 'utf8')))
      // A damaged cache is the same as no list: screening waits for a fresh download.
      if (parsed.success) this.list = parsed.data
    }
  }

  /** Download the official list (about 30 MB). Keeps the old list when the new one fails a check. */
  async refresh(): Promise<SanctionsList> {
    this.refreshing ??= this.download().finally(() => (this.refreshing = undefined))
    return this.refreshing
  }

  /** Load the list when it is missing or old. Call before `screen`, for example on a timer. */
  async ensureFresh(): Promise<void> {
    if (!this.usable()) await this.refresh()
  }

  /** The match, or undefined when the address is not listed. Throws when there is no current list. */
  screen(address: string): SanctionedAddress | undefined {
    if (!this.list) throw new SanctionsUnavailableError('no list has been loaded')
    if (!this.usable()) throw new SanctionsUnavailableError(`the list was fetched ${new Date(this.list.fetchedAt).toISOString()} and is too old`)
    const wanted = normalizeAddress(address)
    if (!wanted) throw new SanctionsUnavailableError('the address is empty')
    return this.list.addresses.find((a) => a.address === wanted)
  }

  /** Refresh if needed, then throw when the address is listed. Pass as `screenRecipient` to guarded pay. */
  readonly assertClear = async (address: string): Promise<void> => {
    try {
      await this.ensureFresh()
    } catch (err) {
      throw err instanceof SanctionsUnavailableError ? err : new SanctionsUnavailableError(err instanceof Error ? err.message : String(err))
    }
    const match = this.screen(address)
    if (match) throw new SanctionedAddressError(match)
  }

  status(): { loaded: boolean; current: boolean; published?: string; fetchedAt?: string; addresses?: number } {
    return this.list
      ? { loaded: true, current: this.usable(), published: this.list.published, fetchedAt: new Date(this.list.fetchedAt).toISOString(), addresses: this.list.addresses.length }
      : { loaded: false, current: false }
  }

  private usable(): boolean {
    if (!this.list) return false
    const age = this.now() - this.list.fetchedAt
    return age >= 0 && age <= this.maxAgeMs
  }

  private async download(): Promise<SanctionsList> {
    const response = await (this.options.fetch ?? globalThis.fetch)(this.options.url ?? OFAC_SDN_URL, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new SanctionsUnavailableError(`the download answered ${response.status}`)
    const list: SanctionsList = { version: 1, fetchedAt: this.now(), ...parseSdnXml(await response.text()) }
    if (this.options.file) {
      const temp = `${this.options.file}.${randomUUID()}.tmp`
      const fd = openSync(temp, 'wx', 0o600)
      try {
        writeSync(fd, JSON.stringify(list))
      } finally {
        closeSync(fd)
      }
      renameSync(temp, this.options.file)
    }
    this.list = list
    return list
  }
}

/** Read addresses from OFAC's SDN.XML. Throws when the file is cut short or its record count does not add up. */
export function parseSdnXml(xml: string): Omit<SanctionsList, 'version' | 'fetchedAt'> {
  const published = /<Publish_Date>([^<]+)<\/Publish_Date>/.exec(xml)?.[1]
  const expected = Number(/<Record_Count>(\d+)<\/Record_Count>/.exec(xml)?.[1])
  if (!published || !expected) throw new SanctionsUnavailableError('the file is not an SDN list')

  const addresses: SanctionedAddress[] = []
  let entities = 0
  for (const part of xml.split('<sdnEntry>').slice(1)) {
    const end = part.indexOf('</sdnEntry>')
    if (end === -1) throw new SanctionsUnavailableError('the file is incomplete')
    const entry = part.slice(0, end)
    entities += 1
    if (!entry.includes('Digital Currency Address')) continue
    const field = (name: string): string | undefined => new RegExp(`<${name}>([^<]*)</${name}>`).exec(entry)?.[1]
    const entity = [field('firstName'), field('lastName')].filter(Boolean).map((v) => decode(v!)).join(' ')
    const programs = [...entry.matchAll(/<program>([^<]+)<\/program>/g)].map((m) => decode(m[1]!))
    for (const id of entry.matchAll(/<idType>\s*Digital Currency Address\s*-\s*([^<]+?)\s*<\/idType>\s*<idNumber>\s*([^<]+?)\s*<\/idNumber>/g)) {
      addresses.push({ address: normalizeAddress(decode(id[2]!)), currency: id[1]!, entityId: field('uid') ?? '', entity, programs })
    }
  }
  if (entities !== expected) throw new SanctionsUnavailableError(`the file has ${entities} entries but announces ${expected}`)
  const mentioned = xml.split('<idType>Digital Currency Address').length - 1
  if (addresses.length === 0 || addresses.length !== mentioned) throw new SanctionsUnavailableError(`only ${addresses.length} of ${mentioned} listed addresses could be read`)
  return { published, entities, addresses }
}

function decode(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}
