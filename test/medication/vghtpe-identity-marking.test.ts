// The marking tests of 醫析's __tests__/infrastructure/fhir/vghtpe-medication-identity-pairing.test.ts,
// moved with markVghtpeMedicationIdentities; the enrichment and pairing tests stay there until those move.
import { describe, expect, it } from 'vitest'
import { markVghtpeMedicationIdentities } from '../../src/medication/vghtpe-identity-marking'
import { VGHTPE_MEDICATION_IDENTITY_URL, vghtpeMedicationIdentityCodes, vghtpeMedicationIdentityIngredient,
  vghtpeMedicationIdentityExtension, hasVghtpeMedicationIdentityCheck } from '../../src/medication/hospital-medication-index'
const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw'
const PRODUCT = 'urn:oid:vgh.medication.product'
const GENERIC = 'urn:oid:vgh.medication.generic'
// Concor FC * tab 1.25 mg is in the committed index with BC24039100 among its
// codes; BC24040100 is not one of them (another strength).
const CONCOR = 'Concor FC * tab 1.25 mg'

function hospitalOrder(overrides: Record<string, any> = {}): any {
  return {
    resourceType: 'MedicationRequest', id: 'hospital-med', meta: { source: 'ehr-fhir-bridge/scraper' },
    status: 'active', intent: 'order', subject: { reference: 'Patient/synthetic' }, authoredOn: '2026-09-17T09:30:00+08:00',
    identifier: [{ system: 'urn:oid:vgh.medication.order', value: 'synthetic-case-1' }],
    medicationCodeableConcept: { text: CONCOR, coding: [{ system: PRODUCT, code: CONCOR, display: CONCOR }] },
    dosageInstruction: [{ text: '1 TAB PO QD', doseAndRate: [{ doseQuantity: { value: 1, unit: 'TAB' } }] }],
    ...overrides,
  }
}

function cloudOrder(overrides: Record<string, any> = {}): any {
  return {
    resourceType: 'MedicationRequest', id: 'cloud-med', meta: { source: 'https://medcloud2.nhi.gov.tw/' },
    status: 'unknown', intent: 'order', subject: { reference: 'Patient/synthetic' }, authoredOn: '2026-09-17',
    requester: { display: '臺北榮總;門診' }, reasonCode: [{ coding: [{ code: 'I10' }], text: '本態性高血壓' }],
    medicationCodeableConcept: { coding: [{ system: NHI, code: 'BC24039100', display: 'CONCOR 1.25MG' }] },
    ...overrides,
  }
}

async function marked(...orders: any[]): Promise<any[]> {
  const bundle = await markVghtpeMedicationIdentities({ resourceType: 'Bundle', entry: orders.map(resource => ({ resource })) })
  return (bundle.entry as any[]).map(entry => entry.resource)
}

describe('VGH medication index identity mark', () => {
  it('marks a hospital order with every NHI code of its one identity and leaves cloud orders alone', async () => {
    const [hospital, cloud] = await marked(hospitalOrder(), cloudOrder())
    expect(vghtpeMedicationIdentityCodes(hospital)?.has('BC24039100')).toBe(true)
    expect(vghtpeMedicationIdentityCodes(hospital)?.has('BC24040100')).toBe(false)
    expect(hospital.medicationCodeableConcept.coding).toEqual([{ system: PRODUCT, code: CONCOR, display: CONCOR }])
    expect(cloud.extension).toBeUndefined()
  })

  it('carries the identity ingredient, and treats an older mark without it as unchecked', async () => {
    const [hospital] = await marked(hospitalOrder())
    // The identity's products word the salt two ways; the mark names neither.
    expect(vghtpeMedicationIdentityIngredient(hospital)?.ingredientText).toBe('BISOPROLOL 1.25 MG')
    expect(hasVghtpeMedicationIdentityCheck(hospital)).toBe(true)
    const older = { extension: [{ url: VGHTPE_MEDICATION_IDENTITY_URL, extension: [{ url: 'index', valueString: 'x' }, { url: 'nhiCode', valueCode: 'BC24039100' }] }] }
    expect(hasVghtpeMedicationIdentityCheck(older)).toBe(false)
    expect(hasVghtpeMedicationIdentityCheck({ extension: [vghtpeMedicationIdentityExtension('x', [])] })).toBe(true)
  })

  it('records an unresolved check without codes and replaces a previous mark', async () => {
    const stale = { url: VGHTPE_MEDICATION_IDENTITY_URL, extension: [{ url: 'nhiCode', valueCode: 'BC24039100' }] }
    const [hospital] = await marked(hospitalOrder({ extension: [stale],
      medicationCodeableConcept: { coding: [{ system: PRODUCT, code: 'Synthetic unlisted tab 5 mg' }] } }))
    expect(hospital.extension).toHaveLength(1)
    expect(hospital.extension[0].url).toBe(VGHTPE_MEDICATION_IDENTITY_URL)
    expect(vghtpeMedicationIdentityCodes(hospital)).toBeUndefined()
  })

  it('gives no identity when the generic and product fields name two different drugs', async () => {
    const [hospital] = await marked(hospitalOrder({ medicationCodeableConcept: { coding: [
      { system: GENERIC, code: 'Norvasc * tab 5 mg' }, { system: PRODUCT, code: CONCOR },
    ] } }))
    expect(vghtpeMedicationIdentityCodes(hospital)).toBeUndefined()
  })

  it('returns the same Bundle when every hospital order already carries the current mark', async () => {
    const once = await markVghtpeMedicationIdentities({ resourceType: 'Bundle', entry: [{ resource: hospitalOrder() }] })
    expect(await markVghtpeMedicationIdentities(once)).toBe(once)
  })

})
