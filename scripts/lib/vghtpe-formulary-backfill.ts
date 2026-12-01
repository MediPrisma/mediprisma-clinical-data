// Adds to the VGH hospital medication index the hospital product names the
// identity table never resolved, from the hospital's own drug file (#33).
//
// Each name is given the identity of the NHI code the hospital files for it,
// with only those of the product's own NHI codes whose drug-master row has the
// very same ingredient text, package and dose form: the codes the hospital's
// interaction service returns for the product, never another maker's (a cloud
// record of another maker is then simply not paired). A name whose code the drug master lacks, whose words its identity
// denies, or that another identity claims stays out: it is still reported as
// unchecked, never guessed. Names and identities already in the index are not
// touched. Output holds hospital names and NHI drug-master facts only.

import { createHash } from 'node:crypto'
import { hospitalMedicationNameKey } from '../../src/medication/hospital-medication-index'
import {
  hospitalNameContradictsIdentity,
  type VghtpeMedicationIdentity,
  type VghtpeMedicationIndex,
  type VghtpeMedicationIndexItem,
} from './vghtpe-medication-index'

/** One product of the hospital drug file (tvgh_ddi_ingredients_and_atc_summary.json `items`). */
export interface FormularyItem {
  englishName: string
  isActive: boolean
  route: string | null
  nhiCode: string | null
  allNhiCodes: readonly string[]
}

export interface FormularyBackfillReport {
  considered: number
  added: { names: number; items: number }
  alreadyIndexed: number
  excluded: { notProductName: number; splitPack: number; noCode: number; codeNotInMaster: number; ingredientsUnreadable: number; nameContradicted: number; nameCollision: number }
}

type MasterRow = readonly string[]
const ROW_INGREDIENT = 5, ROW_PACKAGE = 6, ROW_PACKAGE_UNIT = 7, ROW_DOSE_FORM = 8

