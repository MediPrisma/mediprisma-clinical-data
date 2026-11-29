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

