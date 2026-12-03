// The resolver over a subset of the snapshot rows, and the manifest on its own (clinical-data#30):
// what a caller needs to resolve codes without loading the 12 MB snapshot data.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_NHI_DRUG_TERMINOLOGY_RESOLVER } from '../../src/vendor/nhi-drug-terminology/default-resolver'
import { NHI_DRUG_TERMINOLOGY_MANIFEST } from '../../src/vendor/nhi-drug-terminology/manifest'
import { createNhiDrugTerminologyLookup } from '../../src/vendor/nhi-drug-terminology/resolve'
import { NHI_DRUG_TERMINOLOGY_SNAPSHOT } from '../../src/vendor/nhi-drug-terminology/snapshot'

const vendor = join(__dirname, '../../src/vendor/nhi-drug-terminology')
const rowsOf = (codes: string[]) => NHI_DRUG_TERMINOLOGY_SNAPSHOT.rows
  .flatMap((row, rowIndex) => codes.includes(row[0]) ? [{ row, rowIndex }] : [])

describe('createNhiDrugTerminologyLookup', () => {
  const inputs = [
    { nhiDrugCode: 'AC49322100', prescriptionDate: '2024-04-01' },
    { nhiDrugCode: 'ac49322100 ', prescriptionDate: '2024-04-01' },
    { nhiDrugCode: 'BC24039100', prescriptionDate: '2026-07-28' },
    { nhiDrugCode: 'BC24039100', prescriptionDate: '1990-01-01' },
    { nhiDrugCode: 'BC24039100', prescriptionDate: '2027-03-01' },
    { nhiDrugCode: 'BC24039100', prescriptionDate: 'not-a-date' },
    { nhiDrugCode: 'ZZ99999999', prescriptionDate: '2024-04-01' },
    { nhiDrugCode: 'not a code', prescriptionDate: '2024-04-01' },
  ]

  it('resolves as the full snapshot does when given every row of the codes asked for, in any order', () => {
    const rows = rowsOf(['AC49322100', 'BC24039100']).reverse()
    const lookup = createNhiDrugTerminologyLookup(NHI_DRUG_TERMINOLOGY_MANIFEST, rows)
    const full = DEFAULT_NHI_DRUG_TERMINOLOGY_RESOLVER.resolveMany(inputs)
    expect(lookup.resolveMany(inputs)).toEqual(full)
    expect(full.report.byStatus.resolved).toBeGreaterThan(0)
    expect(full.resolutions.find((resolution) => resolution.status === 'resolved')?.record?.recordId)
      .toMatch(/^nhi-drug-terminology-20260728:[A-Z0-9]{10}:\d+$/)
  })
})

describe('the snapshot manifest on its own', () => {
  it('is the manifest inside the snapshot data file', () => {
    expect(NHI_DRUG_TERMINOLOGY_MANIFEST).toEqual(
      JSON.parse(readFileSync(join(vendor, 'data/nhi-drug-terminology-20260728.data.json'), 'utf8')).manifest,
    )
    expect(NHI_DRUG_TERMINOLOGY_SNAPSHOT.manifest).toEqual(NHI_DRUG_TERMINOLOGY_MANIFEST)
  })
})

describe('modules that must not load the 12 MB snapshot data', () => {
  function graph(entry: string, seen = new Set<string>()): Set<string> {
    if (seen.has(entry)) return seen
    seen.add(entry)
    if (!entry.endsWith('.ts')) return seen
    for (const [, specifier] of readFileSync(entry, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const target = resolve(dirname(entry), specifier)
      graph(/\.json$/.test(target) ? target : `${target}.ts`, seen)
    }
    return seen
  }
  const snapshotData = (entry: string) => [...graph(join(vendor, entry))].filter((file) => /nhi-drug-terminology-\d+\.data\.json$/.test(file))

  it.each(['resolve.ts', 'fhir.ts', 'manifest.ts'])('%s', (entry) => {
    expect(snapshotData(entry)).toEqual([])
  })

  it('the same walk finds the data file from the default resolver', () => {
    expect(snapshotData('default-resolver.ts')).toHaveLength(1)
  })
})
