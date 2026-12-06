// A chronic slip's drugs and their later dispensings, read as one continuing
// prescription per drug. owner 2026-11-29：「三個月內後續一樣的藥 視為領藥不是重複用藥
// （但自購藥不會出現在後面的領藥，這點要注意，不需要名單100%一樣）」、「應該說開藥有慢簽的
// 那個診是A，領藥的是B，A>=B」.
//
// A is the visit that wrote the slip, B a later dispensing. A drug of B that is
// in A and starts within A's slip period is a fill of A's
// record, not a second prescription: a MediCloud later 慢連箋 fill, a pharmacy
// dispensing, a renewal at the same institution. Each record then covers its
// supply, after what earlier fills left, until the next one starts; the latest
// covers what remains of the slip, so one record of the drug is in use at a
// time. A drug of A missing from B (a self-paid one) keeps the whole slip; a
// drug of B not in A is its own prescription. The same drug written at another
// hospital is a fill only when that visit shares an ICD-10 diagnosis code with A
// (owner 2026-11-29：「如果ICD碼不一樣視為另一張處方」); without a diagnosis on
// either visit it is its own prescription.
//
// "In A" is the same NHI code, or the same ingredient, strength and dose form
// by the NHI drug master (owner 2026-11-29：「領藥處跟開藥處可能同成分的藥用的是不同
// 的廠牌，這樣也能被辨識嗎？」): unless the slip says 不得替代, a pharmacist may
// dispense another maker's product of the same ingredient, strength and dose
// form (三同), and each maker has its own NHI code. Without both terminology
// fields a record matches by its code alone.
import { medicationClinicalDay, medicationSupplyEndDay, utcDay } from './calendar'
import { medicationDrugTerminology } from './medication-knowledge'
import { organizationInstitutionName } from './source-complement'
import { isChronicPrescription } from './identity'
import { chronicSlipFills, hasExplicitChronicNote, isNhiDrugCodeSystem } from './source'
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
  /** NHI codes, and the 三同 key when the drug master gives one. */
  products: string[]
  institution: string
  visit?: string
  /** ICD-10 codes of the visit that wrote it, dots removed. */
  diagnoses: string[]
  refillOf?: string
  /** The source wrote when this record's treatment ends; nothing lengthens it. */
  recordedEnd: boolean
}

const normalized = (value: unknown) => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase() : ''

const MODIFIED_RELEASE = /持續|長效|緩釋|徐放|控釋|延長釋放|延遲釋放|腸溶|\b(?:LA|SR|XR|ER|CR|XL|CD|MR|LP|PR|DR|EC|ZOK|RETARD|DEPOT|PROLONGED|EXTENDED|SUSTAINED|CONTROLLED|MODIFIED|DELAYED)\b/

function products(order: Resource, medications: Map<string, Resource>, knowledge: Map<string, Resource>): string[] {
  const concept = order.medicationCodeableConcept ?? medications.get(order.medicationReference?.reference)?.code
  const codes = (concept?.coding ?? []).filter((coding: any) => isNhiDrugCodeSystem(coding?.system) && coding.code)
    .map((coding: any) => `code|${normalized(coding.code)}`)
  const terminology = order.drugTerminology ?? medicationDrugTerminology(order, knowledge)
  // A compound's ingredients in any order; the drug master lists them as each maker filed them.
  const ingredient = normalized(terminology?.ingredientText).split('+').map(part => part.trim()).filter(Boolean).sort().join('+')
  const doseForm = normalized(terminology?.doseForm)
  // The dose form field leaves out the release (持續性點眼液 and 點眼液 are both 點眼液劑); the product name says it.
  const names = [terminology?.officialNameZh, terminology?.officialNameEn, concept?.text, ...(concept?.coding ?? []).map((coding: any) => coding?.display)]
    .map(normalized).filter(Boolean)
  // Insulins of one ingredient and strength still differ by premix ratio (Mix 25, Mix 50), which the
  // drug master does not record: they match by their own code only.
  if (!ingredient || !doseForm || !names.length || ingredient.includes('INSULIN')) return codes
  const release = names.some(name => MODIFIED_RELEASE.test(name)) ? 'modified' : 'plain'
  return [...codes, `same|${ingredient}|${doseForm}|${release}`]
}

// The prescriber, failing one the institution of the visit it was written at.
const institutionOf = (order: Resource, byReference: Map<string, Resource>) => organizationInstitutionName(String(order.requester?.display
  || byReference.get(order.encounter?.reference)?.serviceProvider?.display || '').normalize('NFKC'))
// A pharmacy dispenses a slip; it never writes one. No recorded requester says nothing.
const mayFill = (head: Fill, fill: Fill, diagnoses: Set<string>) => !fill.institution || /藥局|藥房/.test(fill.institution)
  || !head.institution || fill.institution === head.institution
  || fill.diagnoses.some(code => diagnoses.has(code))

