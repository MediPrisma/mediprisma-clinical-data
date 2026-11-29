// The medication rows the drug-interaction check reads (vghtpe-ddi-check's InteractionCheckMedication),
// built as 醫析's useMedicationRows builds its rows (features/clinical-summary/medications/hooks/
// useMedicationRows.ts): the same fields from the same code, and the same folding of hospital and
// MediCloud records and order, so 醫析's 安全 tab and the outpatient assistant send one request for
// one record. Only the fields the check reads, and what they are computed from, are here.
import { projectMedicationComparisons, complementComparisonRecord } from './comparison-projection'
import { hospitalMedicationDisplayRecord } from './source-complement'
import { hospitalMedicationDisplayName, resolveHospitalMedicationName, type HospitalMedicationName } from './hospital-medication-names'
import { vghtpeMedicationIdentityCodes } from './hospital-medication-index'
import { isChronicPrescription, medicationClinicalIdentityKey } from './identity'
import { assessMedicationCurrentness } from './currentness'
import { durationToDays, medicationExpectedEnd, medicationRecordedTreatmentEnd, medicationRefillDispenseDay } from './supply-window'
import { medicationClinicalDay } from './calendar'
import { chronicSlipFills, hasExplicitChronicNote, isMedcloudSource, isNhiDrugCodeSystem, isVghtpeSource } from './source'
import { routeDisplayText } from './route-display'
import { computeDurationDays } from './duration-helpers'
import { pickLocalizedText } from './localized-text'
import type { MedicationDrugTerminology } from './terminology-types'

export interface MedicationCheckRow {
  id: string
  title: string
  secondaryTitle?: string
  status: string
  isInactive: boolean
  currentnessUncertain?: boolean
  encounterReference?: string
  reconciledOrderIds?: string[]
  drugKey?: string
  nhiDrugCode?: string
  hospitalNhiCodes?: string[]
  dataOrigin?: 'hospital' | 'integrated' | 'medcloud'
  route?: string
  durationDays?: number
  startedOnIso?: string
  dispensedOnIso?: string
  endDateIso?: string
  isChronic: boolean
  chronicFills?: number
  drugTerminology?: MedicationDrugTerminology
  hospitalMedicationName?: HospitalMedicationName
}

export interface MedicationCheckRowOptions {
  nowMs: number
  /** 醫析 checks only for the medical audience; the names follow it. */
  audience?: 'medical' | 'patient'
  locale?: string
}

const inactiveStatuses = new Set(['stopped', 'completed', 'cancelled', 'entered-in-error', 'draft', 'on-hold'])

/** Taipei clinical date, shared by the list, timeline and copied text. */
function isoCalendarDay(value?: string): string | undefined {
  return medicationClinicalDay(value)
}

// The hospital order's identity mark, on the row itself or, for a row merged
// with a cloud record, on the hospital record it came from.
function hospitalIdentityCodes(medication: any): string[] | undefined {
  const records = [medication, ...(medication._sourcePrescriptionRecords ?? [])]
  for (const record of records) {
    const codes = vghtpeMedicationIdentityCodes(record)
    if (codes) return [...codes]
  }
  return undefined
}

function isHospitalOutpatientMedication(medication: any): boolean {
  return medication?.medicationCodeableConcept?.coding?.some((coding: any) =>
    String(coding?.system ?? '').startsWith('urn:oid:vgh.medication.'),
  ) === true
}

