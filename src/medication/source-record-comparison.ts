// How the import matches a hospital record with its MediCloud copy. Moved from 醫析
// (src/shared/utils/source-record-comparison.ts); the matching itself is
// reconcileMedicationRequests (medication-reconciliation.ts).

export interface SourceRecordComparison {
  status: 'candidate' | 'ambiguous' | 'confirmed'
  references: string[]
  warnings?: string[]
  sourceStatuses?: Array<{ reference: string; origin: 'hospital' | 'medcloud'; status: string; basis: 'source-status' | 'coverage-estimate' }>
}

/** App-only provenance. A contextual candidate is not proof of one event. */
export const SOURCE_EVIDENCE_FIELDS = new Set(['_sourceRecordComparison', '_sourcePrescriptionRecords', '_sourceEncounterRecords', '_reconciledSourceReferences', '_resolvedMedicationCodeableConcept'])

/** Only identifiers whose contract identifies a prescription, never a case,
 * patient or encounter identifier carried on a MedicationRequest. */
export function sharedPrescriptionIdentifier(left: any, right: any): boolean {
  const isPrescription = (identifier: any) => identifier.type?.coding?.some((coding: any) => coding.system === 'http://terminology.hl7.org/CodeSystem/v2-0203'
      && ['PLAC', 'FILL'].includes(coding.code))
  return (left.identifier ?? []).some((identifier: any) => identifier.system && identifier.value && isPrescription(identifier)
    && (right.identifier ?? []).some((other: any) => other.system === identifier.system && other.value === identifier.value && isPrescription(other)))
}

export function conflictingSourceIdentifier(left: any, right: any): boolean {
  return (left.identifier ?? []).some((identifier: any) => identifier.system && identifier.value
    && (right.identifier ?? []).some((other: any) => other.system === identifier.system && other.value)
    && !(right.identifier ?? []).some((other: any) => other.system === identifier.system && other.value === identifier.value))
}