const ICD10_SYSTEMS = new Set(['http://hl7.org/fhir/sid/icd-10-cm', 'http://hl7.org/fhir/sid/icd-10',
  'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/icd-10-cm-2023-tw', 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/icd-10-cm-2014-tw'])

/** The visit's ICD-10 codes: the order's reasonCode, its Encounter's reasonCode and diagnosis Conditions,
 * and those of the MediCloud copy a hospital order was paired with. */
function diagnosesOf(order: Resource, byReference: Map<string, Resource>): string[] {
  const concepts = [order, ...(order._sourcePrescriptionRecords ?? [])].flatMap((record: Resource) => {
    const visit = byReference.get(record.encounter?.reference)
    return [...(record.reasonCode ?? []), ...(visit?.reasonCode ?? []),
      ...(visit?.diagnosis ?? []).map((item: any) => byReference.get(item?.condition?.reference)?.code)]
  })
  return [...new Set(concepts.flatMap((concept: any) => concept?.coding ?? [])
    .filter((coding: any) => ICD10_SYSTEMS.has(coding?.system) && typeof coding.code === 'string')
    .map((coding: any) => normalized(coding.code).replace(/\./g, ''))
    .filter((code: string) => /^[A-Z][0-9][A-Z0-9][A-Z0-9]{0,4}$/.test(code)))]
}

const isAcute = (order: Resource) => (order.courseOfTherapyType?.coding ?? []).some((coding: any) => coding?.code && coding.code !== 'continuous')

// A slip: a record that wrote later fills, also when the source recorded its treatment end (the end then
// limits the slip's own period, never what it says of its fills). A dispensing is not one.
const isSlip = (member: Fill) => !member.refillOf
  && (member.slipEnd > member.fillEnd || (chronicSlipFills(member.order, member.fillDays) ?? 1) > 1)

// The chain's latest slip, with its copies.
function latestSlips(steps: Fill[][]): Fill[] {
  const slips = steps.flat().filter(isSlip)
  const latest = slips.reduce((day, member) => later(day, member.start), '')
  return slips.filter(member => member.start === latest)
}

// The latest slip of a chain whose period a record starts in, with its copies.
function inEffect(steps: Fill[][], fill: Fill): Fill[] {
  const covering = steps.flat().filter(member => isSlip(member) && member.start <= fill.start && fill.start <= member.slipEnd)
  const latest = covering.reduce((day, member) => later(day, member.start), '')
  return covering.filter(member => member.start === latest)
}

// Written at the same visit: the same recorded encounter, or failing one, the same institution that day.
const sameVisit = (left: Fill, right: Fill) => left.patient === right.patient && left.written === right.written
  && (left.visit && right.visit ? left.visit === right.visit : !!left.institution && left.institution === right.institution)

/** Sets `_chronicSlipSupplyEnd` on a slip's drugs (A) and the later fills (B) linked to them. */
export function linkChronicSlipFills(resources: Resource[]): Resource[] {
  const medications = new Map(resources.filter(resource => resource.resourceType === 'Medication')
    .map(resource => [`Medication/${resource.id}`, resource]))
  const knowledge = new Map(resources.filter(resource => resource.resourceType === 'MedicationKnowledge')
    .map(resource => [resource.id, resource]))
  const byReference = new Map(resources.filter(resource => resource.resourceType === 'Encounter' || resource.resourceType === 'Condition')
    .map(resource => [`${resource.resourceType}/${resource.id}`, resource]))
  const orders = resources.filter(resource => resource.resourceType === 'MedicationRequest' && resource.subject?.reference)
  orders.forEach(order => { delete order._chronicSlipSupplyEnd })
  const fills: Fill[] = []
  for (const order of orders) {
    const start = medicationClinicalDay(medicationSupplyStart(order))
    const fillEnd = medicationFillEnd(order)
    const slipEnd = medicationExpectedEnd(order)
    const product = products(order, medications, knowledge)
    if (NOT_DISPENSED.has(normalizeClinicalStatus(order.status)) || !start || !fillEnd || !slipEnd) continue
    fills.push({ order, patient: order.subject.reference, written: medicationClinicalDay(order.authoredOn), start, fillEnd, slipEnd, products: product,
      fillDays: Math.round((dayMs(fillEnd) - dayMs(start)) / DAY_MS) + 1, institution: institutionOf(order, byReference), visit: order.encounter?.reference, diagnoses: diagnosesOf(order, byReference),
      refillOf: medicationRefillDispenseDay(order) ? medicationClinicalDay(order.authoredOn) : undefined,
      recordedEnd: !!medicationRecordedTreatmentEnd(order) })
  }
  // A drug of A with no fill count of its own (a self-paid one, never dispensed
  // again) lasts as long as the slip written with it, when each fill is as long.
  for (const fill of fills) {
    // A count the order states, none included, or an acute course, is its own.
    const ownCount = typeof fill.order.dispenseRequest?.numberOfRepeatsAllowed === 'number' || isAcute(fill.order)
    if (fill.recordedEnd || ownCount || fill.slipEnd !== fill.fillEnd || fill.refillOf) continue
    const slip = fills.find(other => other !== fill && sameVisit(other, fill)
      // Only a slip whose own record gives its fills, never one that took them from another; its own
      // recorded end limits only itself.
      && !other.refillOf && other.fillDays === fill.fillDays && (isChronicPrescription(other.order) || hasExplicitChronicNote(other.order))
      && (chronicSlipFills(other.order, other.fillDays) ?? 1) > 1)
    const total = slip && chronicSlipFills(slip.order, slip.fillDays)
    const end = total && medicationSupplyEndDay(fill.start, fill.fillDays * total)
    if (end) { fill.slipEnd = end; fill.order._chronicSlipSupplyEnd = end }
  }
  // Each step of a chain is one dispensing: its record, and copies of it (a hospital
  // order and its MediCloud copy that were not paired) starting the same day.
  type Chain = { head: Fill; steps: Fill[][]; supplied: string; slipEnd: string }
  const chains: Chain[] = []
  const sameDrug = (left: Fill, right: Fill) => left.patient === right.patient && left.products.some(key => right.products.includes(key))
  fills.sort((left, right) => left.start.localeCompare(right.start))
  // A record with no NHI code or 三同 key cannot be matched to another; it keeps its own supply.
  for (const fill of fills.filter(fill => fill.products.length)) {
    const copyOf = chains.find(({ steps }) => {
      const last = steps[steps.length - 1][0]
      // Two institutions' orders are two prescriptions, not one order's copies.
      return sameDrug(last, fill) && last.start === fill.start && last.written === fill.written && !last.refillOf === !fill.refillOf
        && (!last.institution || !fill.institution || last.institution === fill.institution)
    })
    if (copyOf) {
      copyOf.steps[copyOf.steps.length - 1].push(fill)
      copyOf.slipEnd = later(copyOf.slipEnd, fill.slipEnd)
      continue
    }
    const candidates = chains.filter(({ head, steps, slipEnd }) => sameDrug(head, fill) && fill.start > steps[steps.length - 1][0].start
      // A later fill names the day its slip was written: any slip in the chain, a renewal included.
      // Its institution and diagnoses are checked against that slip, not the chain's first.
      // A slip already renewed keeps its later fills apart, so they never cut the renewal short.
      && (fill.refillOf ? latestSlips(steps).some(member => member.written === fill.refillOf && mayFill(member, fill, new Set(member.diagnoses)))
        // Only a slip's drug has later fills; any other record is its own prescription.
        // An order written as an acute course is a prescription of its own, not a fill.
        // Its institution and diagnoses are checked against the latest slip in effect when it starts, and that slip's copies.
        : slipEnd > head.fillEnd && fill.start <= slipEnd && !isAcute(fill.order) && inEffect(steps, fill).some(member => mayFill(member, fill, new Set(member.diagnoses)))))
    // A later fill that names the visit of its slip belongs to that slip; failing one, a fill from the
    // institution that wrote a slip belongs to it before another sharing a diagnosis.
    const chain = candidates.find(({ steps }) => !!fill.refillOf && !!fill.visit
      && steps.flat().some(member => !member.refillOf && member.written === fill.refillOf && member.visit === fill.visit))
      ?? candidates.find(({ head }) => !!fill.institution && head.institution === fill.institution) ?? candidates[0]
    if (!chain) {
      chains.push({ head: fill, steps: [[fill]], supplied: fill.fillEnd, slipEnd: fill.slipEnd })
      continue
    }
    // A fill picked up early adds its supply after what the earlier fills left.
    const carried = medicationSupplyEndDay(chain.supplied < fill.start ? fill.start : dayAfter(chain.supplied), fill.fillDays)
    for (const previous of chain.steps[chain.steps.length - 1]) {
      const handover = earlier(chain.supplied, dayBefore(fill.start))
      previous.order._chronicSlipSupplyEnd = previous.recordedEnd ? earlier(previous.fillEnd, handover) : handover
    }
    // A recorded end is what this fill supplied; nothing carries past it.
    chain.supplied = carried && !fill.recordedEnd ? later(carried, fill.fillEnd) : fill.fillEnd
    chain.slipEnd = later(chain.slipEnd, fill.slipEnd)
    chain.steps.push([fill])
  }
  for (const { steps, supplied, slipEnd } of chains) {
    if (steps.length < 2) continue
    for (const last of steps[steps.length - 1]) if (!last.recordedEnd) last.order._chronicSlipSupplyEnd = later(supplied, slipEnd)
  }
  return resources
}
