// A Bundle's medicines read as 醫析 reads them, for a reader without 醫析's clinical graph (the outpatient
// assistant): the medication steps of LocalBundleService.parse() in its order, on an already enriched
// Bundle (enrichBundleWithNhiDrugTerminology, '@mediprisma/clinical-data/enrichment').
//
// What parse() does across the whole record stays in 醫析 (owner 2026-11-29: 「A' 只搬用藥」): source
// graph reconciliation and canonical ids, patient scope, outpatient visit merging, reference displays,
// claim and Roche expansion. A record those steps change (a duplicated capture, merged visits) can read
// differently here; 醫析's comparison test pins that its medication fixtures read the same.
import { reconcileMedicationRequests } from './medication-reconciliation'
import {
  attachEncounterRefsForMeds,
  medicationEncounterIndex,
  medicationRecordOf,
  normalizeMedicationStatement,
  resolveMedicationReference,
  stampMedicationRequest,
} from './medication-records'
import { partitionMedicationRecords } from './partition'
import { medicationCheckRows, type MedicationCheckRow, type MedicationCheckRowOptions } from './medication-check-rows'

type Resource = Record<string, any>

/** The mapped medication records (medicationRecordOf), MedicationRequests then MedicationStatements, as parse() lists them. */
export function medicationRecordsFromBundle(bundle: { entry?: unknown; timestamp?: unknown }): any[] {
  // reconcileMedicationRequests writes onto the records it merges; 醫析 reconciles a cloned graph, so the
  // caller's Bundle is copied here and a second read starts from the same source records.
  const resources = (Array.isArray(bundle.entry) ? bundle.entry : [])
    .map((entry: any) => entry?.resource)
    .filter((resource: unknown): resource is Resource => Boolean(resource) && typeof resource === 'object')
    .map((resource) => structuredClone(resource))
  const entries = reconcileMedicationRequests(resources)
  const byType = (type: string) => entries.filter((resource) => resource.resourceType === type)
  const sourceCapturedAt = typeof bundle.timestamp === 'string' ? bundle.timestamp : undefined
  const encounterByDateProvider = medicationEncounterIndex(byType('Encounter'))
  const medicationMap = new Map(byType('Medication').map((medication) => [medication.id, medication]))
  const knowledgeById = new Map(byType('MedicationKnowledge').map((resource) => [resource.id, resource]))
  const statements = byType('MedicationStatement')
    .map((statement) => normalizeMedicationStatement(resolveMedicationReference(statement, medicationMap), sourceCapturedAt))
  const requests = byType('MedicationRequest')
    .map((request) => stampMedicationRequest(request, resolveMedicationReference(request, medicationMap), knowledgeById, sourceCapturedAt))
  return attachEncounterRefsForMeds([...requests, ...statements], encounterByDateProvider).map(medicationRecordOf)
}

/** The rows 醫析's 安全 tab sends for this Bundle: its prescriptions (no NHI remaining-supply records), as medicationCheckRows builds them. */
export function medicationCheckRowsFromBundle(bundle: { entry?: unknown; timestamp?: unknown }, options: MedicationCheckRowOptions): MedicationCheckRow[] {
  return medicationCheckRows(partitionMedicationRecords(medicationRecordsFromBundle(bundle)).prescriptions, options)
}
