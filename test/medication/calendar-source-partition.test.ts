// Synthetic records only. Cases ported from 醫析's jest tests
// (__tests__/shared/utils/medication-calendar.test.ts, chronic-slip-fills.test.ts,
// __tests__/features/medications/remaining-supply.test.ts).
import { describe, expect, it } from 'vitest'
import {
  chronicSlipFills,
  hasCloudCoverageDerivedStatus,
  hasExplicitChronicNote,
  isLegacyRemainingSupplyMedication,
  isMedcloudSource,
  isNhiDrugCodeSystem,
  isVghtpeSource,
  medicationClinicalDay,
  medicationSourceModule,
  medicationSupplyDaysRemaining,
  medicationSupplyEndDay,
  partitionMedicationRecords,
  sourceSelfPurchase,
} from '../../src'

const SOURCE_MODULE = 'https://cloud-wildcatch.invalid/fhir/CodeSystem/source-module'

type Record = { id: string; meta?: { tag?: Array<{ system?: string; code?: string }> }; dosageInstruction?: Array<{ text?: string }> }

describe('medication calendar', () => {
  it('uses inclusive source calendar dates across month and timezone boundaries', () => {
    expect(medicationSupplyEndDay('2026-10-19T00:00:00+08:00', 28)).toBe('2026-11-15')
    expect(medicationSupplyEndDay('2028-02-28', 3)).toBe('2028-03-01')
    expect(medicationSupplyEndDay('2026-10-19', 1)).toBe('2026-10-19')
    expect(medicationSupplyDaysRemaining('2026-11-15', Date.parse('2026-10-20T23:59:00+08:00'))).toBe(27)
    expect(medicationSupplyDaysRemaining('2026-11-15', Date.parse('2026-11-15T23:59:00+08:00'))).toBe(1)
    expect(medicationSupplyDaysRemaining('2026-11-15', Date.parse('2026-11-16T00:01:00+08:00'))).toBe(-1)
  })

  it('dates an early-morning Taiwan timestamp on its Taiwan day', () => {
    expect(medicationClinicalDay('2026-10-23T00:30:00+08:00')).toBe('2026-10-23')
    expect(medicationClinicalDay('2026-10-22T16:30:00Z')).toBe('2026-10-23')
    expect(medicationClinicalDay('2026-10-23T00:30:00')).toBe('2026-10-23')
    expect(medicationClinicalDay(undefined)).toBeUndefined()
  })

  it('does not throw on an out-of-range duration or timestamp', () => {
    expect(medicationClinicalDay(1e20)).toBeUndefined()
    expect(medicationSupplyEndDay('2026-10-19', 1e20)).toBeUndefined()
    expect(medicationSupplyEndDay('2026-10-19', 2.5)).toBeUndefined()
  })

  it('shows zero remaining days after an exact ending instant, even on the same clinical day', () => {
    expect(medicationSupplyDaysRemaining('2026-10-21T00:00:00+08:00', Date.parse('2026-10-21T10:00:00+08:00'))).toBe(0)
    expect(medicationSupplyDaysRemaining('2026-10-21T23:59:59+08:00', Date.parse('2026-10-21T10:00:00+08:00'))).toBe(1)
  })
})

