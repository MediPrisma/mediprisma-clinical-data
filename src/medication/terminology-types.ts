// What the import adds to a medication record: its official NHI drug terminology, or failing that a
// source WHO ATC classification, and a VGH hospital order's shared identity ATC. Moved from
// mediprisma-app (src/core/entities/clinical-data.entity.ts, MedicationEntity and the two interfaces).

/**
 * Governed ATC hierarchy derived from an exact WHO ATC code carried by the
 * source medication. This is deliberately separate from `drugTerminology`:
 * the latter means the App matched an official, date-effective NHI drug-master
 * record, while this fallback only supports pharmacologic grouping.
 */
export interface MedicationAtcClassification {
  source: 'source-who-atc'
  atcCode: string
  atcNameEn?: string
  atcLevel2Code: string
  atcLevel2NameZh?: string
  atcLevel2NameEn: string
  atcLevel3Code?: string
  atcLevel3NameZh?: string
  atcLevel3NameEn?: string
  atcLevel4Code: string
  atcLevel4NameZh?: string
  atcLevel4NameEn: string
  atcHierarchySnapshotId: string
}

export interface HospitalMedicationAtcClassification {
  source: 'vghtpe-identity-nhi-atc'
  atcCode: string
  atcNameEn?: string
  atcNameZh?: string
  atcLevel2Code?: string
  atcLevel2NameEn?: string
  atcLevel2NameZh?: string
  atcLevel4Code?: string
  atcLevel4NameEn?: string
  atcLevel4NameZh?: string
  snapshotId: string
}

/**
 * MedicationEntity['drugTerminology'] in 醫析: app-side terminology resolved from an exact NHI drug code
 * plus authoredOn date. These fields are derived from the pinned official drug-master snapshot, never
 * copied from or written over the source MedicationRequest.
 */
export interface MedicationDrugTerminology {
  source: 'nhi-official-drug-master'
  snapshotId: string
  officialNameZh?: string
  officialNameEn?: string
  ingredientText?: string
  /** The dictionary's own ingredient text, present only when a verified
   *  erratum replaced it in `ingredientText` (nhi-dictionary-errata). Kept
   *  for tracing; not shown — the correction is silent by owner decision. */
  officialIngredientText?: string
  doseForm?: string
  atcCode?: string
  atcNameZh?: string
  atcNameEn?: string
  /** Governed three-character ATC therapeutic subgroup. Unlike atcCode,
   *  this is resolved from the versioned hierarchy rather than sliced and
   *  labelled inside the App. */
  atcLevel2Code?: string
  atcLevel2NameZh?: string
  atcLevel2NameEn?: string
  /** Governed four-character ATC pharmacological/therapeutic subgroup. */
  atcLevel3Code?: string
  atcLevel3NameZh?: string
  atcLevel3NameEn?: string
  /** Governed five-character ATC chemical/pharmacological subgroup. */
  atcLevel4Code?: string
  atcLevel4NameZh?: string
  atcLevel4NameEn?: string
  atcHierarchySnapshotId?: string
  officialProductUrl?: string
}
