// Pairs a VGH hospital order with its MediCloud copy of the same prescription and merges a confirmed
// pair into one record. Moved from 醫析 (src/infrastructure/fhir/services/medication-reconciliation.ts)
// in three PRs; until the last one, the helpers below have no caller yet.
import { isVghtpeSource, isMedcloudSource, isNhiDrugCodeSystem, sourceSelfPurchase, hasExplicitChronicNote, hasCloudCoverageDerivedStatus } from './source'
import { hospitalProductMatchesKnowledge, hospitalProductMayMatchKnowledge, hospitalProductMayMatchConcept } from './hospital-medication-product-match'
import { sharedPrescriptionIdentifier, conflictingSourceIdentifier, SOURCE_EVIDENCE_FIELDS } from './source-record-comparison'
import { extractFrequencyFromText } from './frequency-text'
import { medicationClinicalDay } from './calendar'
import { medicationRefillDispenseDay } from './supply-window'
import { vghtpeMedicationIdentityCodes } from './hospital-medication-index'

type Resource = Record<string, any>
const SOURCE_MODULE = 'https://cloud-wildcatch.invalid/fhir/CodeSystem/source-module'
const cloneSource = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
const hasValue = (value: any): boolean => value !== undefined && value !== null
  && (typeof value === 'string' ? value.trim().length > 0 : Array.isArray(value) ? value.length > 0
    : typeof value === 'object' ? Object.keys(value).length > 0 : true)

function conceptKey(concept: any): string | undefined {
  const codes = concept?.coding?.filter((coding: any) => coding?.code)
    .map((coding: any) => [coding.system ?? '', coding.code])
  return codes?.length ? JSON.stringify(codes) : concept?.text?.trim() || undefined
}

function quantityConflicts(left: any, right: any): boolean {
  if (!left || !right) return false
  if (left.value !== undefined && right.value !== undefined && left.value !== right.value) return true
  const leftUnit = left.code || left.unit
  const rightUnit = right.code || right.unit
  return !!leftUnit && !!rightUnit && leftUnit !== rightUnit
}

function frequencyConflicts(left: string, right: string): boolean {
  const parts = (value: string) => {
    const meal = value.match(/^(QD|BID|TID|QID)(AC|PC|CC)$/)
    return meal ? [meal[1], meal[2]] : [value, undefined]
  }
  const a = parts(left), b = parts(right)
  return a[0] !== b[0] || !!a[1] && !!b[1] && a[1] !== b[1]
}

// A frequency is one code word: the timing code itself, or a SIG field that
// holds nothing else (MediCloud records "QN" where the hospital records
// "1 CAP PO QN"). Decided by shape, not by a list of known codes, so every
// frequency the sources use compares the same way. Anything else is a SIG.
const frequencyCode = (value: unknown) => typeof value === 'string'
  && /^(?=.*[A-Z])[A-Z0-9]+$/i.test(value.trim()) ? value.trim().toUpperCase() : undefined