describe('medication source', () => {
  it('recognises 北榮 records by tag and by the legacy exporter source', () => {
    expect(isVghtpeSource({ meta: { tag: [{ system: 'urn:wildcatch:source', code: 'vghtpe-outpatient-supplement' }] } })).toBe(true)
    expect(isVghtpeSource({ meta: { source: 'ehr-fhir-bridge/scraper' } })).toBe(true)
    expect(isVghtpeSource({ meta: { source: 'https://web9.vghtpe.gov.tw/emr/qemr/x' } })).toBe(true)
    expect(isVghtpeSource({ meta: { source: 'https://medcloud2.nhi.gov.tw/x' } })).toBe(false)
    expect(isMedcloudSource({ meta: { source: 'https://medcloud2.nhi.gov.tw/imu/x' } })).toBe(true)
    expect(isMedcloudSource({})).toBe(false)
  })

  it('accepts both TW Core NHI drug code systems', () => {
    expect(isNhiDrugCodeSystem('https://twcore.mohw.gov.tw/CodeSystem/nhi-drug-code')).toBe(true)
    expect(isNhiDrugCodeSystem('https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw')).toBe(true)
    expect(isNhiDrugCodeSystem('http://www.whocc.no/atc')).toBe(false)
    expect(isNhiDrugCodeSystem(undefined)).toBe(false)
  })

  it('reads coverage-derived status only from an IMUE0008 tag', () => {
    expect(hasCloudCoverageDerivedStatus({ meta: { tag: [{ system: SOURCE_MODULE, code: 'imue0008' }] } })).toBe(true)
    expect(hasCloudCoverageDerivedStatus({ meta: { tag: [{ system: SOURCE_MODULE, code: 'IMUE0120' }] } })).toBe(false)
  })

  it('reads self-purchase only from an explicit field', () => {
    expect(sourceSelfPurchase({ note: [{ text: '自購：Y' }] })).toBe(true)
    expect(sourceSelfPurchase({ note: [{ text: '是否自購: 否' }] })).toBe(false)
    expect(sourceSelfPurchase({ note: [{ text: '病人想自費購買' }] })).toBeUndefined()
  })

  it('reads the structured fill count first', () => {
    expect(chronicSlipFills({ dispenseRequest: { numberOfRepeatsAllowed: 2 } }, 7)).toBe(3)
    expect(chronicSlipFills({ dispenseRequest: { numberOfRepeatsAllowed: 1 } }, undefined)).toBe(2)
  })

  it('reads the months of a 慢簽 remark when each fill is about a month', () => {
    expect(chronicSlipFills({ note: [{ text: '慢簽(三個月)' }] }, 30)).toBe(3)
    expect(chronicSlipFills({ note: [{ text: '慢箋（2個月）' }] }, 28)).toBe(2)
    expect(chronicSlipFills({ note: [{ text: '慢簽(三個月)' }] }, 14)).toBeUndefined()
    expect(chronicSlipFills({ note: [{ text: '慢簽' }] }, 30)).toBeUndefined()
    expect(chronicSlipFills({ note: [{ text: '慢簽(五個月)' }] }, 30)).toBeUndefined()
    expect(chronicSlipFills({ dispenseRequest: { numberOfRepeatsAllowed: 5 } }, 30)).toBeUndefined()
  })

  it('recognises an explicit chronic-slip remark only', () => {
    expect(hasExplicitChronicNote({ note: [{ text: '慢箋' }] })).toBe(true)
    expect(hasExplicitChronicNote({ note: [{ text: '處方類型：慢性處方箋' }] })).toBe(true)
    expect(hasExplicitChronicNote({ note: [{ text: '慢簽(三個月)' }] })).toBe(true)
    expect(hasExplicitChronicNote({ note: [{ text: '下次開慢箋' }] })).toBe(false)
  })
})

describe('prescriptions apart from remaining-supply records', () => {
  it('keeps a legacy IMUE0120 MedicationRequest out of prescription consumers', () => {
    const legacy: Record = {
      id: 'legacy-remaining',
      meta: { tag: [{ system: SOURCE_MODULE, code: 'imue0120' }] },
      dosageInstruction: [{ text: 'ASORDER' }],
    }
    const prescription: Record = { id: 'prescription-qod', dosageInstruction: [{ text: 'QOD' }] }

    expect(medicationSourceModule(legacy)).toBe('IMUE0120')
    expect(isLegacyRemainingSupplyMedication(legacy)).toBe(true)
    const result = partitionMedicationRecords([legacy, prescription])
    expect(result.prescriptions.map((medication) => medication.id)).toEqual(['prescription-qod'])
    expect(result.legacyRemainingSupply.map((medication) => medication.id)).toEqual(['legacy-remaining'])
  })

  it('does not classify by dosage text', () => {
    const asOrder: Record = { id: 'p', dosageInstruction: [{ text: 'ASORDER' }] }
    expect(partitionMedicationRecords([asOrder]).prescriptions).toEqual([asOrder])
  })
})
