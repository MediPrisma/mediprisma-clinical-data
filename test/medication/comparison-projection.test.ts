// Synthetic records only. 醫析 covers this through its row hook; these call the
// projection directly.
import { describe, expect, it } from 'vitest'
import {
  complementComparisonRecord,
  projectHospitalMedicationComparisons,
  projectMedicationComparisons,
  selectHospitalMedicationComparisons,
  type SourceRecordComparison,
} from '../../src'

const hospitalMeta = { source: 'ehr-fhir-bridge/scraper' }
const cloudMeta = { source: 'https://medcloud2.nhi.gov.tw/imu/x' }
const candidate = (warnings?: string[]): SourceRecordComparison => ({
  status: 'candidate', references: ['MedicationRequest/h', 'MedicationRequest/c'], ...(warnings ? { warnings } : {}),
})

type Row = { id: string; origin?: string; inactive?: boolean; uncertain?: boolean; comparison?: SourceRecordComparison }
const state = (row: Row) => ({ dataOrigin: row.origin, isInactive: !!row.inactive, currentnessUncertain: row.uncertain })

describe('projectMedicationComparisons', () => {
  it('shows a hospital/cloud candidate pair as the hospital row, owning the cloud copy', () => {
    const rows: Row[] = [
      { id: 'c', origin: 'medcloud', comparison: candidate() },
      { id: 'h', origin: 'hospital', comparison: candidate() },
      { id: 'other', origin: 'medcloud' },
    ]
    const out = projectMedicationComparisons(rows, row => row.comparison, state)
    expect(out.map(item => item.record.id)).toEqual(['h', 'other'])
    expect(out[0]).toMatchObject({ collapsed: true, ownedIds: ['h', 'c'], warnings: [] })
    expect(out[0].sources?.map(source => source.id)).toEqual(['h', 'c'])
    expect(out[1]).toEqual({ record: rows[2] })
  })

  it('never lets a current cloud copy make an ended hospital order current, and says the two differ', () => {
    const rows: Row[] = [
      { id: 'h', origin: 'hospital', inactive: true, comparison: candidate(['source-status-conflict']) },
      { id: 'c', origin: 'medcloud', comparison: candidate(['source-status-conflict']) },
    ]
    const [only, ...rest] = projectMedicationComparisons(rows, row => row.comparison, state)
    expect(rest).toEqual([])
    expect(only.record.id).toBe('h')
    expect(only.warnings).toEqual(['source-status-conflict', 'source-currentness-differs'])
  })

  it('keeps both rows when neither is a hospital order, current one first when the shown rows ended', () => {
    const rows: Row[] = [
      { id: 'h', origin: 'medcloud', inactive: true, comparison: candidate() },
      { id: 'c', origin: 'medcloud', comparison: candidate() },
    ]
    const out = projectMedicationComparisons(rows, row => row.comparison, state)
    expect(out.map(item => item.record.id)).toEqual(['h', 'c'])
    expect(out[0].ownedIds).toEqual(['h'])
    expect(out.every(item => item.collapsed === false)).toBe(true)
  })

  it('marks a group whose partner is not in view', () => {
    const rows: Row[] = [{ id: 'h', origin: 'hospital', comparison: candidate() }]
    expect(projectMedicationComparisons(rows, row => row.comparison, state)).toEqual([
      { record: rows[0], comparison: rows[0].comparison, sources: [rows[0]], warnings: ['source-partners-not-in-view'] },
    ])
  })

  it('passes a confirmed union through as one record', () => {
    const rows: Row[] = [{ id: 'u', comparison: { status: 'confirmed', references: ['MedicationRequest/h', 'MedicationRequest/c'] } }]
    expect(projectMedicationComparisons(rows, row => row.comparison, state)).toEqual([{ record: rows[0] }])
  })
})

describe('hospital-primary record set for AI and CDSS', () => {
  const hospital = { id: 'h', meta: hospitalMeta, requester: { display: '臺北榮總' }, _sourceRecordComparison: candidate() }
  const cloud = { id: 'c', meta: cloudMeta, requester: { display: '臺北榮總;門診' }, reasonCode: [{ text: '高血壓' }], _sourceRecordComparison: candidate() }

  it('keeps the hospital record with the visit context its cloud copy showed', () => {
    const before = JSON.stringify([cloud, hospital])
    const selected = selectHospitalMedicationComparisons<any>([cloud, hospital])
    expect(selected).toHaveLength(1)
    expect(selected[0]).toMatchObject({ id: 'h', requester: { display: '臺北榮總;門診' }, reasonCode: [{ text: '高血壓' }] })
    expect(JSON.stringify([cloud, hospital])).toBe(before)
    expect(projectHospitalMedicationComparisons<any>([cloud, hospital])[0].ownedIds).toEqual(['h', 'c'])
  })

  it('returns the same array when nothing is folded', () => {
    const plain = [{ id: 'a' }, { id: 'b' }]
    expect(selectHospitalMedicationComparisons(plain)).toBe(plain)
  })

  it('does not complement a cloud record standing for its group', () => {
    const item = { record: cloud, sources: [cloud, hospital], comparison: candidate() }
    expect(complementComparisonRecord<any>(item)).toBe(cloud)
  })
})
