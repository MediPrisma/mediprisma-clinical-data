// '/enrichment-rows' gives the enrichment of '/enrichment' when the caller supplies the snapshot
// rows of the codes a Bundle uses, and never loads the 12 MB snapshot data (clinical-data#30).
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { enrichBundleWithNhiDrugTerminology } from '../../src/medication/nhi-terminology-enrichment-snapshot'
import {
  enrichBundleWithNhiDrugTerminologyFromRows,
  type NhiDrugSnapshotIndexedRow,
} from '../../src/enrichment-rows'
import { NHI_DRUG_TERMINOLOGY_SNAPSHOT } from '../../src/vendor/nhi-drug-terminology/snapshot'
import interactionBundle from '../fixtures/interaction-bundle.json'

const NHI = 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw'
const PRODUCT = 'urn:oid:vgh.medication.product'
const CONCOR = 'Concor FC * tab 1.25 mg'
const recordedAt = '2026-11-30T00:00:00Z'

const asked: string[][] = []
function rowsFromSnapshot(codes: readonly string[]): NhiDrugSnapshotIndexedRow[] {
  asked.push([...codes])
  const wanted = new Set(codes)
  return NHI_DRUG_TERMINOLOGY_SNAPSHOT.rows.flatMap((row, rowIndex) => wanted.has(row[0]) ? [{ row, rowIndex }] : [])
}

const request = (id: string, overrides: Record<string, unknown>) => ({
  resourceType: 'MedicationRequest', id, status: 'active', intent: 'order', authoredOn: '2024-04-01T09:00:00+08:00', ...overrides,
})
const coded = (code: string, system = NHI) => ({ medicationCodeableConcept: { coding: [{ system, code }] } })
const bundleOf = (...resources: Record<string, unknown>[]) => ({
  resourceType: 'Bundle', type: 'collection', entry: resources.map((resource) => ({ resource })),
})

const bundles: Record<string, () => Record<string, unknown>> = {
  'the interaction fixture': () => structuredClone(interactionBundle) as Record<string, unknown>,
  'NHI codes: resolved, lower case, unknown, ambiguous and undated': () => bundleOf(
    request('resolved', coded('AC49322100')),
    request('lower-case', coded('ac49322100')),
    request('unknown', coded('ZZ99999999')),
    request('ambiguous', { medicationCodeableConcept: { coding: [{ system: NHI, code: 'AC49322100' }, { system: NHI, code: 'BC24039100' }] } }),
    request('undated', { ...coded('BC24039100'), authoredOn: undefined }),
  ),
  'a prescription dated after the snapshot and one before the code existed': () => bundleOf(
    request('newer', { ...coded('BC24039100'), authoredOn: '2027-03-01' }),
    request('older', { ...coded('BC24039100'), authoredOn: '1990-01-01' }),
  ),
  'a VGH hospital order with an index identity beside its cloud copy': () => bundleOf(
    request('hospital', {
      meta: { source: 'ehr-fhir-bridge/scraper' }, authoredOn: '2026-09-17T09:30:00+08:00',
      medicationCodeableConcept: { text: CONCOR, coding: [{ system: PRODUCT, code: CONCOR, display: CONCOR }] },
    }),
    request('cloud', { ...coded('BC24039100'), meta: { source: 'https://medcloud2.nhi.gov.tw/' }, authoredOn: '2026-09-17' }),
  ),
  'a source WHO ATC code only': () => bundleOf(
    request('atc', coded('C08CA01', 'http://www.whocc.no/atc')),
  ),
  'no medication the enrichment acts on': () => bundleOf(
    request('uncoded', { medicationCodeableConcept: { text: 'Amlodipine' } }),
  ),
}

