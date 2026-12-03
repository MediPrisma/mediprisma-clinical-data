// NHI drug terminology enrichment for a caller that looks the snapshot rows up itself (醫析 keeps
// them in IndexedDB), so the 12 MB snapshot module is not loaded for every Bundle. Same enrichment
// as './nhi-terminology-enrichment'; only where the rows come from differs.
import { createNhiDrugTerminologyLookup } from '../vendor/nhi-drug-terminology/resolve'
import { NHI_DRUG_TERMINOLOGY_MANIFEST } from '../vendor/nhi-drug-terminology/manifest'
import type { NhiDrugSnapshotIndexedRow } from '../vendor/nhi-drug-terminology/types'
import {
  enrichBundleWithNhiDrugTerminologySource,
  type NhiDrugTerminologyEnrichmentResult,
} from './nhi-terminology-enrichment'

export type { NhiDrugSnapshotIndexedRow, NhiDrugSnapshotManifest, NhiDrugSnapshotRow } from '../vendor/nhi-drug-terminology/types'
export type {
  NhiDrugTerminologyEnrichmentReport,
  NhiDrugTerminologyEnrichmentResult,
} from './nhi-terminology-enrichment'
export { NHI_DRUG_TERMINOLOGY_MANIFEST }

/**
 * `loadRows` receives the NHI drug codes this Bundle needs (upper case, never an empty list) and must
 * return every row of the snapshot named by NHI_DRUG_TERMINOLOGY_MANIFEST.snapshotId for those
 * codes, each with its index in that snapshot. Rows from another snapshot, or a partial answer,
 * give a different enrichment. When `loadRows` throws, the report is 'unavailable' and the Bundle
 * is returned as it came (VGH identity marks aside), as for any other terminology failure.
 */
export function enrichBundleWithNhiDrugTerminologyFromRows(
  bundle: Record<string, unknown>,
  loadRows: (nhiDrugCodes: readonly string[]) => Promise<readonly NhiDrugSnapshotIndexedRow[]> | readonly NhiDrugSnapshotIndexedRow[],
  options: { recordedAt?: string } = {},
): Promise<NhiDrugTerminologyEnrichmentResult> {
  return enrichBundleWithNhiDrugTerminologySource(
    {
      resolverFor: async (nhiDrugCodes) =>
        // A chart with a source WHO ATC code only needs no row: the caller's store is not read.
        createNhiDrugTerminologyLookup(NHI_DRUG_TERMINOLOGY_MANIFEST, nhiDrugCodes.length > 0 ? await loadRows(nhiDrugCodes) : []),
    },
    bundle,
    options,
  )
}
