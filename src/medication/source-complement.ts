// A hospital record complemented with the visit context its MediCloud copy
// showed. Moved from 醫析 (src/shared/utils/medication-source-complement.ts,
// medication-hospital-display.ts, and the institution name of
// organization-display.ts).
import { MEDCLOUD_ATC_LEVEL_3_URL, MEDCLOUD_SOURCE_DRUG_CLASS_URL, MEDCLOUD_SOURCE_SETTING_URL } from './fhir-urls'
import { isMedcloudSource, isVghtpeSource } from './source'

/**
 * The institution name of a legacy source display: its first
 * semicolon-delimited field, without a trailing institution code, for example
 * "臺北榮總" from "臺北榮總;門診;0601160016". Empty for a code-only display.
 * 醫析's formatOrganizationDisplay in zh-TW, without the demo-name translation.
 */
export function organizationInstitutionName(organization: string): string {
  const trimmed = organization.trim()
  const [firstSegment] = trimmed.split(/\s*[;；]\s*/, 1)
  const name = firstSegment
    ?.replace(/\s*[,，]\s*\d{6,}\s*$/, '')
    .trim()

  // A code-only fallback is not a human-readable institution name.
  if (!name || /^\d{6,}$/.test(name)) return ''
  return name
}

// Context the MediCloud copy records and the hospital order usually lacks.
// Clinical facts (status, dates, dosage, supply, quantity, notes, identifiers,
// drug code) are deliberately absent: the hospital order owns them.
export const VISIT_CONTEXT_EXTENSION_URLS: readonly string[] = [MEDCLOUD_SOURCE_SETTING_URL, MEDCLOUD_ATC_LEVEL_3_URL, MEDCLOUD_SOURCE_DRUG_CLASS_URL]

const isEmpty = (value: unknown) => value === undefined || value === null || value === ''
  || (Array.isArray(value) && value.length === 0)

/** The value every cloud copy records identically, else undefined. */
function agreed<V>(cloud: readonly any[], read: (record: any) => V | undefined): V | undefined {
  const values = cloud.map(read)
  if (!values.length || values.some(isEmpty)) return undefined
  const first = JSON.stringify(values[0])
  return values.every(value => JSON.stringify(value) === first) ? values[0] : undefined
}

/**
 * The hospital record that stands for a hospital/MediCloud group, carrying
 * the visit context its MediCloud copies showed: institution with care
 * setting, billing diagnosis, drug class and ATC level-3 class. Folding the
 * duplicate row must not drop what either row showed, and the list, the
 * timeline, AI and CDSS read this same record. Only fields the hospital record
 * lacks are added, only when every cloud copy agrees; nothing is overwritten
 * and the input is not mutated.
 */
export function complementHospitalFromCloud<T extends Record<string, any>>(hospital: T, sources: readonly any[]): T {
  const cloud = sources.filter(source => source && source !== hospital && source.id !== hospital.id && isMedcloudSource(source))
  if (!cloud.length) return hospital
  const patch: Record<string, any> = {}

  const requester = agreed(cloud, record => record.requester?.display ? record.requester : undefined)
  const hospitalInstitution = typeof hospital.requester?.display === 'string' ? organizationInstitutionName(hospital.requester.display) : ''
  // Same institution: the cloud display may also carry the care setting
  // ("臺北榮總;門診"). A different institution is never substituted.
  if (requester && (!hospitalInstitution || organizationInstitutionName(requester.display) === hospitalInstitution)) {
    patch.requester = requester
  }

  const extensions = VISIT_CONTEXT_EXTENSION_URLS.flatMap((url) => {
    if (hospital.extension?.some((extension: any) => extension?.url === url)) return []
    const extension = agreed(cloud, record => record.extension?.find((item: any) => item?.url === url))
    return extension ? [extension] : []
  })
  if (extensions.length) patch.extension = [...(hospital.extension ?? []), ...extensions]

  if (isEmpty(hospital.reasonCode)) {
    const reasonCode = agreed(cloud, record => record.reasonCode)
    if (reasonCode) patch.reasonCode = reasonCode
  }
  if (isEmpty(hospital.category)) {
    const category = agreed(cloud, record => record.category)
    if (category) patch.category = category
  }
  return Object.keys(patch).length ? { ...hospital, ...patch } : hospital
}

const CLINICAL_FIELDS = ['status', 'intent', 'authoredOn', 'effectiveDateTime', 'effectivePeriod',
  'dosageInstruction', 'dosage', 'dispenseRequest', 'courseOfTherapyType', 'note', 'extension',
  'requester', 'informationSource', 'reasonCode', 'category', 'identifier'] as const

/** A display-only view of a confirmed source union. Missing hospital clinical
 * facts stay missing; the visit context the MediCloud copy showed (institution
 * with care setting, billing diagnosis, drug class) is kept when the hospital
 * order lacks it. Canonical identity, navigation aliases and original evidence
 * remain attached. The imported graph and export record are never mutated. */
export function hospitalMedicationDisplayRecord<T extends Record<string, any>>(record: T): T {
  const hospital = record._sourcePrescriptionRecords?.find(isVghtpeSource)
  if (!hospital) return record
  return complementHospitalFromCloud({
    ...record, ...hospital,
    ...Object.fromEntries(CLINICAL_FIELDS.map(field => [field, hospital[field]])),
    id: record.id,
    encounter: record.encounter,
    medicationCodeableConcept: hospital._resolvedMedicationCodeableConcept || hospital.medicationCodeableConcept,
    _sourceResourceType: hospital.resourceType || record._sourceResourceType,
    _sourcePrescriptionRecords: record._sourcePrescriptionRecords,
    _sourceRecordComparison: record._sourceRecordComparison,
    _reconciledSourceReferences: record._reconciledSourceReferences,
  }, record._sourcePrescriptionRecords)
}
