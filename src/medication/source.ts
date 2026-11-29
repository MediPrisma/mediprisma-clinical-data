// Where a medication record came from and what its source wrote about it.
// Moved from 醫析 (src/shared/utils/clinical-source-identity.ts,
// nhi-drug-code-system.ts and medication-source-markers.ts).
import { MEDCLOUD_SOURCE_MODULE_SYSTEM, NHI_DRUG_CODE_SYSTEMS } from './fhir-urls'

type SourceResource = { meta?: { source?: string; tag?: Array<{ system?: string; code?: string }> } }

export function isVghtpeSource(resource: SourceResource): boolean {
  const source = resource.meta?.source ?? ''
  return resource.meta?.tag?.some((tag) => tag.system === 'urn:wildcatch:source'
    && tag.code === 'vghtpe-outpatient-supplement') === true
    // Legacy identifier of the North VGH exporter used by 醫析. Its
    // extension manifest restricts capture to *.vghtpe.gov.tw; retain the
    // adapter contract for old downloads that predate the explicit qemr tag.
    || source === 'ehr-fhir-bridge/scraper'
    || /^https:\/\/web9\.vghtpe\.gov\.tw\/emr\/qemr\//.test(source)
}

export function isMedcloudSource(resource: SourceResource): boolean {
  return /^https:\/\/medcloud2\.nhi\.gov\.tw\//.test(resource.meta?.source ?? '')
}

const nhiSystems = new Set<string>(NHI_DRUG_CODE_SYSTEMS)
export function isNhiDrugCodeSystem(system: unknown): boolean {
  return typeof system === 'string' && nhiSystems.has(system)
}

type NotedMedication = { note?: Array<{ text?: string }> }

export function hasCloudCoverageDerivedStatus(medication: SourceResource): boolean {
  return !!medication.meta?.tag?.some(tag => tag.system === MEDCLOUD_SOURCE_MODULE_SYSTEM
    && String(tag.code).toUpperCase() === 'IMUE0008')
}

/** Interpret only explicit source fields, never a mention of self-pay in prose. */
export function sourceSelfPurchase(medication: NotedMedication): boolean | undefined {
  const notes = Array.isArray(medication.note) ? medication.note : []
  const values = notes.map((note) => typeof note?.text === 'string'
    ? note.text.match(/^\s*(?:自購|自費|是否自購)\s*[:：]\s*(.*?)\s*$/i)?.[1]?.toUpperCase() : undefined)
  if (values.some((value) => /^(?:Y|YES|TRUE|1|是|有|自購|自費)$/.test(value ?? ''))) return true
  if (values.some((value) => /^(?:N|NO|FALSE|0|否|無)$/.test(value ?? ''))) return false
  return undefined
}

type SlipMedication = NotedMedication & { dispenseRequest?: { numberOfRepeatsAllowed?: unknown } }

const SLIP_MONTHS: Record<string, number> = { 2: 2, 3: 3, 二: 2, 兩: 2, 三: 3 }

/**
 * How many fills a chronic slip allows in all, counting the one this record
 * dispensed: numberOfRepeatsAllowed + 1, or the months of a 「慢簽(三個月)」
 * remark when each fill is about a month. An NHI slip allows at most three.
 */
export function chronicSlipFills(medication: SlipMedication, durationDays: number | undefined): number | undefined {
  const repeats = medication.dispenseRequest?.numberOfRepeatsAllowed
  if (repeats === 1 || repeats === 2) return repeats + 1
  // No refills stated outright: one fill, whatever the remark says.
  if (repeats === 0) return undefined
  if (!durationDays || durationDays < 28 || durationDays > 31 || !Array.isArray(medication.note)) return undefined
  for (const note of medication.note) {
    const months = /^\s*慢[箋簽]\s*[（(]\s*([23二兩三])\s*個?月\s*[）)]\s*$/.exec(note?.text ?? '')?.[1]
    if (months) return SLIP_MONTHS[months]
  }
  return undefined
}

export function hasExplicitChronicNote(medication: NotedMedication): boolean {
  return Array.isArray(medication.note) && medication.note.some((note) => /^\s*(?:處方(?:類型|種類)\s*[:：]\s*)?(?:慢[箋簽]|慢性處方[箋簽])(?:\s*[:：]\s*(?:是|Y|1))?(?:\s*[（(]\s*(?:\d+|[一二兩三四五六七八九十]+)\s*個?月\s*[）)])?\s*$/i.test(note?.text ?? ''))
}
