// Prescriptions apart from NHI remaining-supply records. Moved from 醫析
// (features/clinical-summary/medications/utils/remaining-supply.ts).
import { MEDCLOUD_SOURCE_MODULE_SYSTEM } from './fhir-urls'

type TaggedRecord = { meta?: { tag?: Array<{ system?: string; code?: string }> } }

export function medicationSourceModule(medication: TaggedRecord): string | undefined {
  const tag = medication.meta?.tag?.find((candidate) =>
    candidate.system === MEDCLOUD_SOURCE_MODULE_SYSTEM,
  )
  const code = tag?.code?.trim().toUpperCase()
  return code || undefined
}

/**
 * Compatibility guard for pre-0.8 bridge payloads that represented IMUE0120
 * as MedicationRequest. These records must never enter prescription views;
 * v0.8 renders only the canonical patient-level Basic summaries.
 */
export function isLegacyRemainingSupplyMedication(medication: TaggedRecord): boolean {
  return medicationSourceModule(medication) === 'IMUE0120'
}

/**
 * Keep reported IMUE0120 snapshots out of every prescription-only consumer.
 * The source module/structured extension is authoritative; dosage text such as
 * ASORDER is payload, not a safe classification signal.
 */
export function partitionMedicationRecords<T extends TaggedRecord>(medications: T[]): {
  prescriptions: T[]
  legacyRemainingSupply: T[]
} {
  const prescriptions: T[] = []
  const legacyRemainingSupply: T[] = []

  for (const medication of medications) {
    if (isLegacyRemainingSupplyMedication(medication)) legacyRemainingSupply.push(medication)
    else prescriptions.push(medication)
  }

  return { prescriptions, legacyRemainingSupply }
}
