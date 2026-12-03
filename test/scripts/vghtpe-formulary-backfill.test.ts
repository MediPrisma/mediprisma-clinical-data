import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import index from '../../src/medication/data/vghtpe-medication-index.generated.json'
import { backfillFromFormulary, ingredientsOf, type FormularyItem } from '../../scripts/lib/vghtpe-formulary-backfill'
import { INDEX_SCHEMA_VERSION } from '../../scripts/lib/vghtpe-medication-index'
import { markVghtpeMedicationIdentities } from '../../src/medication/vghtpe-identity-marking'
import { hospitalMedicationNameKey, vghtpeMedicationIdentityCodes, vghtpeMedicationIdentityIngredient } from '../../src/medication/hospital-medication-index'

const MASTER_PATH = path.join(process.cwd(), 'src/vendor/nhi-drug-terminology/data/nhi-drug-terminology-20260728.data.json')
const master = JSON.parse(fs.readFileSync(MASTER_PATH, 'utf8'))
const SODIUM_BICARBONATE_TAB = 'Sod bicarbonate tab 300mg "Astar'

const product = (englishName: string, nhiCode: string | null, allNhiCodes: string[] = nhiCode ? [nhiCode] : [], patch: Partial<FormularyItem> = {}): FormularyItem =>
  ({ englishName, isActive: true, route: 'PO', nhiCode, allNhiCodes, ...patch })
const existing = { names: ['Lipitor FC * tab 20 mg'], basis: 'dictionary-identity' as const, ingredientText: 'ATORVASTATIN (CALCIUM) 20 MG',
  nhiCodes: ['BC22890100'], identity: { ingredients: [{ name: 'ATORVASTATIN', amount: '20MG' }], doseFormFamily: 'TABLET', releaseType: 'immediate' } }
const base = { schemaVersion: INDEX_SCHEMA_VERSION, sourceSchemaVersion: 'hospital-identity-v2-local', terminologySnapshotId: master.manifest.snapshotId,
  sourceSha256: 'identity-table', items: [existing] } as any
const backfill = (formulary: FormularyItem[]) =>
  backfillFromFormulary({ index: base, formulary, formularyBytes: '{}', masterRows: master.rows, routes: ['PO'], exportedOn: '2026-11-28' })

