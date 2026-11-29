// Synthetic records only. Resolver cases ported from 醫析's jest tests
// (__tests__/features/medications/hospital-medication-names.test.tsx); the
// row and screen cases stay in 醫析.
import { describe, expect, it } from 'vitest'
import { hospitalMedicationDisplayName, resolveHospitalMedicationName, vghtpeMedicationIdentityExtension } from '../../src'

function concept(generic?: string, product?: string) {
  return {
    text: [generic, product].filter(Boolean).join(' / '),
    coding: [
      ...(generic ? [{ system: 'urn:oid:vgh.medication.generic', code: generic, display: generic }] : []),
      ...(product ? [{ system: 'urn:oid:vgh.medication.product', code: product, display: product }] : []),
    ],
  }
}

describe('北榮 recorded drug names', () => {
  it('uses the same-row explicit generic and keeps the recorded product', () => {
    const name = resolveHospitalMedicationName(concept('Letrozole FC tab 2.5 mg', 'Femara FC tab 2.5 mg'))
    expect(name).toMatchObject({ status: 'normalized', ingredientName: 'Letrozole', recordedStrengthText: '2.5 mg',
      source: 'recorded-generic-name', productName: 'Femara FC tab 2.5 mg', recordedProductName: 'Femara FC tab 2.5 mg' })
    expect(hospitalMedicationDisplayName(name)).toBe('Letrozole 2.5 mg')
  })

  it.each([
    ['Aromasin SC tab 25 mg', 'Exemestane'],
    ['Bio-cal plus chewable tab "pay"', 'Tricalcium phosphate / Cholecalciferol'],
    ['Meitifen SR FC * tab 75 mg', 'Diclofenac sodium'],
    ['PAXLOVID tab (eGFR&gt;59,30 tabs)', 'Nirmatrelvir / Ritonavir'],
  ])('resolves the verified recorded product alias %s', (product, ingredientName) => {
    expect(resolveHospitalMedicationName(concept(undefined, product))).toMatchObject({
      status: 'normalized', ingredientName, source: 'verified-product-alias', referenceUrl: expect.stringMatching(/^https:\/\//),
    })
  })

  it('handles a brand incorrectly placed in the generic field without calling it source ingredient evidence', () => {
    expect(resolveHospitalMedicationName(concept('Bio-cal plus chewable tab "pay"'))).toMatchObject({
      source: 'verified-product-alias', ingredientName: 'Tricalcium phosphate / Cholecalciferol',
    })
  })

  it('does not guess a changed strength, another brand variant, arbitrary free text, or another coding system', () => {
    for (const name of ['Aromasin SC tab 50 mg', 'Bio-cal chewable tab "pay"', 'Aromasin Forte SC tab 25 mg']) {
      expect(resolveHospitalMedicationName(concept(undefined, name))).toMatchObject({ status: 'unresolved' })
    }
    expect(resolveHospitalMedicationName({ text: 'Aromasin SC tab 25 mg' } as never)).toBeUndefined()
    expect(resolveHospitalMedicationName({ coding: [{ system: 'https://example.test/drugs', display: 'Aromasin SC tab 25 mg' }] })).toBeUndefined()
  })

  it('leaves conflicting or ambiguous source names unresolved', () => {
    expect(resolveHospitalMedicationName(concept('Letrozole FC tab 2.5 mg', 'Aromasin SC tab 25 mg'))).toMatchObject({ status: 'unresolved' })
    expect(resolveHospitalMedicationName(concept('Unknown generic', 'Femara FC tab 2.5 mg'))).toMatchObject({ status: 'unresolved' })
    expect(resolveHospitalMedicationName(concept('Aromasin SC tab 25 mg', 'Femara FC tab 2.5 mg'))).toMatchObject({ status: 'unresolved' })
    const ambiguous = concept('Letrozole FC tab 2.5 mg', 'Femara FC tab 2.5 mg')
    ambiguous.coding.push({ system: 'urn:oid:vgh.medication.generic', code: 'Trastuzumab Emtansine##*inj100mg', display: 'Trastuzumab Emtansine##*inj100mg' })
    expect(resolveHospitalMedicationName(ambiguous)).toMatchObject({ status: 'unresolved' })
  })

  it('retains combination ingredients and distinguishes trastuzumab emtansine from trastuzumab', () => {
    expect(resolveHospitalMedicationName(concept('Netupitant/Palonosetron cap', 'Akynzeo cap 300 mg/0.5 mg'))).toMatchObject({ ingredientName: 'Netupitant / Palonosetron' })
    expect(resolveHospitalMedicationName(concept('Trastuzumab Emtansine##*inj100mg'))).toMatchObject({ ingredientName: 'Trastuzumab emtansine' })
    expect(resolveHospitalMedicationName(concept('Trastuzumab "USA" ##* inj 1 mg'))).toMatchObject({ ingredientName: 'Trastuzumab' })
  })

  it('copies only recorded product strength', () => {
    expect(resolveHospitalMedicationName(concept('Benazon oint 20 g'))?.recordedStrengthText).toBeUndefined()
    expect(resolveHospitalMedicationName(concept('Platycodon fluidextract 120 ml'))?.recordedStrengthText).toBeUndefined()
    expect(resolveHospitalMedicationName(concept('Dextrose "YF"5%/0.45%NSinj 500ml')))
      .toMatchObject({ ingredientName: 'Dextrose / Sodium chloride', recordedStrengthText: '5% / 0.45%' })
  })

  it('takes the ingredient from the 北榮 medication index mark before any recorded-name alias', () => {
    const marked = { extension: [vghtpeMedicationIdentityExtension('a'.repeat(64), ['BC22981100'], 'CLOPIDOGREL 75 MG')] }
    expect(resolveHospitalMedicationName(concept(undefined, 'Plavix FC tab 75 mg'), marked)).toMatchObject({
      status: 'normalized', ingredientName: 'CLOPIDOGREL 75 MG', source: 'vghtpe-medication-index', version: 'vghtpe-medication-index-aaaaaaaaaaaa',
    })
    // An alias-resolved product keeps its alias when the index has no identity for it.
    const unlisted = { extension: [vghtpeMedicationIdentityExtension('a'.repeat(64), [])] }
    expect(resolveHospitalMedicationName(concept(undefined, 'Aromasin SC tab 25 mg'), unlisted)).toMatchObject({ source: 'verified-product-alias' })
  })
})
