// @mediprisma/clinical-data/enrichment-rows: the NHI drug terminology enrichment of
// '/enrichment' without the 12 MB snapshot. The caller supplies the snapshot rows of the codes a
// Bundle uses (from '/nhi-drug-terminology', stored wherever it reads them cheaply).
export * from './medication/nhi-terminology-enrichment-rows'
