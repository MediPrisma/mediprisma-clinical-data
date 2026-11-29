// Synthetic records only. Cases ported from 醫析's jest tests
// (__tests__/core/utils/clinical-context-selection.utils.test.ts,
// __tests__/shared/utils/medication-calendar.test.ts).
import { describe, expect, it } from 'vitest'
import {
  assessMedicationCurrentness,
  isChronicMedicationRecord,
  isLapsedDispensing,
  isMedicationCurrentlyInUse,
  isMedicationCurrentnessUncertain,
  medicationExpectedEnd,
  medicationFillEnd,
} from '../../src'

const NOW = new Date('2026-09-11T12:00:00+08:00').getTime()

function withSupply(status: string | undefined, authoredOn: string, days: number) {
  return {
    ...(status === undefined ? {} : { status }),
    authoredOn,
    dispenseRequest: { expectedSupplyDuration: { value: days, unit: 'days', code: 'd' } },
  }
}

describe('medication currentness', () => {
  it.each([undefined, 'unknown', ' UNKNOWN '])('uses an open supply window when source status is %p', (status) => {
    const medication = withSupply(status, '2026-09-08', 6)
    expect(assessMedicationCurrentness(medication, NOW)).toEqual({ current: true, uncertain: false, basis: 'supply-window' })
    expect(isMedicationCurrentlyInUse(medication, NOW)).toBe(true)
    expect(isMedicationCurrentnessUncertain(medication, NOW)).toBe(false)
  })

  it('uses an expired supply window to resolve unknown status as not current', () => {
    expect(assessMedicationCurrentness(withSupply('unknown', '2026-09-01', 3), NOW))
      .toEqual({ current: false, uncertain: false, basis: 'supply-window' })
  })

  it('is uncertain only when status and supply timing cannot resolve currentness', () => {
    const medication = { status: 'unknown', authoredOn: '2026-09-10' }
    expect(assessMedicationCurrentness(medication, NOW)).toEqual({ current: false, uncertain: true, basis: 'insufficient-status-and-supply' })
    expect(isMedicationCurrentnessUncertain(medication, NOW)).toBe(true)
  })

  it('keeps an explicit negative status not current even with an open supply window', () => {
    expect(assessMedicationCurrentness(withSupply('stopped', '2026-09-10', 30), NOW))
      .toEqual({ current: false, uncertain: false, basis: 'source-status' })
  })

  it('uses active source status when no supply window can be computed', () => {
    expect(assessMedicationCurrentness({ status: 'active' }, NOW)).toEqual({ current: true, uncertain: false, basis: 'source-status' })
  })

  it('ends a completed MedicationStatement', () => {
    expect(assessMedicationCurrentness({ ...withSupply('completed', '2026-09-10', 30), resourceType: 'MedicationStatement' }, NOW).current).toBe(false)
  })

  it('prefers the recorded final date over a derived supply estimate', () => {
    const med = { status: 'active', authoredOn: '2026-10-19', meta: { source: 'ehr-fhir-bridge/scraper' }, dispenseRequest: {
      expectedSupplyDuration: { value: 28, code: 'd' }, validityPeriod: { end: '2026-11-14T23:59:59+08:00' },
    } }
    expect(assessMedicationCurrentness(med, new Date(2026, 10, 15, 0, 1).getTime()).current).toBe(false)
  })

  it('does not extend seven days of supply to the dispensing authorization expiry', () => {
    const medication = { status: 'active', authoredOn: '2026-10-19', dispenseRequest: {
      expectedSupplyDuration: { value: 7, code: 'd' }, validityPeriod: { end: '2026-12-31' },
    } }
    expect(assessMedicationCurrentness(medication, new Date(2026, 9, 26).getTime()).current).toBe(false)
  })

  it('uses the order interval as the supply span when no supply duration is recorded', () => {
    const medication = { status: 'active', authoredOn: '2024-06-14', dispenseRequest: { validityPeriod: { start: '2024-06-14', end: '2024-07-14' } } }
    expect(assessMedicationCurrentness(medication, new Date(2024, 6, 14, 12).getTime())).toMatchObject({ current: true, uncertain: false })
    expect(assessMedicationCurrentness(medication, new Date(2026, 9, 1).getTime())).toMatchObject({ current: false, uncertain: false })
  })

  it.each(['active', 'unknown'])('does not count a %s order as current before its interval begins', (status) => {
    const future = { status, authoredOn: '2026-11-01', dispenseRequest: { validityPeriod: { start: '2026-11-01', end: '2026-11-30' } } }
    expect(assessMedicationCurrentness(future, new Date(2026, 9, 28).getTime())).toMatchObject({ current: false, uncertain: false })
    expect(assessMedicationCurrentness(future, new Date(2026, 10, 1, 9).getTime())).toMatchObject({ current: true, uncertain: false })
    expect(assessMedicationCurrentness(future, new Date(2026, 11, 1, 9).getTime())).toMatchObject({ current: false, uncertain: false })
    const { authoredOn: _authored, ...validityOnly } = future
    expect(assessMedicationCurrentness(validityOnly, new Date(2026, 9, 28).getTime()).current).toBe(false)
    expect(assessMedicationCurrentness(validityOnly, new Date(2026, 10, 1, 9).getTime()).current).toBe(true)
  })

  it.each(['active', 'unknown'])('opens a timed %s interval at its exact start, in its own time zone', (status) => {
    const timed = { status, dispenseRequest: { validityPeriod: { start: '2026-11-01T15:00:00+08:00', end: '2026-11-30T23:59:59+08:00' } } }
    expect(assessMedicationCurrentness(timed, Date.parse('2026-11-01T06:59:59Z'))).toMatchObject({ current: false, uncertain: false })
    expect(assessMedicationCurrentness(timed, Date.parse('2026-11-01T07:00:00Z'))).toMatchObject({ current: true, uncertain: false })
    expect(assessMedicationCurrentness(timed, Date.parse('2026-12-01T00:00:00+08:00')).current).toBe(false)
  })

  it('marks unrecognised supply units uncertain instead of keeping a stale active record current', () => {
    expect(assessMedicationCurrentness({ status: 'active', authoredOn: '2026-10-01', dispenseRequest: { expectedSupplyDuration: { value: 7, unit: 'unrecognised' } } }, Date.parse('2026-10-20')))
      .toMatchObject({ current: false, uncertain: true })
  })

  it('does not infer ongoing use from dispensing authorization alone', () => {
    expect(assessMedicationCurrentness({ status: 'active', dispenseRequest: { validityPeriod: { end: '2026-01-01' } } }, Date.parse('2026-10-21')))
      .toMatchObject({ current: false, uncertain: true })
  })

  it('ends a cloud record whose sources disagree on status', () => {
    const conflicted = { ...withSupply('active', '2026-09-10', 30), _sourceRecordComparison: { warnings: ['source-status-conflict'] } }
    expect(assessMedicationCurrentness(conflicted, NOW)).toEqual({ current: false, uncertain: false, basis: 'source-status' })
  })
})

