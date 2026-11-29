import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { enrichBundleWithNhiDrugTerminology } from '../../src/medication/nhi-terminology-enrichment'
import { medicationCheckRowsFromBundle, medicationRecordsFromBundle } from '../../src/medication/medication-bundle'

// 醫析's e2e fixture for the 安全 tab (e2e/fixtures/interaction-bundle.json, synthetic): three hospital
// orders and four MediCloud prescriptions over three visits.
const bundle = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/interaction-bundle.json', import.meta.url)), 'utf8'))
const NOW = Date.parse('2026-11-13T04:00:00Z')

describe('a Bundle read for the interaction check', () => {
  it('reads every prescription with its terminology or hospital identity, current first', async () => {
    const { bundle: enriched } = await enrichBundleWithNhiDrugTerminology(bundle, { recordedAt: '2026-11-13T04:00:00Z' })
    const records = medicationRecordsFromBundle(enriched)
    expect(records).toHaveLength(7)
    const rows = medicationCheckRowsFromBundle(enriched, { nowMs: NOW })
    expect(rows).toHaveLength(7)
    expect(rows.every((row) => row.drugTerminology?.ingredientText || row.hospitalMedicationName)).toBe(true)
    const hospital = rows.filter((row) => row.dataOrigin === 'hospital')
    expect(hospital.length).toBeGreaterThan(0)
    expect(hospital.some((row) => row.hospitalNhiCodes?.length)).toBe(true)
    const firstInactive = rows.findIndex((row) => row.isInactive)
    if (firstInactive >= 0) expect(rows.slice(firstInactive).every((row) => row.isInactive)).toBe(true)
  })
})