describe('enrichment from caller-supplied snapshot rows', () => {
  it.each(Object.keys(bundles))('equals the bundled-snapshot enrichment for %s', async (name) => {
    const full = await enrichBundleWithNhiDrugTerminology(bundles[name](), { recordedAt })
    const fromRows = await enrichBundleWithNhiDrugTerminologyFromRows(bundles[name](), rowsFromSnapshot, { recordedAt })
    expect(fromRows).toEqual(full)
  })

  it('exercises resolved knowledge and a hospital ATC, so the comparison above is not of empty results', async () => {
    const codes = await enrichBundleWithNhiDrugTerminologyFromRows(bundles['NHI codes: resolved, lower case, unknown, ambiguous and undated'](), rowsFromSnapshot, { recordedAt })
    expect(codes.report.status).toBe('enriched')
    expect(codes.report.linkedRequestCount).toBeGreaterThan(0)
    const hospital = await enrichBundleWithNhiDrugTerminologyFromRows(bundles['a VGH hospital order with an index identity beside its cloud copy'](), rowsFromSnapshot, { recordedAt })
    const order = (hospital.bundle.entry as any[]).find((entry) => entry.resource.id === 'hospital').resource
    expect(order.hospitalAtcClassification?.atcCode).toMatch(/^C07/)
  })

  it('asks once per Bundle, for upper-case codes that include the hospital identity codes, and not at all when nothing applies', async () => {
    asked.length = 0
    await enrichBundleWithNhiDrugTerminologyFromRows(bundles['a VGH hospital order with an index identity beside its cloud copy'](), rowsFromSnapshot, { recordedAt })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('BC24039100')
    expect(asked[0].length).toBeGreaterThan(1)
    expect(asked[0].every((code) => code === code.toUpperCase())).toBe(true)

    asked.length = 0
    await enrichBundleWithNhiDrugTerminologyFromRows(bundles['no medication the enrichment acts on'](), rowsFromSnapshot, { recordedAt })
    expect(asked).toHaveLength(0)
  })

  it('classifies a source WHO ATC code without reading rows, even when they cannot be read', async () => {
    let calls = 0
    const result = await enrichBundleWithNhiDrugTerminologyFromRows(bundles['a source WHO ATC code only'](), () => { calls += 1; throw new Error('store closed') }, { recordedAt })
    expect(calls).toBe(0)
    expect(result.report.sourceAtcFallbackCount).toBe(1)
    expect(result).toEqual(await enrichBundleWithNhiDrugTerminology(bundles['a source WHO ATC code only'](), { recordedAt }))
  })

  it('reports unavailable and keeps the Bundle when the rows cannot be read', async () => {
    const bundle = bundles['NHI codes: resolved, lower case, unknown, ambiguous and undated']()
    const result = await enrichBundleWithNhiDrugTerminologyFromRows(bundle, () => { throw new Error('store closed') }, { recordedAt })
    expect(result.report.status).toBe('unavailable')
    expect(result.bundle).toBe(bundle)
  })
})

describe("the '/enrichment-rows' module graph", () => {
  function graph(entry: string, seen = new Set<string>()): Set<string> {
    if (seen.has(entry)) return seen
    seen.add(entry)
    if (!entry.endsWith('.ts')) return seen
    const source = readFileSync(entry, 'utf8')
    for (const [, specifier] of source.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const target = resolve(dirname(entry), specifier)
      graph(/\.json$/.test(target) ? target : `${target}.ts`, seen)
    }
    return seen
  }
  const root = join(__dirname, '../../src')
  const isSnapshotData = (file: string) => /nhi-drug-terminology-\d+\.data\.json$/.test(file)

  it('does not reach the 12 MB snapshot data file', () => {
    const files = [...graph(join(root, 'enrichment-rows.ts'))]
    expect(files.length).toBeGreaterThan(5)
    expect(files.filter(isSnapshotData)).toEqual([])
  })

  it('would be caught if it did: the same walk finds the data file from /enrichment', () => {
    expect([...graph(join(root, 'enrichment.ts'))].filter(isSnapshotData)).toHaveLength(1)
  })
})
