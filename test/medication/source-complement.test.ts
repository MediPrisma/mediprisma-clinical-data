// Synthetic records only. complementHospitalFromCloud cases ported from 醫析's
// jest tests (__tests__/features/medications/merged-row-visit-context.test.tsx).
import { describe, expect, it } from 'vitest'
import {
  complementHospitalFromCloud,
  hospitalMedicationDisplayRecord,
  MEDCLOUD_ATC_LEVEL_3_URL,
  MEDCLOUD_SOURCE_SETTING_URL,
  organizationInstitutionName,
} from '../../src'

const ICD = [{ text: '乳房惡性腫瘤', coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'C50.912', display: '乳房惡性腫瘤' }] }]
const meta = { source: 'https://medcloud2.nhi.gov.tw/' }
const hospitalMeta = { source: 'ehr-fhir-bridge/scraper' }

describe('institution name', () => {
  it('keeps the first field without a trailing code', () => {
    expect(organizationInstitutionName('臺北榮總;門診;0601160016')).toBe('臺北榮總')
    expect(organizationInstitutionName(' 臺北榮總 ， 0601160016 ')).toBe('臺北榮總')
    expect(organizationInstitutionName('0601160016')).toBe('')
    expect(organizationInstitutionName('')).toBe('')
  })
})

describe('complementHospitalFromCloud', () => {
  const hospital = { id: 'h', meta: hospitalMeta, requester: { display: '臺北榮總' },
    reasonCode: undefined as any, dosageInstruction: [{ text: '1 TAB PO QD' }] }

  it('takes the same institution with its care setting', () => {
    const same = complementHospitalFromCloud(hospital, [{ id: 'c', meta, requester: { display: '臺北榮總;門診' } }])
    expect(same.requester.display).toBe('臺北榮總;門診')
  })

  it('never substitutes another institution, overwrites a recorded value or copies clinical facts', () => {
    const other = complementHospitalFromCloud(hospital, [{ id: 'c', meta, requester: { display: '振興醫院;門診' },
      dosageInstruction: [{ text: 'BID' }], status: 'active', dispenseRequest: { quantity: { value: 56 } } }])
    expect(other.requester.display).toBe('臺北榮總')
    expect(other).not.toHaveProperty('status')
    expect(other).not.toHaveProperty('dispenseRequest')
    expect(other.dosageInstruction[0].text).toBe('1 TAB PO QD')
    const recorded = complementHospitalFromCloud({ ...hospital, reasonCode: [{ text: 'hospital' }] }, [{ id: 'c', meta, reasonCode: ICD }])
    expect(recorded.reasonCode).toEqual([{ text: 'hospital' }])
  })

  it('adds a cloud value only when every cloud copy agrees', () => {
    const disagree = complementHospitalFromCloud(hospital, [{ id: 'c1', meta, reasonCode: ICD }, { id: 'c2', meta, reasonCode: [{ text: 'other' }] }])
    expect(disagree.reasonCode).toBeUndefined()
    const missing = complementHospitalFromCloud(hospital, [{ id: 'c1', meta, reasonCode: ICD }, { id: 'c2', meta }])
    expect(missing.reasonCode).toBeUndefined()
    const setting = { url: MEDCLOUD_SOURCE_SETTING_URL, valueString: '門診' }
    const agree = complementHospitalFromCloud(hospital, [{ id: 'c1', meta, extension: [setting] }, { id: 'c2', meta, extension: [setting] }])
    expect((agree as any).extension).toEqual([setting])
  })

  it('returns the hospital record itself when there is no cloud copy', () => {
    expect(complementHospitalFromCloud(hospital, [hospital, { id: 'x', meta: hospitalMeta }])).toBe(hospital)
  })
})

describe('hospitalMedicationDisplayRecord', () => {
  it('shows a confirmed union with the hospital order\'s clinical facts and the cloud visit context', () => {
    const hospitalOrder = { id: 'synthetic-order-a', resourceType: 'MedicationRequest', meta: hospitalMeta, status: 'active',
      authoredOn: '2026-10-01', requester: { display: '臺北榮總' }, dosageInstruction: [{ text: '1 TAB PO QD' }] }
    const cloudCopy = { id: 'synthetic-cloud-order-a', resourceType: 'MedicationRequest', meta, status: 'unknown', reasonCode: ICD,
      requester: { display: '臺北榮總;門診' }, extension: [{ url: MEDCLOUD_ATC_LEVEL_3_URL, valueCoding: { code: 'L02B' } }] }
    const union = { id: 'union', status: 'unknown', encounter: { reference: 'Encounter/e' },
      _sourcePrescriptionRecords: [hospitalOrder, cloudCopy], _reconciledSourceReferences: ['MedicationRequest/synthetic-order-a', 'MedicationRequest/synthetic-cloud-order-a'] }
    const before = JSON.stringify(union)
    const shown: any = hospitalMedicationDisplayRecord(union)
    expect(shown).toMatchObject({ id: 'union', status: 'active', authoredOn: '2026-10-01', encounter: { reference: 'Encounter/e' },
      requester: { display: '臺北榮總;門診' }, reasonCode: ICD, _sourceResourceType: 'MedicationRequest' })
    expect(shown.dosageInstruction).toEqual([{ text: '1 TAB PO QD' }])
    expect(shown._sourcePrescriptionRecords).toBe(union._sourcePrescriptionRecords)
    expect(JSON.stringify(union)).toBe(before)
  })

  it('leaves a record without a hospital source as it is', () => {
    const cloudOnly = { id: 'c', _sourcePrescriptionRecords: [{ id: 'c1', meta }] }
    expect(hospitalMedicationDisplayRecord(cloudOnly)).toBe(cloudOnly)
  })
})
