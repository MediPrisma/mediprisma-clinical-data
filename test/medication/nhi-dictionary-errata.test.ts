// Moved from 醫析 __tests__/infrastructure/fhir/nhi-dictionary-errata.test.ts; its bundle test stays there until the enrichment and parse move.
import { describe, expect, it } from 'vitest'
import { applyNhiDictionaryErrata } from '../../src/medication/nhi-dictionary-errata'

const base = { source: 'nhi-official-drug-master' as const, snapshotId: 'nhi-drug-terminology-20260728' }

describe('applyNhiDictionaryErrata', () => {
  it('replaces an erroneous ingredient and keeps the dictionary value beside it', () => {
    expect(applyNhiDictionaryErrata('BC20144289', { ...base, ingredientText: 'AMPICILLIN SODIUM .5 GM' })).toEqual({
      ...base,
      ingredientText: 'SULBACTAM (SODIUM) .25 GM+AMPICILLIN (SODIUM) .5 GM',
      officialIngredientText: 'AMPICILLIN SODIUM .5 GM',
    })
  })

  it('leaves a row alone once the dictionary no longer carries the original value', () => {
    const fixedUpstream = { ...base, ingredientText: 'SULBACTAM (SODIUM) .25 GM+AMPICILLIN (SODIUM) .5 GM' }
    expect(applyNhiDictionaryErrata('BC20144289', fixedUpstream)).toBe(fixedUpstream)
    const otherValue = { ...base, ingredientText: 'AMPICILLIN SODIUM 1 GM' }
    expect(applyNhiDictionaryErrata('BC20144289', otherValue)).toBe(otherValue)
  })

  it('touches no other code', () => {
    const plain = { ...base, ingredientText: 'AMPICILLIN SODIUM .5 GM' }
    expect(applyNhiDictionaryErrata('AC49322100', plain)).toBe(plain)
    expect(applyNhiDictionaryErrata(undefined, plain)).toBe(plain)
  })
})