function frequencyKey(dosage: any): string | undefined {
  const codes = [...new Set((dosage?.timing?.code?.coding ?? [])
    .map((coding: any) => frequencyCode(coding.code)).filter(Boolean))]
  const repeat = dosage?.timing?.repeat
  let repeatCode: string | undefined
  if (repeat?.period === 1 && repeat.periodUnit === 'd') repeatCode = ({ 1: 'QD', 2: 'BID', 3: 'TID', 4: 'QID' } as Record<number, string>)[repeat.frequency]
  if (repeat?.frequency === 1 && repeat.periodUnit === 'h' && repeat.period > 0) repeatCode = `Q${repeat.period}H`
  if (!repeatCode && repeat?.frequency > 0 && repeat?.period > 0 && repeat.periodUnit) repeatCode = `repeat:${repeat.frequency}/${repeat.period}${repeat.periodUnit}`
  if (repeatCode && repeat.when?.length === 1 && ['AC', 'PC'].includes(repeat.when[0])) repeatCode += repeat.when[0]
  const values = [...new Set([...codes, repeatCode, frequencyCode(dosage?.timing?.code?.text),
    frequencyCode(dosage?.text), frequencyCode(extractFrequencyFromText(dosage?.text))].filter(Boolean))] as string[]
  return values.some(left => values.some(right => frequencyConflicts(left, right)))
    ? '!conflicting-source-frequency!' : values.find(value => /(?:AC|PC|CC)$/.test(value)) ?? values[0]
}
function hasConflict(hospital: Resource, cloud: Resource): boolean {
  // A self-pay addition and an insured claim may legitimately share a product
  // and visit. Never erase that distinction as a presumed source duplicate.
  if (sourceSelfPurchase(hospital) === true || sourceSelfPurchase(cloud) === true) return true
  for (const identifier of hospital.identifier ?? []) {
    if (!identifier.system || !identifier.value) continue
    const sameIssuer = (cloud.identifier ?? []).filter((other: any) => other.system === identifier.system && other.value)
    if (sameIssuer.length && !sameIssuer.some((other: any) => other.value === identifier.value)) return true
  }
  const known = (status: string | undefined) => !!status && status !== 'unknown'
  // IMUE0008's mapper computes active/completed from date + supply days; it
  // is not a source-reported stop/cancellation. Preserve hospital workflow
  // status while allowing two snapshots of the same order to be paired.
  const cloudCoverageStatus = [hospital.status, cloud.status].every((status) => ['active', 'completed'].includes(status))
    && cloud.meta?.tag?.some((tag: any) => tag.system === SOURCE_MODULE && String(tag.code).toUpperCase() === 'IMUE0008')
  if (hospital.status !== cloud.status && !cloudCoverageStatus
    && [hospital.status, cloud.status].some(status => ['stopped', 'cancelled', 'entered-in-error', 'on-hold', 'draft', 'completed'].includes(status))
    && (known(hospital.status) && known(cloud.status) || !sharedPrescriptionIdentifier(hospital, cloud))) return true
  if (known(hospital.status) && known(cloud.status) && hospital.status !== cloud.status && !cloudCoverageStatus) return true
  if (hospital.intent && cloud.intent && hospital.intent !== cloud.intent) return true
  for (const field of ['quantity', 'expectedSupplyDuration']) {
    if (quantityConflicts(hospital.dispenseRequest?.[field], cloud.dispenseRequest?.[field])) return true
  }
  for (const edge of ['start', 'end']) {
    const left = hospital.dispenseRequest?.validityPeriod?.[edge]
    const right = cloud.dispenseRequest?.validityPeriod?.[edge]
    if (left && right && left !== right
      && !(left.length === 10 || right.length === 10 ? medicationClinicalDay(left) !== undefined && medicationClinicalDay(left) === medicationClinicalDay(right) : Date.parse(left) === Date.parse(right))) return true
  }
  const hospitalTherapy = conceptKey(hospital.courseOfTherapyType)
  const cloudTherapy = conceptKey(cloud.courseOfTherapyType)
  if (hospitalTherapy && cloudTherapy && hospitalTherapy !== cloudTherapy) return true
  const hospitalDoses = hospital.dosageInstruction ?? []
  const cloudDoses = cloud.dosageInstruction ?? []
  // Multiple SIG lines cannot be paired by position across sources.
  if (hospitalDoses.length && cloudDoses.length && (hospitalDoses.length > 1 || cloudDoses.length > 1)) return true
  const left = hospitalDoses[0]
  const right = cloudDoses[0]
  if (left && right) {
    if (left.doseAndRate?.length && right.doseAndRate?.length
      && (left.doseAndRate.length > 1 || right.doseAndRate.length > 1)) return true
    if (quantityConflicts(left.doseAndRate?.[0]?.doseQuantity, right.doseAndRate?.[0]?.doseQuantity)) return true
    const aDose = left.doseAndRate?.[0], bDose = right.doseAndRate?.[0]
    const aType = conceptKey(aDose?.type), bType = conceptKey(bDose?.type)
    if (aType && bType && aType !== bType) return true
    if ((aDose?.doseRange && bDose?.doseQuantity) || (aDose?.doseQuantity && bDose?.doseRange)) return true
    const rateType = (dose: any) => ['rateQuantity', 'rateRatio', 'rateRange'].find(field => dose?.[field])
    const aRate = rateType(aDose), bRate = rateType(bDose)
    if (aRate && bRate && aRate !== bRate) return true
    if (quantityConflicts(aDose?.rateQuantity, bDose?.rateQuantity)) return true
    for (const part of ['numerator', 'denominator']) {
      if (quantityConflicts(aDose?.rateRatio?.[part], bDose?.rateRatio?.[part])) return true
    }
    for (const edge of ['low', 'high']) {
      if (quantityConflicts(aDose?.doseRange?.[edge], bDose?.doseRange?.[edge])) return true
      if (quantityConflicts(aDose?.rateRange?.[edge], bDose?.rateRange?.[edge])) return true
    }
    const leftFrequency = frequencyKey(left)
    const rightFrequency = frequencyKey(right)
    if ([leftFrequency, rightFrequency].includes('!conflicting-source-frequency!')) return true
    if (leftFrequency && rightFrequency && frequencyConflicts(leftFrequency, rightFrequency)) return true
    if (left.asNeededBoolean !== undefined && right.asNeededBoolean !== undefined && left.asNeededBoolean !== right.asNeededBoolean) return true
    for (const field of ['asNeededCodeableConcept', 'site', 'method']) {
      const a = conceptKey(left[field]), b = conceptKey(right[field])
      if (a && b && a !== b) return true
    }
    const instructions = (dose: any) => dose.additionalInstruction?.length
      ? JSON.stringify(dose.additionalInstruction.map(conceptKey).sort()) : undefined
    if (instructions(left) && instructions(right) && instructions(left) !== instructions(right)) return true
    if (left.patientInstruction && right.patientInstruction && left.patientInstruction.trim() !== right.patientInstruction.trim()) return true
    for (const field of ['maxDosePerAdministration', 'maxDosePerLifetime']) {
      if (quantityConflicts(left[field], right[field])) return true
    }
    for (const part of ['numerator', 'denominator']) {
      if (quantityConflicts(left.maxDosePerPeriod?.[part], right.maxDosePerPeriod?.[part])) return true
    }
    if (left.timing?.event?.length && right.timing?.event?.length
      && JSON.stringify([...left.timing.event].sort()) !== JSON.stringify([...right.timing.event].sort())) return true
    for (const [a, b] of [[conceptKey(left.route), conceptKey(right.route)],
      [leftFrequency && rightFrequency ? undefined : conceptKey(left.timing?.code), leftFrequency && rightFrequency ? undefined : conceptKey(right.timing?.code)],
      [left.timing?.repeat && JSON.stringify(left.timing.repeat), right.timing?.repeat && JSON.stringify(right.timing.repeat)]]) {
      if (a && b && a !== b) return true
    }
    // MediCloud may record only "QDPC" where the hospital records
    // "1 TAB PO QDPC". Compare that frequency with the structured frequency,
    // rather than treating the short frequency as a contradictory full SIG.
    const sig = (dose: any) => typeof dose.text === 'string' && !frequencyCode(dose.text)
      && !/^\s*(?:給藥總量|給藥日數|平均每日)/.test(dose.text)
      ? dose.text.trim() : undefined
    if (sig(left) && sig(right) && sig(left) !== sig(right)) return true
    if ((sig(left) && rightFrequency && !leftFrequency) || (sig(right) && leftFrequency && !rightFrequency)) return true
    // A full text SIG cannot be proven compatible with an unpaired structured
    // dose. Keep both sources instead of adding e.g. "2 TAB" to "1 TAB PO QD".
    if (sig(left) && !(aDose?.doseQuantity || aDose?.doseRange) && (bDose?.doseQuantity || bDose?.doseRange)
      || sig(right) && !(bDose?.doseQuantity || bDose?.doseRange) && (aDose?.doseQuantity || aDose?.doseRange)) return true
    if (sig(left) && !aRate && bRate || sig(right) && !bRate && aRate) return true
    for (const field of ['route', 'asNeededBoolean', 'asNeededCodeableConcept', 'site', 'method',
      'additionalInstruction', 'patientInstruction', 'maxDosePerAdministration', 'maxDosePerLifetime', 'maxDosePerPeriod']) {
      if (sig(left) && !hasValue(left[field]) && hasValue(right[field])
        || sig(right) && !hasValue(right[field]) && hasValue(left[field])) return true
    }
  }
  return false
}

function union(left: any[] = [], right: any[] = []): any[] {
  const seen = new Set<string>()
  return [...left, ...right].filter((item) => {
    const key = JSON.stringify(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
