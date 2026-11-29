// NHI drug terminology enrichment over the bundled snapshot. The terminology is imported
// statically, not with import(): load '@mediprisma/clinical-data/enrichment' lazily in a browser
// instead (醫析 runs it in a worker). A caller that keeps the snapshot rows somewhere cheaper to
// read than this 12 MB module uses '@mediprisma/clinical-data/enrichment-rows'.
import { DEFAULT_NHI_DRUG_TERMINOLOGY_RESOLVER } from '../vendor/nhi-drug-terminology/resolve'
import {
  enrichBundleWithNhiDrugTerminologySource,
  type NhiDrugTerminologyEnrichmentResult,
} from './nhi-terminology-enrichment-core'

export type {
  NhiDrugTerminologyEnrichmentReport,
  NhiDrugTerminologyEnrichmentResult,
} from './nhi-terminology-enrichment-core'
export {
  isNhiDrugCodeSystem,
  NHI_DRUG_CODE_SYSTEMS,
  NHI_DRUG_ENRICHMENT_POLICY_TAG_SYSTEM,
  NHI_DRUG_ENRICHMENT_POLICY_VERSION,
} from './nhi-terminology-enrichment-core'

export function enrichBundleWithNhiDrugTerminology(
  bundle: Record<string, unknown>,
  options: { recordedAt?: string } = {},
): Promise<NhiDrugTerminologyEnrichmentResult> {
  return enrichBundleWithNhiDrugTerminologySource(
    { resolverFor: () => DEFAULT_NHI_DRUG_TERMINOLOGY_RESOLVER },
    bundle,
    options,
  )
}
