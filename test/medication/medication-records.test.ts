import { describe, expect, it } from 'vitest'
import {
  attachEncounterRefsForMeds,
  medicationEncounterIndex,
  medicationRecordOf,
  normalizeMedicationStatement,
  resolveMedicationReference,
  stampMedicationRequest,
} from '../../src/medication/medication-records'
import { enrichBundleWithNhiDrugTerminology } from '../../src/medication/nhi-terminology-enrichment-snapshot'

const visit = (id: string, start: string, provider: string) => ({ resourceType: 'Encounter', id, period: { start }, serviceProvider: { display: provider } })

describe('the medication steps of parse()', () => {
  it('links a cloud order to the visit of its day and requester, never an ambiguous one', () => {
    const index = medicationEncounterIndex([
      visit('ent', '2026-09-17T09:00:00+08:00', '合成診所'), visit('pharmacy', '2026-09-17', '合成藥局'),
      visit('a', '2026-09-18', '雙診所'), visit('b', '2026-09-18', '雙診所'),
    ])
    const [linked, other, ambiguous, explicit, kept] = attachEncounterRefsForMeds([
      { id: '1', authoredOn: '2026-09-17', requester: { display: '合成藥局 ' } },
      { id: '2', authoredOn: '2026-09-17', requester: { display: '別家' } },
      { id: '3', authoredOn: '2026-09-18', requester: { display: '雙診所' } },
      { id: '4', authoredOn: '2026-09-17', requester: { display: '合成診所' }, encounter: { reference: 'Encounter/own' } },
      { id: '5', authoredOn: '2026-09-17', requester: { display: '合成診所' } },
    ], index, (medication) => medication.id === '5')
    expect(linked).toMatchObject({ encounter: { reference: 'Encounter/pharmacy' }, _encounterInferred: true })
    expect(other.encounter).toBeUndefined()
    expect(ambiguous.encounter).toBeUndefined()
    expect(explicit.encounter).toEqual({ reference: 'Encounter/own' })
    expect(kept.encounter).toBeUndefined()
  })

  it('takes the drug from a referenced Medication and reads a statement as an order', () => {
    const medication = { resourceType: 'Medication', id: 'm1', code: { text: 'Synthetic tab 5 mg' } }
    const statement = resolveMedicationReference({ resourceType: 'MedicationStatement', id: 's1', status: 'active',
      medicationReference: { reference: 'Medication/m1' }, effectivePeriod: { start: '2026-08-01' }, dosage: [{ text: '1 tab QD' }],
      context: { reference: 'Encounter/e1' } }, new Map([['m1', medication]]))
    expect(statement).toMatchObject({ medicationCodeableConcept: { text: 'Synthetic tab 5 mg' }, _clinicalMedicationCodeProvenance: 'mapped-policy' })
    const record = medicationRecordOf(normalizeMedicationStatement(statement, '2026-09-01T00:00:00Z'))
    expect(record).toMatchObject({ id: 's1', authoredOn: '2026-08-01', dosageInstruction: [{ text: '1 tab QD' }],
      encounter: { reference: 'Encounter/e1' }, _sourceResourceType: 'MedicationStatement', _sourceCapturedAt: '2026-09-01T00:00:00Z', sourceSystem: 'fhir' })
  })

  it('stamps an order with the terminology of its linked knowledge', async () => {
    const result = await enrichBundleWithNhiDrugTerminology({ resourceType: 'Bundle', entry: [{ resource: { resourceType: 'MedicationRequest', id: 'mr',
      status: 'active', intent: 'order', authoredOn: '2026-07-01',
      medicationCodeableConcept: { coding: [{ system: 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw', code: 'BC20144289' }] } } }] },
    { recordedAt: '2026-07-02T00:00:00Z' })
    const resources = (result.bundle as { entry: { resource: any }[] }).entry.map((entry) => entry.resource)
    const knowledge = new Map(resources.filter((r) => r.resourceType === 'MedicationKnowledge').map((r) => [r.id, r]))
    const request = resources.find((r) => r.resourceType === 'MedicationRequest')
    const record = medicationRecordOf(stampMedicationRequest(request, request, knowledge))
    expect(record._sourceResourceType).toBe('MedicationRequest')
    expect(record.drugTerminology?.ingredientText).toBe('SULBACTAM (SODIUM) .25 GM+AMPICILLIN (SODIUM) .5 GM')
  })
})
