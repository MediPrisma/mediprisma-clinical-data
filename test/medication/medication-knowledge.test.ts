// The terminology parse() reads from the linked MedicationKnowledge (醫析 nhi-dictionary-errata.test.ts
// 「a cloud medication read from a bundle」, read here without LocalBundleService).
import { describe, expect, it } from 'vitest'
import { enrichBundleWithNhiDrugTerminology } from '../../src/medication/nhi-terminology-enrichment-snapshot'
import { medicationDrugTerminology, terminologyFromMedicationKnowledge } from '../../src/medication/medication-knowledge'

const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw'

async function enriched(code: string) {
  const result = await enrichBundleWithNhiDrugTerminology({
    resourceType: 'Bundle', type: 'collection',
    entry: [
      { resource: { resourceType: 'Patient', id: 'p1' } },
      { resource: { resourceType: 'MedicationRequest', id: 'mr', status: 'active', intent: 'order', authoredOn: '2026-07-01',
        medicationCodeableConcept: { coding: [{ system: NHI, code, display: 'SOURCE' }], text: 'SOURCE' } } },
    ],
  }, { recordedAt: '2026-07-02T00:00:00Z' })
  const resources = (result.bundle as { entry: { resource: any }[] }).entry.map((entry) => entry.resource)
  const knowledge = new Map(resources.filter((r) => r.resourceType === 'MedicationKnowledge').map((r) => [r.id, r]))
  return { request: resources.find((r) => r.resourceType === 'MedicationRequest'), knowledge }
}

describe('medication terminology from MedicationKnowledge', () => {
  it('carries the corrected ingredient while the stored MedicationKnowledge stays official', async () => {
    const { request, knowledge } = await enriched('BC20144289')
    expect([...knowledge.values()][0].ingredient[0].itemCodeableConcept.text).toBe('AMPICILLIN SODIUM .5 GM')
    expect(terminologyFromMedicationKnowledge(request, knowledge)?.ingredientText).toBe('AMPICILLIN SODIUM .5 GM')
    expect(medicationDrugTerminology(request, knowledge)).toMatchObject({
      source: 'nhi-official-drug-master',
      snapshotId: 'nhi-drug-terminology-20260728',
      ingredientText: 'SULBACTAM (SODIUM) .25 GM+AMPICILLIN (SODIUM) .5 GM',
      officialIngredientText: 'AMPICILLIN SODIUM .5 GM',
    })
  })

  it('reads the full ATC code and its governed levels', async () => {
    const { request, knowledge } = await enriched('BC23404238')
    const terminology = medicationDrugTerminology(request, knowledge)
    expect(terminology?.atcCode).toMatch(/^L01BC/)
    expect(terminology?.atcLevel2Code).toBe('L01')
    expect(terminology?.doseForm).toBeTruthy()
  })

  it('has none for a record with no linked knowledge', () => {
    expect(medicationDrugTerminology({ resourceType: 'MedicationRequest' }, new Map())).toBeUndefined()
  })
})
