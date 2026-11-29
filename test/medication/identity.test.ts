// Synthetic records only. Identity cases ported from 醫析's jest tests
// (__tests__/shared/utils/fhir-display-helpers.test.ts).
import { describe, expect, it } from 'vitest'
import {
  hasVghtpeMedicationAtcCheck,
  hasVghtpeMedicationIdentityCheck,
  hospitalMedicationNameKey,
  isChronicPrescription,
  medicationClinicalIdentityKey,
  medicationSourceCode,
  VGHTPE_MEDICATION_ATC_CHECK,
  VGHTPE_MEDICATION_IDENTITY_URL,
  vghtpeMedicationIdentityCodes,
  vghtpeMedicationIdentityExtension,
  vghtpeMedicationIdentityIngredient,
} from '../../src'

describe('medication clinical identity', () => {
  const terminology = {
    officialProductUrl: 'https://lmspiq.fda.gov.tw/web/DRPIQ/DRPIQ1000Result?licId=01034670',
    ingredientText: 'FOLIC ACID 5 MG',
    doseForm: '膜衣錠',
  }

  function medication(code: string, overrides: Record<string, unknown> = {}) {
    return {
      medicationCodeableConcept: { coding: [{ system: 'https://twcore.mohw.gov.tw/CodeSystem/nhi-drug-code', code }] },
      drugTerminology: terminology,
      ...overrides,
    }
  }

  it('groups NHI package-code variants of the same governed product', () => {
    const standardTablet = medication('AC34670100')
    const standardPackage = medication('AC346701G0')
    expect(medicationClinicalIdentityKey(standardTablet)).toBe(medicationClinicalIdentityKey(standardPackage))
    expect(medicationSourceCode(standardTablet)).toBe('AC34670100')
    expect(medicationSourceCode(standardPackage)).toBe('AC346701G0')
  })

  it('keeps the same ingredient separate when the official product differs', () => {
    const second = medication('NHI-B', { drugTerminology: { ...terminology,
      officialProductUrl: 'https://lmspiq.fda.gov.tw/web/DRPIQ/DRPIQ1000Result?licId=99999999' } })
    expect(medicationClinicalIdentityKey(medication('NHI-A'))).not.toBe(medicationClinicalIdentityKey(second))
  })

  it('fails closed to the full source code when governed fields are incomplete', () => {
    const first = medication('AC34670100', { drugTerminology: { ...terminology, doseForm: undefined } })
    const second = medication('AC346701G0', { drugTerminology: { ...terminology, doseForm: undefined } })
    expect(medicationClinicalIdentityKey(first)).not.toBe(medicationClinicalIdentityKey(second))
    expect(medicationClinicalIdentityKey(first)).toBe('source-code|HTTPS://TWCORE.MOHW.GOV.TW/CODESYSTEM/NHI-DRUG-CODE|AC34670100')
  })

  it('falls back to the recorded name, and to nothing', () => {
    expect(medicationClinicalIdentityKey({ medicationCodeableConcept: { text: ' Aspirin  100mg ' } })).toBe('source-display|ASPIRIN 100MG')
    expect(medicationClinicalIdentityKey({})).toBe('')
  })

  it('reads a chronic prescription from courseOfTherapyType code or text', () => {
    expect(isChronicPrescription({ courseOfTherapyType: { coding: [{ code: 'continuous' }] } })).toBe(true)
    expect(isChronicPrescription({ courseOfTherapyType: { text: 'Continuous long term therapy' } })).toBe(true)
    expect(isChronicPrescription({ courseOfTherapyType: { coding: [{ code: 'acute' }] } })).toBe(false)
    expect(isChronicPrescription({})).toBe(false)
  })
})

describe('北榮 medication-index identity mark', () => {
  const order = (nhiCodes: string[], ingredient?: string) => ({ extension: [vghtpeMedicationIdentityExtension('abc123', nhiCodes, ingredient)] })

  it('reads back the codes and ingredient it wrote', () => {
    const marked = order(['ac34670100', 'AC346701G0'], 'Folic acid')
    expect(marked.extension[0].url).toBe(VGHTPE_MEDICATION_IDENTITY_URL)
    expect([...vghtpeMedicationIdentityCodes(marked) ?? []]).toEqual(['AC34670100', 'AC346701G0'])
    expect(vghtpeMedicationIdentityIngredient(marked)).toEqual({ ingredientText: 'Folic acid', indexSha256: 'abc123' })
    expect(hasVghtpeMedicationIdentityCheck(marked)).toBe(true)
  })

  it('asks again for a mark with codes but no ingredient, or an old ATC check', () => {
    expect(hasVghtpeMedicationIdentityCheck(order(['AC34670100']))).toBe(false)
    expect(hasVghtpeMedicationIdentityCheck(order([]))).toBe(true)
    expect(hasVghtpeMedicationAtcCheck(order(['AC34670100'], 'Folic acid'))).toBe(false)
    const checked = order(['AC34670100'], 'Folic acid')
    checked.extension[0].extension.push({ url: 'atcCheck', valueString: VGHTPE_MEDICATION_ATC_CHECK } as any)
    expect(hasVghtpeMedicationAtcCheck(checked)).toBe(true)
  })

  it('ignores two marks on one order', () => {
    const twice = { extension: [...order(['A']).extension, ...order(['B']).extension] }
    expect(vghtpeMedicationIdentityCodes(twice)).toBeUndefined()
  })

  it('compares hospital names by typography only', () => {
    expect(hospitalMedicationNameKey('Metformin (Glucophage)#tab 500mg')).toBe(hospitalMedicationNameKey('ＭＥＴＦＯＲＭＩＮ (Glucophage)# tab 500mg'))
    expect(hospitalMedicationNameKey('A &gt; B')).toBe('a>b')
    expect(hospitalMedicationNameKey('Morphine #')).not.toBe(hospitalMedicationNameKey('Morphine'))
  })
})