describe('backfillFromFormulary', () => {
  it('gives a hospital name its own codes of the one identity, and leaves indexed names alone', () => {
    // The tablet's file also lists the Rolikan injection's code: another drug, left out.
    const { index: built, report } = backfill([
      product(SODIUM_BICARBONATE_TAB, 'AC21923100', ['AC21923100', 'A021923100', 'AC27456238']),
      product('Lipitor FC * tab 20 mg', 'BC22890100', ['BC22890100', 'BC24392100']),
    ])
    expect(built.items[0]).toEqual(existing)
    const added = built.items.find(item => item.names.includes(SODIUM_BICARBONATE_TAB))
    expect(added).toEqual({ names: [SODIUM_BICARBONATE_TAB], basis: 'dictionary-identity', ingredientText: 'SODIUM BICARBONATE 300 MG',
      nhiCodes: ['A021923100', 'AC21923100'], identity: { ingredients: [{ name: 'SODIUM BICARBONATE', amount: '300MG' }], doseFormFamily: 'TABLET', releaseType: 'immediate' } })
    expect(report).toMatchObject({ considered: 2, alreadyIndexed: 1, added: { names: 1, items: 1 } })
    expect(built.formularyBackfill).toMatchObject({ identityTableSha256: 'identity-table', exportedOn: '2026-11-28', routes: ['PO'], addedNames: 1, addedItems: 1 })
    // Marks carry sourceSha256: the backfilled index is another version than the identity table's.
    expect(built.sourceSha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('reads ingredients and amounts at the drug master boundaries, or not at all', () => {
    expect(ingredientsOf('SENNOSIDE A+B(CALCIUM) 12 MG')).toEqual([{ name: 'SENNOSIDE A+B', amount: '12MG' }])
    expect(ingredientsOf('NYSTATIN 100000 U/ML (UNIT')).toEqual([{ name: 'NYSTATIN', amount: '100000U/ML' }])
    expect(ingredientsOf('AMYLASE 66400 USP-U (USP+PROTASE (=PROTEOLYTIC ENZYME) 75000 USP-U (USP UNIT)+LIPASE 20000 USP-U (USP UNIT)'))
      .toEqual([{ name: 'AMYLASE', amount: '66400USP-U' }, { name: 'PROTASE', amount: '75000USP-U' }, { name: 'LIPASE', amount: '20000USP-U' }])
    // The master lists vitamin A twice where the hospital files vitamin D3 (AC40096162): not read.
    expect(ingredientsOf('CALCIUM PHOSPHATE TRIBASIC =(CALCIUM PHOSPHATE) 103 MG/ML+VITAMIN A 8 UL/ML+VITAMIN A (VITAMIN A + VITAMIN D) 8 UL/ML'))
      .toBeUndefined()
    expect(ingredientsOf('CARBIDOPA ANHYDROUS 25 MG+LEVODOPA 100 MG')).toHaveLength(2)
    // No amount to end on: not guessed.
    expect(ingredientsOf('HERBAL EXTRACT')).toBeUndefined()
    expect(ingredientsOf('LEVODOPA 100 MG+BENSERAZIDE')).toBeUndefined()
  })

  it('does not guess: no code, a code the drug master lacks, a split pack, a program code or a name two identities claim stay out', () => {
    const { index: built, report } = backfill([
      product('VIAGRA FC * TAB 100 MG', null),
      product('Herbal extract E.G. 1g', 'A032903XXX'),
      product('Cardolol 0.2 * tab (2 mg/pk)', 'AC373441G0'),
      product('Bao-gan 0.33 * cap (50 mg/pk)', 'AC419521G0'),
      product('HCVDAA0012', 'BC27283100'),
      product('Same name tab', 'AC21923100'),
      product('Same  name tab', 'BC22890100'),
      product('Injection only', 'AC27456238', undefined, { route: 'IVA' }),
      product('Retired tab', 'AC21923100', undefined, { isActive: false }),
    ])
    expect(built.items).toEqual([existing])
    expect(report.excluded).toEqual({ notProductName: 1, splitPack: 2, noCode: 1, codeNotInMaster: 1, ingredientsUnreadable: 0, nameContradicted: 0, nameCollision: 1 })
    expect(JSON.stringify(built)).not.toMatch(/udCode|billingCode|stockBarcode/)
  })
})

describe('the committed index after the backfill', () => {
  it('records where the added names came from', () => {
    const added = (index as any).formularyBackfill
    expect(added).toMatchObject({ exportedOn: '2026-11-28', routes: ['PO'] })
    expect(added.sourceSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(added.addedNames).toBeGreaterThan(0)
    expect(index.sourceSha256).not.toBe(added.identityTableSha256)
  })

  it('leaves out a product whose drug-master ingredients are garbled', () => {
    expect((index.items as any[]).some(item => item.names.some((n: string) => n.startsWith('All-right calcium')))).toBe(false)
  })

  it('gives every ingredient a name and an amount', () => {
    for (const item of index.items as any[]) {
      if (!item.ingredientText || item.ingredientText.includes('|')) continue
      for (const part of item.identity.ingredients) expect([item.names[0], !!part.name && !!part.amount]).toEqual([item.names[0], true])
    }
  })

  it('marks the sodium bicarbonate tablet, so its order is sent to the interaction check', async () => {
    const order = { resourceType: 'MedicationRequest', meta: { source: 'ehr-fhir-bridge/scraper' }, status: 'active', intent: 'order',
      medicationCodeableConcept: { text: SODIUM_BICARBONATE_TAB, coding: [{ system: 'urn:oid:vgh.medication.product', code: SODIUM_BICARBONATE_TAB, display: SODIUM_BICARBONATE_TAB }] } }
    const bundle = await markVghtpeMedicationIdentities({ resourceType: 'Bundle', entry: [{ resource: order }] })
    const marked = (bundle.entry as any[])[0].resource
    expect(vghtpeMedicationIdentityCodes(marked)?.has('AC21923100')).toBe(true)
    expect(vghtpeMedicationIdentityIngredient(marked)?.ingredientText).toBe('SODIUM BICARBONATE 300 MG')
    expect((index.items as any[]).filter(item => item.names.some((n: string) => hospitalMedicationNameKey(n) === hospitalMedicationNameKey(SODIUM_BICARBONATE_TAB)))).toHaveLength(1)
  })
})
