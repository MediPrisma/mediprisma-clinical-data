// A medication record's supply window: when its supply starts and ends.
// Moved from 醫析 (src/core/utils/clinical-context-selection.utils.ts).
import { medicationClinicalDay, medicationClinicalTimestamp, medicationSupplyEndDay } from './calendar'
import { MEDCLOUD_REFILL_DISPENSE_DAY_URL } from './fhir-urls'
import { isChronicPrescription } from './identity'
import { chronicSlipFills, hasExplicitChronicNote, isVghtpeSource } from './source'

export function normalizeClinicalStatus(status: unknown): string {
  return typeof status === 'string' ? status.trim().toLowerCase() : ''
}

export function durationToDays(duration: any, round = true): number | undefined {
  const value = Number(duration?.value)
  if (!Number.isFinite(value) || value <= 0) return undefined
  const unit = String(duration?.code || duration?.unit || '').toLowerCase()
  const factor =
    unit.startsWith('d') || unit === '天' || unit === '日' ? 1 :
    unit.startsWith('w') || unit === '週' || unit === '周' ? 7 :
    unit.startsWith('mo') || unit === 'month' || unit === 'months' || unit === '月' || unit === '個月' ? 30 :
    unit.startsWith('y') || unit === 'a' || unit === '年' ? 365 :
    unit === 'h' || unit === 'hr' || unit.startsWith('hour') || unit === '小時' ? 1 / 24 :
    unit === 'min' || unit.startsWith('minute') || unit === '分鐘' || unit === '分' ? 1 / 1440 :
    unit === 's' || unit === 'sec' || unit.startsWith('second') || unit === '秒' ? 1 / 86400 :
    unit === '' || unit === '24h' ? 1 : undefined
  if (factor === undefined) return undefined
  return round ? Math.round(value * factor) : value * factor
}

export function medicationRecordedTreatmentEnd(medication: any): string | undefined {
  const dosage = medication?.dosageInstruction?.[0] || medication?.dosage?.[0]
  const originalHospital = medication?._sourcePrescriptionRecords?.find(isVghtpeSource) ?? medication
  // Standard validityPeriod is dispensing authorization, not treatment time.
  // North VGH's legacy adapter uses it for the recorded execution interval.
  return [dosage?.timing?.repeat?.boundsPeriod?.end,
    isVghtpeSource(originalHospital) ? originalHospital?.dispenseRequest?.validityPeriod?.end : undefined]
    .find(end => typeof end === 'string' && /^\d{4}-\d{2}-\d{2}/.test(end) && Number.isFinite(Date.parse(end)))
}

/** A later 慢連箋 fill's dispense day: MediCloud lists the fill under the
 * visit that wrote it (authoredOn), and its supply runs from this day. */
export function medicationRefillDispenseDay(medication: any): string | undefined {
  const value = (medication?.extension ?? []).find((extension: any) => extension?.url === MEDCLOUD_REFILL_DISPENSE_DAY_URL)?.valueString
  const day = typeof value === 'string' && isParsableDay(value) ? value.slice(0, 10) : undefined
  const prescribed = medicationClinicalDay(medication?.authoredOn)
  return day && prescribed && day > prescribed ? day : undefined
}

/** When a record's supply starts: a refill's dispense day, else when it was written. */
export function medicationSupplyStart(medication: any): string | undefined {
  return medicationRefillDispenseDay(medication) ?? (medication?.authoredOn || medication?.effectiveDateTime)
}

const isElapsedDuration = (duration: any) => /^(?:h|hr|hours?|min|minutes?|s|sec|seconds?|24h|小時|分|分鐘|秒)$/.test(String(duration?.code || duration?.unit || '').toLowerCase())

export function medicationExpectedStartTimestamp(medication: any): number {
  const start = medicationSupplyStart(medication)
  if (!start) return NaN
  const dosage = medication?.dosageInstruction?.[0] || medication?.dosage?.[0]
  const duration = [medication?.dispenseRequest?.expectedSupplyDuration, dosage?.timing?.repeat?.boundsDuration]
    .find(value => durationToDays(value, false) !== undefined)
  const days = durationToDays(duration, false)
  const day = medicationClinicalDay(start)
  return day && days && Number.isInteger(days) && !isElapsedDuration(duration) && !medicationRecordedTreatmentEnd(medication)
    ? medicationClinicalTimestamp(day) : medicationClinicalTimestamp(start)
}

