// @mediprisma/clinical-data/enrichment: what is added to a Bundle's medication records when it is
// imported (VGH index identity, NHI drug terminology). Kept off the main entry: it carries the
// VGH medication index and, from the NHI enrichment on, the 12 MB terminology snapshot, so a
// browser loads it only when a Bundle is imported.
export * from './medication/vghtpe-identity-marking'
export * from './medication/nhi-terminology-enrichment-snapshot'
