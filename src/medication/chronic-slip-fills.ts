// One chronic slip's fills, read as one continuing prescription. MediCloud
// lists a later 慢連箋 fill under the visit that wrote the slip, beside the
// slip itself: the slip's supply counts every fill (28 天 × 3), so without
// this the slip and the fill a patient picked up later would both read as in
// use. Each fill covers its supply, after what earlier fills left, until the
// next one was dispensed; the latest fill covers what remains of the slip.
import { medicationClinicalDay, medicationSupplyEndDay, utcDay } from './calendar'
import { isNhiDrugCodeSystem } from './source'
import { medicationExpectedEnd, medicationFillEnd, medicationRefillDispenseDay } from './supply-window'

type Resource = Record<string, any>

const DAY_MS = 86400000
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)
const dayBefore = (day: string) => utcDay(dayMs(day) - DAY_MS)
const dayAfter = (day: string) => utcDay(dayMs(day) + DAY_MS)
const daysBetween = (from: string, to: string) => Math.round((dayMs(to) - dayMs(from)) / DAY_MS)

function nhiCodes(order: Resource, medications: Map<string, Resource>): string[] {
  const concept = order.medicationCodeableConcept ?? medications.get(order.medicationReference?.reference)?.code
  return (concept?.coding ?? []).filter((coding: any) => isNhiDrugCodeSystem(coding?.system) && coding.code)
    .map((coding: any) => String(coding.code).trim().toUpperCase())
}

/** Sets `_chronicSlipSupplyEnd` on a slip and its later fills (same patient, written the same day, a shared NHI code). */
export function linkChronicSlipFills(resources: Resource[]): Resource[] {
  const medications = new Map(resources.filter(resource => resource.resourceType === 'Medication')
    .map(resource => [`Medication/${resource.id}`, resource]))
  const orders = resources.filter(resource => resource.resourceType === 'MedicationRequest' && resource.subject?.reference)
  orders.forEach(order => { delete order._chronicSlipSupplyEnd })
  const fills = orders.map(order => ({ order, refill: medicationRefillDispenseDay(order) }))
    .filter((fill): fill is { order: Resource; refill: string } => !!fill.refill)
  if (!fills.length) return resources
  const keyOf = (order: Resource) => [order.subject.reference, medicationClinicalDay(order.authoredOn)]
  for (const slip of orders) {
    if (medicationRefillDispenseDay(slip)) continue
    const [patient, written] = keyOf(slip)
    const codes = new Set(nhiCodes(slip, medications))
    const later = fills.filter(({ order }) => { const [p, w] = keyOf(order); return p === patient && w === written })
      .filter(({ order }) => nhiCodes(order, medications).some(code => codes.has(code)))
      .sort((left, right) => left.refill.localeCompare(right.refill))
    const slipEnd = medicationExpectedEnd(slip)
    let supplied = medicationFillEnd(slip)
    if (!later.length || !slipEnd || !supplied) continue
    slip._chronicSlipSupplyEnd = supplied < later[0].refill ? supplied : dayBefore(later[0].refill)
    for (const [index, { order, refill }] of later.entries()) {
      const own = medicationFillEnd(order)
      if (!own) break
      // A fill picked up early adds its supply after what the earlier fills left.
      const carried = medicationSupplyEndDay(supplied < refill ? refill : dayAfter(supplied), daysBetween(refill, own) + 1)
      supplied = carried && carried > own ? carried : own
      const next = later[index + 1]?.refill
      const end = next ? (supplied < next ? supplied : dayBefore(next)) : (supplied > slipEnd ? supplied : slipEnd)
      // A fill linked to more than one slip keeps the latest end it was given.
      if (!order._chronicSlipSupplyEnd || end > order._chronicSlipSupplyEnd) order._chronicSlipSupplyEnd = end
    }
  }
  return resources
}