describe('lapsed dispensing and chronic records', () => {
  it('does not call a source-status-conflicted cloud record previously dispensed', () => {
    expect(isLapsedDispensing({ status: 'active', authoredOn: '2026-10-01', dispenseRequest: { expectedSupplyDuration: { value: 7, code: 'd' } },
      _sourceRecordComparison: { warnings: ['source-status-conflict'] } }, Date.parse('2026-10-20'))).toBe(false)
  })

  it('calls a dispensed record lapsed once its supply ran out, never a draft', () => {
    const ran = withSupply('completed', '2026-09-01', 3)
    expect(isLapsedDispensing(ran, NOW)).toBe(true)
    expect(isLapsedDispensing({ ...ran, status: 'draft' }, NOW)).toBe(false)
    expect(isLapsedDispensing({ status: 'active' }, NOW)).toBe(false)
  })

  it('reads a chronic record from courseOfTherapyType', () => {
    expect(isChronicMedicationRecord({ courseOfTherapyType: { coding: [{ code: 'continuous' }] } })).toBe(true)
    expect(isChronicMedicationRecord({ courseOfTherapyType: { coding: [{ code: 'acute' }] } })).toBe(false)
  })
})

describe('chronic slip supply covers every fill', () => {
  const REFILL_DAY = 'https://cloud-wildcatch.invalid/fhir/StructureDefinition/medcloud-source-medication-end-date'
  const at = (day: string) => Date.parse(`${day}T12:00:00+08:00`)
  // 2026-09-01 + 28 天 × 3: day 29 is 09-29, day 84 is 11-23, day 85 is 11-24.
  const slip = {
    status: 'active',
    authoredOn: '2026-09-01',
    courseOfTherapyType: { coding: [{ code: 'continuous' }] },
    dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' }, numberOfRepeatsAllowed: 2 },
  }

  it('keeps a 28 天 × 3 slip in use from day 29 through day 84, ended from day 85', () => {
    expect(medicationExpectedEnd(slip)).toBe('2026-11-23')
    for (const day of ['2026-09-29', '2026-10-27', '2026-11-23']) expect(isMedicationCurrentlyInUse(slip, at(day))).toBe(true)
    expect(isMedicationCurrentlyInUse(slip, at('2026-11-24'))).toBe(false)
    expect(isLapsedDispensing(slip, at('2026-11-23'))).toBe(false)
    expect(isLapsedDispensing(slip, at('2026-11-24'))).toBe(true)
  })

  it('reads the fills from a 「慢簽(三個月)」 remark too', () => {
    const noted = { status: 'unknown', authoredOn: '2026-09-01', note: [{ text: '慢簽(三個月)' }],
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    expect(medicationExpectedEnd(noted)).toBe('2026-11-23')
    expect(medicationExpectedEnd({ ...noted, note: [{ text: '慢箋(兩個月)' }] })).toBe('2026-10-26')
    expect(medicationExpectedEnd({ ...noted, note: [{ text: '慢箋(二個月)' }] })).toBe('2026-10-26')
    // A stated 0 refills is one fill, the remark notwithstanding.
    expect(medicationExpectedEnd({ ...noted, dispenseRequest: { ...noted.dispenseRequest, numberOfRepeatsAllowed: 0 } })).toBe('2026-09-28')
  })

  it('still ends the fill a slip dispensed at its own supply', () => {
    expect(medicationFillEnd(slip)).toBe('2026-09-28')
  })

  it('counts a later fill from its own dispense day once, not all fills again', () => {
    const refill = { ...slip, extension: [{ url: REFILL_DAY, valueString: '2026-09-29' }] }
    expect(medicationExpectedEnd(refill)).toBe('2026-10-26')
    expect(isMedicationCurrentlyInUse(refill, at('2026-10-27'))).toBe(false)
  })

  it('leaves orders that are not chronic slips at one supply', () => {
    const { courseOfTherapyType: _, ...repeatsOnly } = slip
    expect(medicationExpectedEnd(repeatsOnly)).toBe('2026-09-28')
    expect(medicationExpectedEnd({ ...slip, dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } })).toBe('2026-09-28')
    expect(medicationExpectedEnd(withSupply('active', '2026-09-01', 7))).toBe('2026-09-07')
    expect(isMedicationCurrentlyInUse(withSupply('active', '2026-09-01', 28), at('2026-09-29'))).toBe(false)
  })
})
