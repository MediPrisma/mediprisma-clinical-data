// How 醫析's import matched a hospital record with its MediCloud copy. Moved
// from 醫析 (src/shared/utils/source-record-comparison.ts); the matching itself
// runs at import in 醫析.

export interface SourceRecordComparison {
  status: 'candidate' | 'ambiguous' | 'confirmed'
  references: string[]
  warnings?: string[]
  sourceStatuses?: Array<{ reference: string; origin: 'hospital' | 'medcloud'; status: string; basis: 'source-status' | 'coverage-estimate' }>
}
