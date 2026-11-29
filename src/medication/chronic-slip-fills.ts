// One chronic slip's fills, read as one continuing prescription. MediCloud
// lists a later 慢連箋 fill under the visit that wrote the slip, beside the
// slip itself: the slip's supply counts every fill (28 天 × 3), so without
// this the slip and the fill a patient picked up later would both read as in
// use. Each fill now covers until the next one was dispensed, and the latest
// fill covers what remains of the slip.
import { medicationClinicalDay, utcDay } from './calendar'
import { isNhiDrugCodeSystem } from './source'
import { medicationExpectedEnd, medicationRefillDispenseDay } from './supply-window'

type Resource = Record<string, any>

const dayBefore = (day: string) => utcDay(Date.parse(`${day}T00:00:00Z`) - 86400000)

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
    if (!later.length || !slipEnd) continue
    slip._chronicSlipSupplyEnd = slipEnd < later[0].refill ? slipEnd : dayBefore(later[0].refill)
    later.forEach(({ order }, index) => {
      const own = medicationExpectedEnd(order)
      if (!own) return
      const next = later[index + 1]?.refill
      const end = next ? (own < next ? own : dayBefore(next)) : (own > slipEnd ? own : slipEnd)
      // A fill linked to more than one slip keeps the latest end it was given.
      if (!order._chronicSlipSupplyEnd || end > order._chronicSlipSupplyEnd) order._chronicSlipSupplyEnd = end
    })
  }
  return resources
}