/** End of the inclusive coverage interval; fractional durations keep their
 * exact elapsed time, while whole-day supplies cover their final calendar day. */
export function medicationExpectedEndTimestamp(medication: any): number | undefined {
  return supplyEndTimestamp(medication, true)
}

/** The end of the fill this record dispensed alone: a chronic slip's later
 * fills are not counted, which the interaction check adds itself. */
export function medicationFillEnd(medication: any): string | undefined {
  return medicationClinicalDay(supplyEndTimestamp(medication, false))
}

function supplyEndTimestamp(medication: any, wholeSlip: boolean): number | undefined {
  const dosage = medication?.dosageInstruction?.[0] || medication?.dosage?.[0]
  const explicitEnd = medicationRecordedTreatmentEnd(medication)
  const started = medicationSupplyStart(medication)
  const calendarEnd = (day: string) => {
    return medicationClinicalTimestamp(day.slice(0, 10)) + 86400000 - 1
  }
  const explicitMs = !explicitEnd ? undefined : (explicitEnd.length === 10 ? calendarEnd(explicitEnd) : medicationClinicalTimestamp(explicitEnd))
  const linkedEnd = medication?._chronicSlipSupplyEnd
  // A linked end is a day; a recorded end time on or before it still ends the supply.
  if (wholeSlip && typeof linkedEnd === 'string' && isParsableDay(linkedEnd)) {
    return explicitMs !== undefined ? Math.min(explicitMs, calendarEnd(linkedEnd)) : calendarEnd(linkedEnd)
  }
  if (explicitEnd) return explicitMs
  const duration = [medication?.dispenseRequest?.expectedSupplyDuration, dosage?.timing?.repeat?.boundsDuration]
    .find(value => durationToDays(value, false) !== undefined)
  const days = durationToDays(duration, false)
  if (!days) {
    // With no supply duration, the order's own dated interval is the only
    // recorded span; the medication list counts its days the same way.
    const validity = medication?.dispenseRequest?.validityPeriod
    const end = typeof validity?.end === 'string' && /^\d{4}-\d{2}-\d{2}/.test(validity.end) ? validity.end : undefined
    const from = started || validity?.start
    if (!end || !from || !Number.isFinite(Date.parse(end))) return undefined
    const endMs = end.length === 10 ? calendarEnd(end) : medicationClinicalTimestamp(end)
    // An interval that ends before the order began records no span at all.
    return endMs >= medicationClinicalTimestamp(from) ? endMs : undefined
  }
  if (!started) return undefined
  if (Number.isInteger(days) && !isElapsedDuration(duration)) {
    const endDay = medicationSupplyEndDay(medicationClinicalDay(started), days * (wholeSlip ? chronicSlipSupplyFills(medication, days) : 1))
    return endDay ? calendarEnd(endDay) : undefined
  }
  const startMs = medicationClinicalTimestamp(started)
  const endMs = Number.isFinite(startMs) ? startMs + days * 86400000 - 1 : undefined
  return medicationClinicalDay(endMs) ? endMs : undefined
}

/** A chronic slip's supply covers every fill it allows (28 天 × 3 = 84 天).
 * A later fill's record starts from its own dispense day and covers that
 * fill only, so the fills are not counted twice. */
function chronicSlipSupplyFills(medication: any, days: number): number {
  if (medicationRefillDispenseDay(medication)) return 1
  if (!isChronicPrescription(medication) && !hasExplicitChronicNote(medication)) return 1
  return chronicSlipFills(medication, days) ?? 1
}

export function medicationExpectedEnd(medication: any): string | undefined {
  return medicationClinicalDay(medicationExpectedEndTimestamp(medication))
}

// The newest record is picked by string sort, so only dates written the ISO
// way take part: "20240601" sorts after "2024-06-01" and does not parse. A
// malformed date must not break building the context every AI feature reads.
export const isParsableDay = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}/.test(value) && Number.isFinite(Date.parse(value))