/** One row: useMedicationRows' buildRow, for the fields the check reads. */
export function medicationCheckRow(source: any, idx: number, options: MedicationCheckRowOptions): MedicationCheckRow & { _startSortValue: number } {
  const { nowMs, audience = 'medical', locale = 'zh-TW' } = options
  const med = source._resolvedMedicationCodeableConcept
    ? { ...source, medicationCodeableConcept: source._resolvedMedicationCodeableConcept } : source
  const dosage = med.dosageInstruction?.[0] || med.dosage?.[0]
  const drugTerminology = med.drugTerminology
  const hospitalMedicationName = !drugTerminology || med._reconciledSourceReferences?.length
    ? resolveHospitalMedicationName(med.medicationCodeableConcept || med.code, med) : undefined

  let sourceMedicationName: string
  if (med.medicationCodeableConcept) {
    sourceMedicationName = pickLocalizedText(med.medicationCodeableConcept, audience, locale)
  } else if (med.medicationReference?.display) {
    sourceMedicationName = med.medicationReference.display
  } else if (med.code) {
    sourceMedicationName = pickLocalizedText(med.code, audience, locale)
  } else if (med.medication?.text) {
    sourceMedicationName = med.medication.text
  } else if (med.resource?.code) {
    sourceMedicationName = pickLocalizedText(med.resource.code, audience, locale)
  } else {
    sourceMedicationName = ''
  }
  const officialProductName = audience === 'medical'
    ? drugTerminology?.officialNameEn || drugTerminology?.officialNameZh
      || (hospitalMedicationName?.status === 'normalized' ? hospitalMedicationName.productName : undefined)
    : locale === 'en'
      ? drugTerminology?.officialNameEn || drugTerminology?.officialNameZh
      : drugTerminology?.officialNameZh
  const ingredientName = audience === 'medical'
    ? drugTerminology?.ingredientText?.trim() || hospitalMedicationDisplayName(hospitalMedicationName)
    : undefined
  let medicationName = ingredientName || officialProductName || sourceMedicationName
  if (!medicationName) medicationName = 'Unknown Medication'
  const secondaryTitle =
    audience === 'medical' &&
    ingredientName &&
    officialProductName &&
    ingredientName.localeCompare(officialProductName, undefined, { sensitivity: 'accent' }) !== 0
      ? officialProductName
      : undefined

  const status = med.status?.toLowerCase() || 'unknown'
  const statusInactive = inactiveStatuses.has(status)
  const routeSummary = routeDisplayText(dosage?.route, { audience, locale })

  const startDateRaw = med.authoredOn || med.effectiveDateTime || med.dispenseRequest?.validityPeriod?.start
  // The row stays with the visit that wrote it; a later fill shows its own supply.
  const refillDispenseDay = medicationRefillDispenseDay(med)
  const stopDateRaw = statusInactive
    ? medicationRecordedTreatmentEnd(med)
    : undefined

  const durationDays = durationToDays(med.dispenseRequest?.expectedSupplyDuration, false)
    ?? durationToDays(dosage?.timing?.repeat?.boundsDuration, false) ?? computeDurationDays({
    start: startDateRaw,
    stop: medicationRecordedTreatmentEnd(med),
    expectedDuration: med.dispenseRequest?.expectedSupplyDuration,
    boundsDuration: dosage?.timing?.repeat?.boundsDuration,
    boundsPeriod: dosage?.timing?.repeat?.boundsPeriod,
  })

  // A source Period already contains the exact final calendar date. Do not
  // reconstruct it from the inclusive day count.
  const explicitEndDateRaw = medicationRecordedTreatmentEnd(med)
  const hasDurationEvidence =
    !!med.dispenseRequest?.expectedSupplyDuration ||
    !!dosage?.timing?.repeat?.boundsDuration
  let endDateIso: string | undefined
  if (explicitEndDateRaw) {
    const end = new Date(explicitEndDateRaw)
    if (!Number.isNaN(end.getTime())) endDateIso = isoCalendarDay(explicitEndDateRaw)
  } else if (startDateRaw && durationDays && hasDurationEvidence) {
    const start = new Date(startDateRaw)
    if (!Number.isNaN(start.getTime())) endDateIso = medicationExpectedEnd(med)
  } else if (stopDateRaw) {
    const end = new Date(stopDateRaw)
    if (!Number.isNaN(end.getTime())) endDateIso = isoCalendarDay(stopDateRaw)
  }

  // Inactive = explicitly stopped/completed OR computed endDate has passed
  const currentness = assessMedicationCurrentness(med, nowMs)
  // A prior chronic fill does not make a different order a chronic Rx.
  const drugKey = medicationClinicalIdentityKey(med)
  const isChronic = isChronicPrescription(med) || hasExplicitChronicNote(med)
  const chronicFills = isChronic && !refillDispenseDay ? chronicSlipFills(med, durationDays) : undefined

  return {
    id: med.id || `med-${idx}`,
    encounterReference: med.encounter?.reference,
    reconciledOrderIds: med._reconciledSourceReferences?.map((reference: string) => reference.split('/').pop()).filter(Boolean),
    nhiDrugCode: (med.medicationCodeableConcept || med.code)?.coding?.find((coding: any) => isNhiDrugCodeSystem(coding.system))?.code,
    hospitalNhiCodes: hospitalIdentityCodes(med),
    dataOrigin: med._sourcePrescriptionRecords?.some(isVghtpeSource) ? 'hospital'
      : med._reconciledSourceReferences?.length > 1 ? 'integrated'
      : isVghtpeSource(med) || isHospitalOutpatientMedication(med) ? 'hospital'
        : isMedcloudSource(med) ? 'medcloud' : undefined,
    drugKey,
    title: medicationName,
    secondaryTitle,
    status,
    route: routeSummary && routeSummary !== '—' ? routeSummary : undefined,
    durationDays,
    startedOnIso: isoCalendarDay(startDateRaw),
    dispensedOnIso: refillDispenseDay ? isoCalendarDay(refillDispenseDay) : undefined,
    endDateIso,
    isInactive: !currentness.current,
    currentnessUncertain: currentness.uncertain,
    isChronic,
    ...(chronicFills ? { chronicFills } : {}),
    drugTerminology,
    hospitalMedicationName,
    _startSortValue: startDateRaw ? new Date(startDateRaw).getTime() : 0,
  }
}