const norm = (text: string | undefined) => (text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase()
// The package is part of the identity unless the product is a tablet or capsule (#398).
const SOLID = /錠|膠囊/
const packageOf = (row: MasterRow) => SOLID.test(row[ROW_DOSE_FORM] ?? '') ? ''
  : `${row[ROW_PACKAGE] ?? ''}${row[ROW_PACKAGE_UNIT] ?? ''}`.replace(/\s+/g, '').toUpperCase().replace(/GM$/, 'G')
const strictKey = (row: MasterRow) => [norm(row[ROW_INGREDIENT]), packageOf(row), norm(row[ROW_DOSE_FORM])].join('|')

// A split tablet the pharmacy packs ("Cardolol 0.2 * tab (2 mg/pk)") holds a
// fraction of the product the code names: another strength, so another drug
// (#398). A program code ("HCVDAA0012") is not a product name.
const SPLIT_PACK = /\/\s*pk\b|(?:^|\s)0\.\d+\s*[\^#*\s]*(?:tab|cap)/i
const PROGRAM_CODE = /^[A-Z]+\d+$/i

const RELEASE = [[/腸溶/, 'enteric'], [/持續|緩釋|長效|控釋|延長|徐放/, 'modified']] as const
const FAMILY: Array<[RegExp, string]> = [[/陰道/, 'VAGINAL'], [/栓/, 'SUPPOSITORY'], [/眼.*膏|點眼膏/, 'EYE_OINT'], [/眼/, 'EYE'],
  [/耳/, 'EAR'], [/鼻/, 'NASAL'], [/吸入/, 'INHALATION'], [/注射/, 'INJ'], [/膠囊/, 'CAPSULE'], [/錠/, 'TABLET'],
  [/顆粒/, 'GRANULE'], [/(?:內服|口服).*(?:乳|懸|液)/, 'ORAL_LIQUID'], [/乳膏|乳劑/, 'CREAM'], [/軟膏/, 'OINTMENT'], [/凝膠|膏/, 'GEL'], [/液|糖漿|粉劑|懸液/, 'ORAL_LIQUID']]

// An amount ends each ingredient: "103 MG/ML", "100000 U/ML", "66400 USP-U".
const AMOUNT = /(\d[\d.,]*|\.\d+)\s*(USP-U|MCG|MG|UG|GM|G|ML|L|IU|UL|U|UNITS?|MEQ|MMOL|%)(?:\s*\/\s*(?:[\d.]+\s*)?(ML|GM|G|L))?$/
// Asides are dropped, a cut-off one too ("NYSTATIN 100000 U/ML (UNIT").
const bare = (text: string) => text.replace(/\([^)]*(?:\)|$)/g, ' ').replace(/[\s=]+$/, '').replace(/\s+/g, ' ').trim()

/** The ingredients and amounts of a drug-master ingredient text, or undefined
 *  when it cannot be read reliably. A "+" separates ingredients only after an
 *  amount: SENNOSIDE A+B 12 MG is one ingredient, and a "+" inside an aside
 *  ("VITAMIN A (VITAMIN A + VITAMIN D) 8 UL/ML") is part of it. */
export function ingredientsOf(text: string): VghtpeMedicationIdentity['ingredients'] | undefined {
  const parts: string[] = []
  let current = ''
  for (const piece of norm(text).split('+')) {
    current = current ? `${current}+${piece}` : piece
    if (AMOUNT.test(bare(current))) { parts.push(current); current = '' }
  }
  if (current || !parts.length) return undefined
  const ingredients = parts.map((part) => {
    const plain = bare(part)
    const amount = plain.match(AMOUNT)!
    return { name: plain.slice(0, amount.index).replace(/[\s=]+$/, '').trim(), amount: amount[0].replace(/\s+/g, '') }
  })
  // An ingredient listed twice ("…+VITAMIN A 8 UL/ML+VITAMIN A (VITAMIN A + VITAMIN D) 8 UL/ML", where
  // the hospital files vitamin D3) is a text the master itself garbled: not read.
  const names = ingredients.map(part => part.name)
  return names.every(Boolean) && new Set(names).size === names.length ? ingredients : undefined
}

function identityOf(row: MasterRow, ingredients: VghtpeMedicationIdentity['ingredients']): VghtpeMedicationIdentity {
  const form = row[ROW_DOSE_FORM] ?? ''
  const pkg = packageOf(row)
  return {
    ingredients,
    ...(pkg ? { packageQuantity: pkg } : {}),
    doseFormFamily: FAMILY.find(([pattern]) => pattern.test(form))?.[1] ?? 'OTHER',
    releaseType: RELEASE.find(([pattern]) => pattern.test(form))?.[1] ?? 'immediate',
  }
}

export function backfillFromFormulary(input: {
  index: VghtpeMedicationIndex; formulary: readonly FormularyItem[]; formularyBytes: Buffer | string
  masterRows: readonly MasterRow[]; routes: readonly string[]; exportedOn: string
}): { index: VghtpeMedicationIndex & { formularyBackfill: Record<string, unknown> }; report: FormularyBackfillReport } {
  const rows = new Map<string, MasterRow>(input.masterRows.map(row => [String(row[0]), row]))
  const taken = new Set(input.index.items.flatMap(item => item.names.map(hospitalMedicationNameKey)))
  const report: FormularyBackfillReport = { considered: 0, added: { names: 0, items: 0 }, alreadyIndexed: 0,
    excluded: { notProductName: 0, splitPack: 0, noCode: 0, codeNotInMaster: 0, ingredientsUnreadable: 0, nameContradicted: 0, nameCollision: 0 } }

  const candidates = new Map<string, { name: string; codes: string[]; row: MasterRow; identity: VghtpeMedicationIdentity }[]>()
  for (const item of input.formulary) {
    const name = item.englishName?.trim()
    if (!item.isActive || !name || !input.routes.includes(item.route ?? '')) continue
    report.considered++
    if (taken.has(hospitalMedicationNameKey(name))) { report.alreadyIndexed++; continue }
    if (PROGRAM_CODE.test(name)) { report.excluded.notProductName++; continue }
    if (SPLIT_PACK.test(name)) { report.excluded.splitPack++; continue }
    const code = item.nhiCode?.trim().toUpperCase()
    if (!code) { report.excluded.noCode++; continue }
    const row = rows.get(code)
    if (!row) { report.excluded.codeNotInMaster++; continue }
    const ingredients = ingredientsOf(row[ROW_INGREDIENT] ?? '')
    if (!ingredients) { report.excluded.ingredientsUnreadable++; continue }
    const own = new Set([code, ...item.allNhiCodes.map(c => c.trim().toUpperCase())])
    const codes = [...own].filter(c => rows.has(c) && strictKey(rows.get(c)!) === strictKey(row)).sort()
    const identity = identityOf(row, ingredients)
    if (hospitalNameContradictsIdentity(name, identity, codes.map(c => rows.get(c)!))) { report.excluded.nameContradicted++; continue }
    const key = hospitalMedicationNameKey(name)
    candidates.set(key, [...(candidates.get(key) ?? []), { name, codes, row, identity }])
  }

  const added = new Map<string, VghtpeMedicationIndexItem>()
  for (const claims of candidates.values()) {
    // Two hospital products filed under one name with different identities: neither is evidence.
    if (new Set(claims.map(claim => claim.codes.join(','))).size > 1) { report.excluded.nameCollision++; continue }
    const { name, codes, row, identity } = claims[0]!
    const existing = added.get(codes.join(','))
    if (existing) existing.names.push(name)
    else added.set(codes.join(','), { names: [name], basis: 'dictionary-identity', ingredientText: norm(row[ROW_INGREDIENT]), nhiCodes: codes, identity })
    report.added.names++
  }
  const items = [...added.values()].map(item => ({ ...item, names: item.names.sort() }))
  report.added.items = items.length
  const formularySha256 = createHash('sha256').update(input.formularyBytes).digest('hex')
  return {
    index: {
      ...input.index,
      // Marks and hospital-name versions carry sourceSha256: an index built from
      // both sources, or read from them differently, must not read as another.
      sourceSha256: createHash('sha256').update(`${input.index.sourceSha256}+${formularySha256}+${JSON.stringify(items)}`).digest('hex'),
      items: [...input.index.items, ...items].sort((a, b) => a.names[0]!.localeCompare(b.names[0]!)),
      formularyBackfill: {
        identityTableSha256: input.index.sourceSha256,
        source: 'VGH hospital drug file (tvgh_ddi_ingredients_and_atc_summary.json)',
        sourceSha256: formularySha256,
        exportedOn: input.exportedOn, routes: [...input.routes], addedNames: report.added.names, addedItems: report.added.items,
      },
    },
    report,
  }
}
