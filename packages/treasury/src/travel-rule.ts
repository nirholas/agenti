/**
 * Travel Rule messages in IVMS101.2023, the interVASP data standard. Checks
 * the structure and constraints C1 to C9, C11 and C12 of the specification. C10
 * (the registration authority exists on the GLEIF list) is only checked for
 * format. This builds and checks the message: sending it to the other
 * provider, and knowing who your customer is, stays with you.
 */
import { z } from 'zod'

// ISO 3166-1 alpha-2, plus XX for an unknown country (constraint C3).
const COUNTRIES = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC ' +
    'CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD ' +
    'GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH ' +
    'KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW ' +
    'MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC ' +
    'SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY ' +
    'UZ VA VC VE VG VI VN VU WF WS XX YE YT ZA ZM ZW'
  ).split(' '),
)

const text = z.string().trim().min(1).max(500)
const country = z.string().refine((c) => COUNTRIES.has(c), 'C3: not an ISO 3166-1 alpha-2 country code')

const address = z
  .object({
    addressType: z.enum(['HOME', 'BIZZ', 'GEOG']),
    department: text.optional(),
    subDepartment: text.optional(),
    streetName: text.optional(),
    buildingNumber: text.optional(),
    buildingName: text.optional(),
    floor: text.optional(),
    postBox: text.optional(),
    room: text.optional(),
    postcode: text.optional(),
    townName: text,
    townLocationName: text.optional(),
    districtName: text.optional(),
    countrySubDivision: text.optional(),
    addressLine: z.array(text).max(7).optional(),
    country,
  })
  .strict()
  .refine((a) => Boolean(a.addressLine?.length || (a.streetName && (a.buildingName || a.buildingNumber))), 'C8: an address needs addressLine, or streetName with a building name or number')

const nationalIdentification = z
  .object({
    nationalIdentifier: text,
    nationalIdentifierType: z.enum(['ARNU', 'CCPT', 'RAID', 'DRLC', 'FIIN', 'TXID', 'SOCS', 'IDCD', 'LEIX', 'MISC']),
    countryOfIssue: country.optional(),
    registrationAuthority: z.string().regex(/^RA\d{6}$/, 'C10: a registration authority looks like RA000001').optional(),
  })
  .strict()

const localName = z.object({ primaryIdentifier: text, secondaryIdentifier: text.optional(), nameIdentifierType: z.enum(['ALIA', 'BIRT', 'MAID', 'LEGL', 'MISC']) }).strict()
const legalName = z.object({ legalPersonName: text, legalPersonNameIdentifierType: z.enum(['LEGL', 'SHRT', 'TRAD']) }).strict()

const naturalPerson = z
  .object({
    name: z
      .object({
        nameIdentifier: z
          .array(z.object({ primaryIdentifier: text, secondaryIdentifier: text.optional(), naturalPersonNameIdentifierType: z.enum(['ALIA', 'BIRT', 'MAID', 'LEGL', 'MISC']) }).strict())
          .min(1)
          .refine((names) => names.some((n) => n.naturalPersonNameIdentifierType === 'LEGL'), 'C6: one name must be the legal name (LEGL)'),
        localNameIdentifier: z.array(localName).optional(),
        phoneticNameIdentifier: z.array(localName).optional(),
      })
      .strict(),
    geographicAddress: z.array(address).optional(),
    nationalIdentification: nationalIdentification.optional(),
    customerIdentification: text.optional(),
    dateAndPlaceOfBirth: z
      .object({
        dateOfBirth: z.iso.date().refine((d) => Date.parse(d) < Date.now(), 'C2: the date of birth must be in the past'),
        placeOfBirth: text,
      })
      .strict()
      .optional(),
    countryOfResidence: country.optional(),
  })
  .strict()

