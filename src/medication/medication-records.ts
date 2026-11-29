// The medication steps of 醫析's LocalBundleService.parse() (src/infrastructure/fhir/services/
// local-bundle.service.ts) and FhirMapper.toMedication (src/infrastructure/fhir/mappers/fhir.mapper.ts),
// moved as they are so 醫析 and the outpatient assistant read a Bundle's medicines the same way. What
// parse() reads from the rest of its clinical graph (graph-confirmed Medication references, claim
// encounters) is passed in by 醫析; without it the plain fallback below is what parse() itself uses.
import { medicationDrugTerminology } from './medication-knowledge'

function toDateStr(dateStr?: string): string | null {
  if (!dateStr) return null
  return dateStr.slice(0, 10)
}

/**
 * (date, provider) → encounterId, so medication attachment can disambiguate when multiple same-day
 * encounters exist across providers (e.g. ENT clinic + pharmacy refill on the same day). A (date,
 * provider) two encounters share is left out.
 */
export function medicationEncounterIndex(encounters: readonly any[]): Map<string, string> {
  const encounterByDateProvider = new Map<string, string>()
  const ambiguousDateProviders = new Set<string>()
  for (const enc of encounters) {
    const d = toDateStr(enc.period?.start)
    const provider = enc.serviceProvider?.display?.trim() || ''
    const providerKey = `${d}|${provider}`
    if (d && provider && !ambiguousDateProviders.has(providerKey)) {
      const previous = encounterByDateProvider.get(providerKey)
      if (previous && previous !== enc.id) {
        ambiguousDateProviders.add(providerKey)
        encounterByDateProvider.delete(providerKey)
      } else encounterByDateProvider.set(providerKey, enc.id)
    }
  }
  return encounterByDateProvider
}

// Attach encounter references for MedicationRequests. REQUIRES provider
// match in addition to same-day match — otherwise pharmacy-only refills get
// silently merged into an unrelated same-day clinic visit (e.g. an ENT
// outpatient encounter ends up "containing" the patient's BPH chronic
// refills). Unmatched meds remain orphans here. `keepAsIs` is 醫析's claim
// check (a claim-derived record whose encounter is unresolved stays so).
export function attachEncounterRefsForMeds(
  meds: any[],
  encounterByDateProvider: Map<string, string>,
  keepAsIs: (medication: any) => boolean = () => false,
): any[] {
  return meds.map((m) => {
    if (m.encounter || keepAsIs(m)) return m
    const date = toDateStr(m.authoredOn || m.effectiveDateTime)
    const requester = m.requester?.display?.trim() || ''
    if (!date || !requester) return m
    const id = encounterByDateProvider.get(`${date}|${requester}`)
    if (!id) return m
    return { ...m, encounter: { reference: `Encounter/${id}` }, _encounterInferred: true }
  })
}

/**
 * Promote a referenced Medication.code into medicationCodeableConcept so the readers (which only look
 * at medicationCodeableConcept) find a drug name: parse()'s fallback for a record outside its source
 * graph, by unique relative id.
 */
export function resolveMedicationReference<T extends {
  medicationCodeableConcept?: unknown
  medicationReference?: { reference?: string }
}>(m: T, medicationMap: ReadonlyMap<string, any>): T {
  if (m.medicationCodeableConcept || !m.medicationReference?.reference) return m
  const refId = /^Medication\/([^/]+)$/.exec(m.medicationReference.reference)?.[1]
  const medResource = refId ? medicationMap.get(refId) : null
  return medResource?.code ? { ...m, medicationCodeableConcept: medResource.code, _clinicalMedicationCodeProvenance: 'mapped-policy' } : m
}

// Normalize MedicationStatements to a MedicationRequest-compatible shape so
// the rest of the pipeline (mapper, display components) can handle them
// without needing to know which resource type they came from. The original
// resource type is preserved as `_sourceResourceType`.
export function normalizeMedicationStatement(resolved: any, sourceCapturedAt?: string): any {
  return {
    ...resolved,
    _sourceResourceType: 'MedicationStatement' as const,
    _sourceCapturedAt: sourceCapturedAt,
    authoredOn: resolved.authoredOn
      ?? resolved.effectivePeriod?.start
      ?? resolved.effectiveDateTime,
    dosageInstruction: resolved.dosageInstruction ?? resolved.dosage,
  }
}

// Stamp MedicationRequest with its source type, and its drug terminology from the
// linked MedicationKnowledge (read from the order as recorded, set on the resolved one).
export function stampMedicationRequest(request: any, resolved: any, knowledgeById: Map<string, any>, sourceCapturedAt?: string): any {
  const drugTerminology = medicationDrugTerminology(request, knowledgeById)
  return {
    ...resolved,
    _sourceResourceType: 'MedicationRequest' as const,
    _sourceCapturedAt: sourceCapturedAt,
    ...(drugTerminology ? { drugTerminology } : {}),
  }
}

/** FhirMapper.toMedication: the medication record the readers take (MedicationEntity in 醫析). */
export function medicationRecordOf(fhirResource: any): any {
  const statement = fhirResource
  const request = fhirResource
  const drugTerminology = fhirResource.drugTerminology
  const atcClassification = fhirResource.atcClassification
  const hospitalAtcClassification = fhirResource.hospitalAtcClassification
  const isStatement = fhirResource.resourceType === 'MedicationStatement'
    || request._sourceResourceType === 'MedicationStatement'

  return {
    id: fhirResource.id || '',
    meta: request.meta,
    identifier: request.identifier,
    medicationCodeableConcept: fhirResource.medicationCodeableConcept,
    medicationReference: fhirResource.medicationReference,
    status: fhirResource.status,
    intent: request.intent,
    authoredOn: request.authoredOn
      ?? statement.effectivePeriod?.start
      ?? statement.effectiveDateTime
      ?? statement.dateAsserted,
    dosageInstruction: request.dosageInstruction ?? statement.dosage,
    encounter: request.encounter ?? statement.context,
    dispenseRequest: request.dispenseRequest,
    courseOfTherapyType: request.courseOfTherapyType,
    category: fhirResource.category,
    requester: request.requester,
    informationSource: statement.informationSource,
    reasonCode: fhirResource.reasonCode,
    extension: request.extension,
    note: request.note,
    reportedBoolean: request.reportedBoolean,
    ...(drugTerminology ? { drugTerminology } : {}),
    ...(atcClassification ? { atcClassification } : {}),
    ...(hospitalAtcClassification ? { hospitalAtcClassification } : {}),
    _sourceResourceType: isStatement ? 'MedicationStatement' : 'MedicationRequest',
    _sourceCapturedAt: request._sourceCapturedAt,
    _reconciledSourceReferences: request._reconciledSourceReferences,
    _encounterInferred: request._encounterInferred,
    _sourceRecordComparison: request._sourceRecordComparison,
    _sourcePrescriptionRecords: request._sourcePrescriptionRecords,
    _chronicSlipSupplyEnd: request._chronicSlipSupplyEnd,
    sourceSystem: 'fhir',
    sourceId: fhirResource.id
  }
}
