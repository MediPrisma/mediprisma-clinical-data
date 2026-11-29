import { describe, expect, it } from 'vitest'
import { medicationCheckRows } from '../../src/medication/medication-check-rows'
import { medicationRecordOf } from '../../src/medication/medication-records'

// Synthetic records only. Now: 2026-11-13 12:00 Taipei.
const NOW = Date.parse('2026-11-13T04:00:00Z')
const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw'
const terminology = (ingredientText: string, extra: Record<string, string> = {}) => ({
  source: 'nhi-official-drug-master' as const, snapshotId: 'nhi-drug-terminology-20260728', ingredientText, ...extra,
})
const cloud = (id: string, code: string, ingredient: string, authoredOn: string, extra: Record<string, unknown> = {}) => medicationRecordOf({
  resourceType: 'MedicationRequest', id, status: 'unknown', intent: 'order', authoredOn, meta: { source: 'https://medcloud2.nhi.gov.tw/' },
  medicationCodeableConcept: { coding: [{ system: NHI, code, display: `${ingredient} SOURCE` }] },
  dispenseRequest: { expectedSupplyDuration: { value: 28, unit: 'd' } },
  drugTerminology: terminology(ingredient, { officialNameEn: `${ingredient} TABLETS` }), ...extra,
})
const hospital = (id: string, name: string, authoredOn: string, extra: Record<string, unknown> = {}) => medicationRecordOf({
  resourceType: 'MedicationRequest', id, status: 'active', intent: 'order', authoredOn, meta: { source: 'ehr-fhir-bridge/scraper' },
  encounter: { reference: 'Encounter/visit-1' },
  medicationCodeableConcept: { text: name, coding: [{ system: 'urn:oid:vgh.medication.name', code: name, display: name }] },
  dispenseRequest: { expectedSupplyDuration: { value: 28, unit: 'd' } }, ...extra,
})

describe('the rows the interaction check reads', () => {
  it('names a cloud row by ingredient with its product, and reads its codes and supply', () => {
    const [row] = medicationCheckRows([cloud('c1', 'AC00001100', 'WARFARIN SODIUM', '2026-11-01')], { nowMs: NOW })
    expect(row).toMatchObject({
      id: 'c1', title: 'WARFARIN SODIUM', secondaryTitle: 'WARFARIN SODIUM TABLETS', nhiDrugCode: 'AC00001100',
      durationDays: 28, startedOnIso: '2026-11-01', endDateIso: '2026-11-28', isInactive: false, isChronic: false,
    })
    // A MediCloud-only chart does not tag its rows 雲端.
    expect(row.dataOrigin).toBeUndefined()
  })

  it('keeps the visit a hospital order was written at and its route', () => {
    const [row] = medicationCheckRows([hospital('h1', 'Synthetic cream 1 %', '2026-11-10', {
      dosageInstruction: [{ route: { coding: [{ system: 'http://snomed.info/sct', code: '6064005' }] } }],
    })], { nowMs: NOW })
    expect(row).toMatchObject({ id: 'h1', encounterReference: 'Encounter/visit-1', route: 'TOP', dataOrigin: 'hospital' })
  })

  it('lists current rows first, newest first, as the medication list does', () => {
    const rows = medicationCheckRows([
      cloud('old', 'AC00002100', 'ENALAPRIL MALEATE', '2026-06-01'),
      cloud('new', 'AC00003100', 'SPIRONOLACTONE', '2026-11-05'),
      cloud('mid', 'AC00004100', 'TAMOXIFEN', '2026-10-30'),
    ], { nowMs: NOW })
    expect(rows.map((row) => row.id)).toEqual(['new', 'mid', 'old'])
    expect(rows[2]!.isInactive).toBe(true)
  })

  it('keeps one row for a confirmed hospital and cloud pair, named from the hospital record', () => {
    const merged = hospital('h2', 'Synthetic tab 5 mg', '2026-11-10', {
      _reconciledSourceReferences: ['MedicationRequest/h2', 'MedicationRequest/c2'],
      _sourcePrescriptionRecords: [
        { resourceType: 'MedicationRequest', id: 'h2', meta: { source: 'ehr-fhir-bridge/scraper' } },
        { resourceType: 'MedicationRequest', id: 'c2', meta: { source: 'https://medcloud2.nhi.gov.tw/' } },
      ],
    })
    const rows = medicationCheckRows([merged], { nowMs: NOW })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'h2', dataOrigin: 'hospital', reconciledOrderIds: ['h2', 'c2'] })
  })
})