const legalPerson = z
  .object({
    name: z
      .object({
        nameIdentifier: z
          .array(legalName)
          .min(1)
          .refine((names) => names.some((n) => n.legalPersonNameIdentifierType === 'LEGL'), 'C5: one name must be the legal name (LEGL)'),
        localNameIdentifier: z.array(legalName).optional(),
        phoneticNameIdentifier: z.array(legalName).optional(),
      })
      .strict(),
    geographicAddress: z.array(address).optional(),
    customerIdentification: text.optional(),
    nationalIdentification: nationalIdentification.optional(),
    countryOfRegistration: country.optional(),
  })
  .strict()
  .superRefine((person, ctx) => {
    const id = person.nationalIdentification
    if (!id) return
    const issue = (message: string): void => ctx.addIssue({ code: 'custom', path: ['nationalIdentification'], message })
    if (!['RAID', 'MISC', 'LEIX', 'TXID'].includes(id.nationalIdentifierType)) issue('C7: a legal person needs an identifier of type RAID, MISC, LEIX or TXID')
    if (id.countryOfIssue) issue('C9: a legal person must not have countryOfIssue')
    const isLei = id.nationalIdentifierType === 'LEIX'
    if (isLei === Boolean(id.registrationAuthority)) issue('C9: registrationAuthority is required unless the identifier is an LEI, and not allowed when it is')
    if (isLei && !isValidLei(id.nationalIdentifier)) issue('C11: the LEI is not valid')
  })

const person = z
  .object({ naturalPerson: naturalPerson.optional(), legalPerson: legalPerson.optional() })
  .strict()
  .refine((p) => Boolean(p.naturalPerson) !== Boolean(p.legalPerson), 'a person is either a naturalPerson or a legalPerson')

const originatorPerson = person.superRefine((p, ctx) => {
  const n = p.naturalPerson
  if (n && !n.geographicAddress?.length && !n.customerIdentification && !n.nationalIdentification && !n.dateAndPlaceOfBirth) {
    ctx.addIssue({ code: 'custom', message: 'C1: the originator needs an address, a customer id, a national id, or a date and place of birth' })
  }
  const l = p.legalPerson
  if (l && !l.geographicAddress?.some((a) => a.addressType === 'GEOG') && !l.customerIdentification && !l.nationalIdentification) {
    ctx.addIssue({ code: 'custom', message: 'C4: the originator company needs a GEOG address, a customer id or a national id' })
  }
})

export const travelRuleSchema = z
  .object({
    originator: z.object({ originatorPerson: z.array(originatorPerson).min(1), accountNumber: z.array(text).min(1) }).strict(),
    beneficiary: z.object({ beneficiaryPerson: z.array(person).min(1), accountNumber: z.array(text).min(1) }).strict(),
    originatingVASP: person,
    beneficiaryVASP: person.optional(),
    transferPath: z
      .object({ transferPath: z.array(z.object({ intermediaryVASP: person, sequence: z.number().int().min(0) }).strict()) })
      .strict()
      .refine((p) => p.transferPath.every((step, i) => step.sequence === i), 'C12: the transfer path must be numbered 0, 1, 2 in order')
      .optional(),
    payloadMetadata: z.object({ transliterationMethod: z.array(text).optional(), payloadVersion: z.literal('101.2023') }).strict(),
  })
  .strict()

export type TravelRuleMessage = z.infer<typeof travelRuleSchema>

export class TravelRuleError extends Error {
  constructor(readonly problems: string[]) {
    super(`Not a valid IVMS101 message: ${problems.join('; ')}`)
    this.name = 'TravelRuleError'
  }
}

/** Build a message. Throws with every problem when required information is missing. */
export function buildTravelRuleMessage(input: Omit<TravelRuleMessage, 'payloadMetadata'>): TravelRuleMessage {
  return parseTravelRuleMessage({ ...input, payloadMetadata: { payloadVersion: '101.2023' } })
}

/** Check a message you received. */
export function parseTravelRuleMessage(message: unknown): TravelRuleMessage {
  const result = travelRuleSchema.safeParse(message)
  if (!result.success) throw new TravelRuleError(result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`))
  return result.data
}

/** ISO 17442 format and its ISO 7064 check digits. */
export function isValidLei(lei: string): boolean {
  if (!/^[A-Z0-9]{18}\d{2}$/.test(lei)) return false
  const digits = [...lei].map((c) => parseInt(c, 36).toString()).join('')
  return BigInt(digits) % 97n === 1n
}
