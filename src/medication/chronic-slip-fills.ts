// One drug's records within a chronic slip's period, read as one continuing
// prescription (owner 2026-11-29：「三個月內後續一樣的藥 視為領藥不是重複用藥（但
// 自購藥不會出現在後面的領藥，這點要注意，不需要名單100%一樣）」).
//
// Per drug, by a shared NHI code: a later record of the same drug that starts
// while an earlier one's slip still covers is a fill of it, not a second
// prescription — a MediCloud later 慢連箋 fill, a pharmacy dispensing, or a
// renewal at the same institution. Each record then covers its supply, after
// what earlier fills left, until the next one starts; the latest covers what
// remains of the slip. Only one record of the drug reads as in use at a time.
// The same drug from another institution stays its own prescription, and a
// drug with no later record keeps its whole slip: self-paid drugs are never
// dispensed again, and inherit the fills of the slip written with them.
import { medicationClinicalDay, medicationSupplyEndDay, utcDay } from './calendar'
import { chronicSlipFills, isNhiDrugCodeSystem, sourceSelfPurchase } from './source'
import { medicationExpectedEnd, medicationFillEnd, medicationRecordedTreatmentEnd, medicationRefillDispenseDay, medicationSupplyStart, normalizeClinicalStatus } from './supply-window'

type Resource = Record<string, any>

const DAY_MS = 86400000
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)
const dayBefore = (day: string) => utcDay(dayMs(day) - DAY_MS)
const dayAfter = (day: string) => utcDay(dayMs(day) + DAY_MS)
const later = (left: string, right: string) => left > right ? left : right
const earlier = (left: string, right: string) => left < right ? left : right
const NOT_DISPENSED = new Set(['cancelled', 'entered-in-error', 'draft', 'on-hold', 'stopped'])

interface Fill {
  order: Resource
  patient: string
  written?: string
  start: string
  fillEnd: string
  fillDays: number
  slipEnd: string
  codes: string[]
  institution: string
  refillOf?: string
  /** The source wrote when this record's treatment ends; nothing lengthens it. */
  recordedEnd: boolean
}

function nhiCodes(order: Resource, medications: Map<string, Resource>): string[] {
  const concept = order.medicationCodeableConcept ?? medications.get(order.medicationReference?.reference)?.code
  return (concept?.coding ?? []).filter((coding: any) => isNhiDrugCodeSystem(coding?.system) && coding.code)
    .map((coding: any) => String(coding.code).trim().toUpperCase())
}

const institutionOf = (order: Resource) => String(order.requester?.display ?? '').normalize('NFKC').trim()
// A pharmacy dispenses a slip; it never writes one. No recorded requester says nothing.
const mayFill = (head: Fill, fill: Fill) => !fill.institution || /藥局|藥房/.test(fill.institution)
  || !head.institution || fill.institution === head.institution

/** Sets `_chronicSlipSupplyEnd` on each record of a drug that a chronic slip's period links, and on a self-paid drug written with a slip. */
export function linkChronicSlipFills(resources: Resource[]): Resource[] {
  const medications = new Map(resources.filter(resource => resource.resourceType === 'Medication')
    .map(resource => [`Medication/${resource.id}`, resource]))
  const orders = resources.filter(resource => resource.resourceType === 'MedicationRequest' && resource.subject?.reference)
  orders.forEach(order => { delete order._chronicSlipSupplyEnd })
  const fills: Fill[] = []
  for (const order of orders) {
    const start = medicationClinicalDay(medicationSupplyStart(order))
    const fillEnd = medicationFillEnd(order)
    const slipEnd = medicationExpectedEnd(order)
    const codes = nhiCodes(order, medications)
    if (NOT_DISPENSED.has(normalizeClinicalStatus(order.status)) || !start || !fillEnd || !slipEnd || !codes.length) continue
    fills.push({ order, patient: order.subject.reference, written: medicationClinicalDay(order.authoredOn), start, fillEnd, slipEnd, codes,
      fillDays: Math.round((dayMs(fillEnd) - dayMs(start)) / DAY_MS) + 1, institution: institutionOf(order),
      refillOf: medicationRefillDispenseDay(order) ? medicationClinicalDay(order.authoredOn) : undefined,
      recordedEnd: !!medicationRecordedTreatmentEnd(order) })
  }
  // A self-paid drug is not dispensed again; it lasts as long as the slip written with it.
  for (const fill of fills) {
    if (sourceSelfPurchase(fill.order) !== true || fill.recordedEnd || fill.slipEnd !== fill.fillEnd || fill.refillOf) continue
    const slip = fills.find(other => other !== fill && other.patient === fill.patient && other.written === fill.written
      && !other.refillOf && other.fillDays === fill.fillDays && other.slipEnd > other.fillEnd)
    const total = slip && chronicSlipFills(slip.order, slip.fillDays)
    const end = total && medicationSupplyEndDay(fill.start, fill.fillDays * total)
    if (end) { fill.slipEnd = end; fill.order._chronicSlipSupplyEnd = end }
  }
  type Chain = { head: Fill; members: Fill[]; supplied: string; slipEnd: string }
  const chains: Chain[] = []
  fills.sort((left, right) => left.start.localeCompare(right.start))
  for (const fill of fills) {
    const chain = chains.find(({ head, members, slipEnd }) => head.patient === fill.patient
      && head.codes.some(code => fill.codes.includes(code)) && fill.start > members[members.length - 1].start
      && (fill.refillOf ? fill.refillOf === head.written : fill.start <= slipEnd && mayFill(head, fill)))
    if (!chain) {
      chains.push({ head: fill, members: [fill], supplied: fill.fillEnd, slipEnd: fill.slipEnd })
      continue
    }
    // A fill picked up early adds its supply after what the earlier fills left.
    const carried = medicationSupplyEndDay(chain.supplied < fill.start ? fill.start : dayAfter(chain.supplied), fill.fillDays)
    const previous = chain.members[chain.members.length - 1]
    previous.order._chronicSlipSupplyEnd = earlier(chain.supplied, dayBefore(fill.start))
    chain.supplied = carried ? later(carried, fill.fillEnd) : fill.fillEnd
    chain.slipEnd = later(chain.slipEnd, fill.slipEnd)
    chain.members.push(fill)
  }
  for (const { members, supplied, slipEnd } of chains) {
    const last = members[members.length - 1]
    if (members.length > 1 && !last.recordedEnd) last.order._chronicSlipSupplyEnd = later(supplied, slipEnd)
  }
  return resources
}
