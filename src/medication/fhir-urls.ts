// FHIR URLs the medication records carry. Moved from 醫析
// (src/shared/constants/medcloud.constants.ts and the source-record readers).

export const MEDCLOUD_FHIR_BASE = 'https://cloud-wildcatch.invalid/fhir'

/** meta.tag system naming the MediCloud module a record came from (IMUE0008, IMUE0120…). */
export const MEDCLOUD_SOURCE_MODULE_SYSTEM = `${MEDCLOUD_FHIR_BASE}/CodeSystem/source-module`

/** IMUE0008 `cure_e_date`, which the bridge names an end date. MediCloud
 * fills it only on the second and later fills of a 慢連箋, listed under the
 * visit that wrote it: it is the day that fill was dispensed. */
export const MEDCLOUD_REFILL_DISPENSE_DAY_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-source-medication-end-date`

/** Three-character ATC group carried by MediCloud IMUE0008 prescriptions.
 * The App's governed ATC model calls this WHO hierarchy level 2 because ATC
 * levels and code length use different numbering. */
export const MEDCLOUD_ATC_LEVEL_3_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-atc-level-3`

/** Source ATC/drug-class display retained when MediCloud's nominal ATC3 code
 * field contains a human-readable class name instead of a WHO code. */
export const MEDCLOUD_SOURCE_DRUG_CLASS_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-source-drug-class`

export const MEDCLOUD_SOURCE_SETTING_URL =
  `${MEDCLOUD_FHIR_BASE}/StructureDefinition/medcloud-source-setting`

export const NHI_DRUG_CODE_SYSTEMS = [
  'https://twcore.mohw.gov.tw/CodeSystem/nhi-drug-code',
  'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw',
] as const