/**
 * The rows in useMedicationRows' order: a hospital record and its unconfirmed MediCloud copies fold as
 * the list shows them, current rows first, then newest first. `medications` are the mapped records
 * (medicationRecordOf), prescriptions only (partitionMedicationRecords), as 醫析's InteractionCheckRunner
 * passes them.
 */
export function medicationCheckRows(medications: readonly any[], options: MedicationCheckRowOptions): MedicationCheckRow[] {
  const visibleMedications = medications.map(hospitalMedicationDisplayRecord)
  const buildRow = (source: any, idx: number) => medicationCheckRow(source, idx, options)
  const enriched = visibleMedications.map(buildRow)
  const sourceById = new Map(visibleMedications.map((med: any) => [med.id, med]))
  const comparisonRows = projectMedicationComparisons(enriched,
    row => (sourceById.get(row.id) as any)?._sourceRecordComparison, row => row,
  ).map(({ record, sources, comparison, ownedIds }, index) => {
    if (!comparison) return record
    // The hospital row standing for an unconfirmed group keeps the visit
    // context its cloud copy showed; the source records stay as recorded.
    const raw = sourceById.get(record.id) as any
    const complemented = raw && record.dataOrigin === 'hospital' && comparison.status !== 'confirmed'
      ? complementComparisonRecord({ record: raw, comparison,
        sources: (sources ?? []).map(source => sourceById.get(source.id)).filter(Boolean) as any[] })
      : raw
    const representative = complemented && complemented !== raw ? buildRow(complemented, index) : record
    return { ...representative, reconciledOrderIds: ownedIds ?? representative.reconciledOrderIds }
  })
  // "雲端" only tells rows apart when a hospital import sits beside it.
  const hasHospitalSource = enriched.some(row => row.dataOrigin === 'hospital' || row.dataOrigin === 'integrated')
  return comparisonRows
    .map(row => !hasHospitalSource && row.dataOrigin === 'medcloud' ? { ...row, dataOrigin: undefined } : row)
    .sort((a, b) => {
      if (a.isInactive !== b.isInactive) {
        return a.isInactive ? 1 : -1
      }
      return (b._startSortValue ?? 0) - (a._startSortValue ?? 0)
    })
    .map(({ _startSortValue, ...row }) => row)
}
