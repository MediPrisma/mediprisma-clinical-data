import { describe, expect, it } from 'vitest'
import { extractFrequencyFromText } from '../../src/medication/frequency-text'
import { conflictingSourceIdentifier, sharedPrescriptionIdentifier } from '../../src/medication/source-record-comparison'

const placer = (system: string, value: string) => ({ system, value, type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'PLAC' }] } })

describe('helpers the source-record matching reads', () => {
  it('keeps a meal-timed SIG frequency whole and reads intervals', () => {
    expect(extractFrequencyFromText('1 TAB PO QDPC')).toBe('QDPC')
    expect(extractFrequencyFromText('1 cap po q8h')).toBe('q8h')
    expect(extractFrequencyFromText('take 2 times per day')).toBe('2×/day')
    expect(extractFrequencyFromText(undefined)).toBe('')
  })

  it('shares only a prescription identifier, and tells a conflicting one in the same system', () => {
    const a = { identifier: [placer('urn:rx', '1')] }
    expect(sharedPrescriptionIdentifier(a, { identifier: [placer('urn:rx', '1')] })).toBe(true)
    expect(sharedPrescriptionIdentifier(a, { identifier: [{ system: 'urn:rx', value: '1' }] })).toBe(false)
    expect(conflictingSourceIdentifier(a, { identifier: [placer('urn:rx', '2')] })).toBe(true)
    expect(conflictingSourceIdentifier(a, { identifier: [placer('urn:other', '2')] })).toBe(false)
  })
})
