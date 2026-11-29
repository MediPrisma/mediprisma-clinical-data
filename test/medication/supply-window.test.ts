// Synthetic records only. Cases ported from 醫析's jest tests
// (__tests__/shared/utils/medication-calendar.test.ts).
import { describe, expect, it } from 'vitest'
import {
  durationToDays,
  medicationExpectedEnd,
  medicationExpectedEndTimestamp,
  medicationExpectedStartTimestamp,
  medicationRecordedTreatmentEnd,
  medicationRefillDispenseDay,
  medicationSupplyStart,
  normalizeClinicalStatus,
} from '../../src'

const REFILL_DAY = 'https://cloud-wildcatch.invalid/fhir/StructureDefinition/medcloud-source-medication-end-date'

describe('supply window', () => {
  it('converts supply durations to days', () => {
    expect(durationToDays({ value: 28, code: 'd' })).toBe(28)
    expect(durationToDays({ value: 2, unit: '週' })).toBe(14)
    expect(durationToDays({ value: 1, unit: '個月' })).toBe(30)
    expect(durationToDays({ value: 6, code: 'h' }, false)).toBe(0.25)
    expect(durationToDays({ value: 7, unit: 'unrecognised' })).toBeUndefined()
    expect(durationToDays({ value: 0, code: 'd' })).toBeUndefined()
    expect(normalizeClinicalStatus(' ACTIVE ')).toBe('active')
    expect(normalizeClinicalStatus(undefined)).toBe('')
  })

  it('prefers the recorded final date over a derived supply estimate', () => {
    const med = { status: 'active', authoredOn: '2026-10-19', meta: { source: 'ehr-fhir-bridge/scraper' }, dispenseRequest: {
      expectedSupplyDuration: { value: 28, code: 'd' }, validityPeriod: { end: '2026-11-14T23:59:59+08:00' },
    } }
    expect(medicationRecordedTreatmentEnd(med)).toBe('2026-11-14T23:59:59+08:00')
    expect(medicationExpectedEnd(med)).toBe('2026-11-14')
  })

  it('does not read validityPeriod as treatment time outside the 北榮 adapter', () => {
    const medication = { status: 'active', authoredOn: '2026-10-19', dispenseRequest: {
      expectedSupplyDuration: { value: 7, code: 'd' }, validityPeriod: { end: '2026-12-31' },
    } }
    expect(medicationRecordedTreatmentEnd(medication)).toBeUndefined()
    expect(medicationExpectedEnd(medication)).toBe('2026-10-25')
  })

  it('uses the order interval as the supply span when no supply duration is recorded', () => {
    const medication = { status: 'active', authoredOn: '2024-06-14', dispenseRequest: {
      validityPeriod: { start: '2024-06-14', end: '2024-07-14' },
    } }
    expect(medicationExpectedEnd(medication)).toBe('2024-07-14')
    // An interval ending before the order began is not a span.
    expect(medicationExpectedEnd({ ...medication, dispenseRequest: { validityPeriod: { end: '2024-06-01' } } })).toBeUndefined()
  })

  it.each([{ value: 6, code: 'h', hours: 6, end: '2026-10-19' }, { value: 2.4, code: 'd', hours: 57.6, end: '2026-10-21' }, { value: 30, code: 'min', hours: 0.5, end: '2026-10-19' }])(
    'keeps exact coverage for $value $code', ({ value, code, hours, end }) => {
      const medication = { status: 'unknown', authoredOn: '2026-10-19T00:00:00+08:00', dispenseRequest: { expectedSupplyDuration: { value, code } } }
      expect(medicationExpectedEndTimestamp(medication)).toBeCloseTo(Date.parse(medication.authoredOn) + hours * 3600000 - 1, 0)
      expect(medicationExpectedEnd(medication)).toBe(end)
    })

  it('keeps a midnight Taiwan source date while evaluating the exact ending instant', () => {
    const medication = { status: 'active', dosageInstruction: [{ timing: { repeat: { boundsPeriod: { end: '2026-10-21T00:00:00+08:00' } } } }] }
    expect(medicationExpectedEnd(medication)).toBe('2026-10-21')
    expect(medicationExpectedEndTimestamp(medication)).toBe(Date.parse('2026-10-20T16:00:00Z'))
  })

  it.each([23, 24, 48])('keeps %s hours as elapsed time even when it converts to whole days', hours => {
    const medication = { status: 'active', authoredOn: '2026-10-19T15:00:00+08:00', dispenseRequest: { expectedSupplyDuration: { value: hours, code: 'h' } } }
    expect(medicationExpectedEndTimestamp(medication)).toBe(Date.parse(medication.authoredOn) + hours * 3600000 - 1)
  })

  it('takes the amount and unit from the same valid fallback duration', () => {
    const medication = { authoredOn: '2026-10-19T15:00:00+08:00', dispenseRequest: { expectedSupplyDuration: { code: 'h' } }, dosageInstruction: [{ timing: { repeat: { boundsDuration: { value: 2, code: 'd' } } } }] }
    expect(medicationExpectedEndTimestamp(medication)).toBe(Date.parse('2026-10-20T23:59:59.999+08:00'))
    // A whole-day supply starts on its clinical day.
    expect(medicationExpectedStartTimestamp(medication)).toBe(Date.parse('2026-10-19T00:00:00+08:00'))
  })

  it('does not throw on an out-of-range duration', () => {
    expect(medicationExpectedEnd({ authoredOn: '2026-10-19', dispenseRequest: { expectedSupplyDuration: { value: 1e12, code: 'h' } } })).toBeUndefined()
  })

  it('runs a later 慢連箋 fill from its dispense day', () => {
    const refill = { authoredOn: '2026-08-01', extension: [{ url: REFILL_DAY, valueString: '2026-08-29' }],
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    expect(medicationRefillDispenseDay(refill)).toBe('2026-08-29')
    expect(medicationSupplyStart(refill)).toBe('2026-08-29')
    expect(medicationExpectedEnd(refill)).toBe('2026-09-25')
    // A day not after the visit is not a later fill.
    expect(medicationRefillDispenseDay({ ...refill, extension: [{ url: REFILL_DAY, valueString: '2026-08-01' }] })).toBeUndefined()
  })
})
