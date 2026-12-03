#!/usr/bin/env tsx
// Adds the hospital drug file's unresolved product names to
// src/medication/data/vghtpe-medication-index.generated.json (#33). The drug
// file itself (hospital item codes and all) never enters this repository.
//
//   npx tsx scripts/backfill-vghtpe-medication-index.ts path/to/tvgh_ddi_ingredients_and_atc_summary.json YYYY-MM-DD
//
// Run it after build-vghtpe-medication-index.ts, which rewrites the index from
// the identity table alone. See scripts/lib/vghtpe-formulary-backfill.ts.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { backfillFromFormulary } from './lib/vghtpe-formulary-backfill'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const INDEX = path.join(ROOT, 'src/medication/data/vghtpe-medication-index.generated.json')
const MASTER = path.join(ROOT, 'src/vendor/nhi-drug-terminology/data/nhi-drug-terminology-20260728.data.json')
/** Oral products first (#33); other systemic routes are a later decision. */
const ROUTES = ['PO']

const [input, exportedOn] = process.argv.slice(2)
if (!input || !/^\d{4}-\d{2}-\d{2}$/.test(exportedOn ?? '')) {
  console.error('usage: npx tsx scripts/backfill-vghtpe-medication-index.ts <tvgh_ddi_ingredients_and_atc_summary.json> <exported YYYY-MM-DD>')
  process.exit(1)
}
const formularyBytes = fs.readFileSync(input)
const index = JSON.parse(fs.readFileSync(INDEX, 'utf8'))
if (index.formularyBackfill) {
  console.error('the index already holds a backfill: rebuild it from the identity table first')
  process.exit(1)
}
const master = JSON.parse(fs.readFileSync(MASTER, 'utf8'))
const { index: next, report } = backfillFromFormulary({
  index, formulary: JSON.parse(formularyBytes.toString('utf8')).items, formularyBytes,
  masterRows: master.rows, routes: ROUTES, exportedOn: exportedOn!,
})
fs.writeFileSync(INDEX, `${JSON.stringify(next)}\n`)
console.log(JSON.stringify({ output: path.relative(ROOT, INDEX), bytes: fs.statSync(INDEX).size, ...report }, null, 2))
