import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  NHI_DRUG_TERMINOLOGY_MANIFEST,
  resolveAtcLevel2,
  resolveNhiDrugTerminology,
} from '../../src/vendor/nhi-drug-terminology'

const data = (name: string) => readFileSync(fileURLToPath(new URL(`../../src/vendor/nhi-drug-terminology/data/${name}`, import.meta.url)))

describe('vendored NHI drug terminology', () => {
  it('is the very snapshot 醫析 vendored', () => {
    expect(createHash('sha256').update(data('nhi-drug-terminology-20260728.data.json')).digest('hex'))
      .toBe('769e383643ee2d0a5b61357355656f01d67a174451357acd25e63c02b9deeb24')
    expect(NHI_DRUG_TERMINOLOGY_MANIFEST.snapshotId).toBe('nhi-drug-terminology-20260728')
  })

  it('resolves an exact NHI code on a prescription date, and fails closed on a future date', () => {
    const found = resolveNhiDrugTerminology('BC23404238', '2026-07-01')
    expect(found.status).toBe('resolved')
    expect(found.record?.ingredientText).toMatch(/FLUOROURACIL/i)
    expect(resolveNhiDrugTerminology('BC23404238', '2999-01-01').status).not.toBe('resolved')
    expect(resolveAtcLevel2('L01BC02')?.code).toBe('L01')
  })
})
