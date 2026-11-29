import { describe, expect, it } from 'vitest'
import { computeDurationDays } from '../../src/medication/duration-helpers'
import { pickLocalizedText } from '../../src/medication/localized-text'

describe('helpers a medication row reads', () => {
  it('names a drug in English for clinicians, in Chinese for patients, in English on an English UI', () => {
    const concept = { text: '合成藥錠', coding: [{ display: 'SYNTHETIC TAB' }] }
    expect(pickLocalizedText(concept, 'medical')).toBe('SYNTHETIC TAB')
    expect(pickLocalizedText(concept, 'patient')).toBe('合成藥錠')
    expect(pickLocalizedText(concept, 'patient', 'en')).toBe('SYNTHETIC TAB')
    expect(pickLocalizedText(undefined, 'medical')).toBe('')
  })

  it('counts supply days from an expected duration or a start and stop', () => {
    expect(computeDurationDays({ expectedDuration: { value: 4, unit: 'wk' } })).toBe(28)
    expect(computeDurationDays({ start: '2026-09-01', stop: '2026-09-28' })).toBeGreaterThan(0)
  })
})
