import manifest from "./data/nhi-drug-terminology-20260728.manifest.json";
import type { NhiDrugSnapshotManifest } from "./types";

/**
 * The bundled snapshot's manifest on its own, so a caller that supplies its
 * own rows does not load the 12 MB data file. A test keeps it identical to the
 * manifest inside the data file.
 */
export const NHI_DRUG_TERMINOLOGY_MANIFEST =
	manifest as unknown as NhiDrugSnapshotManifest;
