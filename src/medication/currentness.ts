// Whether a medication record is still in use, from its status and supply
// window. Moved from 醫析 (src/core/utils/clinical-context-selection.utils.ts);
// selecting records for the AI context stays in 醫析.
import { medicationClinicalTimestamp } from './calendar'
import { isVghtpeSource } from './source'
import {
  isParsableDay,
  medicationExpectedEnd,
  medicationExpectedEndTimestamp,
  medicationExpectedStartTimestamp,
  normalizeClinicalStatus,
} from './supply-window'

export type MedicationCurrentnessBasis =
  | 'source-status'
  | 'source-status-and-supply-window'
  | 'supply-window'
  | 'insufficient-status-and-supply'
  | 'conflicting-source-status'

export interface MedicationCurrentnessAssessment {
  current: boolean
  uncertain: boolean
  basis: MedicationCurrentnessBasis
}

/**
 * Resolve currentness from source-authored fields without rewriting status.
 *
 * MediCloud medication records use `unknown` as their normal lifecycle status.
 * When those records carry enough source timing to calculate a supply end, the
 * supply window is authoritative for whether the prescription still covers the
 * current date. Only a missing/unknown status with no computable supply end is
 * genuinely unresolved. Explicit negative statuses always remain not current.
 */
export function assessMedicationCurrentness(
  medication: any,
  nowMs: number,
): MedicationCurrentnessAssessment {
  const status = normalizeClinicalStatus(medication?.status)
  const end = medicationExpectedEnd(medication)
  const endMs = medicationExpectedEndTimestamp(medication)
  // A supply window covers today only once it has begun.
  const authoredStartMs = medicationExpectedStartTimestamp(medication)
  const validityStart = medication?.dispenseRequest?.validityPeriod?.start
  const startMs = Number.isFinite(authoredStartMs) ? authoredStartMs
    : typeof validityStart === 'string' && isParsableDay(validityStart) ? medicationClinicalTimestamp(validityStart) : NaN
  const supplyWindowOpen = endMs !== undefined && nowMs <= endMs && !(Number.isFinite(startMs) && nowMs < startMs)
  if (status === 'completed' && (medication?._sourceResourceType === 'MedicationStatement' || medication?.resourceType === 'MedicationStatement')) {
    return { current: false, uncertain: false, basis: 'source-status' }
  }
  if (medication?._sourceRecordComparison?.warnings?.includes('source-status-conflict')
    && !isVghtpeSource(medication)
    && !['draft', 'on-hold', 'stopped', 'cancelled', 'entered-in-error', 'ended', 'not-taken'].includes(status)
    && (!end || supplyWindowOpen)) {
    return { current: false, uncertain: false, basis: 'source-status' }
  }

  if (!status || status === 'unknown') {
    if (!end) {
      return {
        current: false,
        uncertain: true,
        basis: 'insufficient-status-and-supply',
      }
    }
    return {
      current: supplyWindowOpen,
      uncertain: false,
      basis: 'supply-window',
    }
  }

  if (['draft', 'on-hold', 'stopped', 'cancelled', 'entered-in-error', 'ended'].includes(status)) {
    return { current: false, uncertain: false, basis: 'source-status' }
  }
  if (status !== 'active' && status !== 'completed') {
    return { current: false, uncertain: false, basis: 'source-status' }
  }

  if (!end) {
    const dosage = medication?.dosageInstruction?.[0] || medication?.dosage?.[0]
    if (medication?.dispenseRequest?.expectedSupplyDuration || dosage?.timing?.repeat?.boundsDuration
      || medication?.dispenseRequest?.validityPeriod?.end) {
      return { current: false, uncertain: true, basis: 'insufficient-status-and-supply' }
    }
    return {
      current: status === 'active',
      uncertain: false,
      basis: 'source-status',
    }
  }

  return {
    current: supplyWindowOpen,
    uncertain: false,
    basis: 'source-status-and-supply-window',
  }
}

export function isMedicationCurrentlyInUse(medication: any, nowMs: number): boolean {
  return assessMedicationCurrentness(medication, nowMs).current
}

export function isMedicationCurrentnessUncertain(medication: any, nowMs: number): boolean {
  return assessMedicationCurrentness(medication, nowMs).uncertain
}

export function isChronicMedicationRecord(medication: any): boolean {
  const coding = medication?.courseOfTherapyType?.coding
  return Array.isArray(coding) && coding.some((item: any) => item?.code === 'continuous')
}

/**
 * Statuses that say the order never actually reached the patient. The floor
 * fills the list with what was most recently DISPENSED, so a draft, a hold, a
 * cancellation or a retraction can never take one of its slots — it would be
 * presented as a medicine the patient had been taking until recently.
 * `stopped`/`completed`/`ended` are absent on purpose: those orders did run.
 */
const NEVER_DISPENSED_STATUSES = new Set(['draft', 'on-hold', 'cancelled', 'entered-in-error'])

/**
 * A record that reached the patient and whose estimated supply has run out —
 * the only kind a latest-known fill may present as "supply ended". A never-
 * dispensed order is not one, and neither is a record with no supply estimate
 * (its state is unknown, not ended).
 */
export function isLapsedDispensing(medication: any, nowMs: number): boolean {
  if (NEVER_DISPENSED_STATUSES.has(normalizeClinicalStatus(medication?.status))) return false
  if (medication?._sourceRecordComparison?.warnings?.includes('source-status-conflict') && !isVghtpeSource(medication)) return false
  const end = medicationExpectedEndTimestamp(medication)
  return end !== undefined && nowMs > end
}
