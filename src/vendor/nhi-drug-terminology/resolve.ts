import { createNhiDrugTerminologyResolver } from "./resolver";
import { NHI_DRUG_TERMINOLOGY_SNAPSHOT } from "./snapshot";
import type {
	NhiDrugTerminologyResolution,
	NhiDrugTerminologyResolver,
} from "./types";

export * from "./resolver";

export const DEFAULT_NHI_DRUG_TERMINOLOGY_RESOLVER =
	createNhiDrugTerminologyResolver(NHI_DRUG_TERMINOLOGY_SNAPSHOT);

export function resolveNhiDrugTerminology(
	nhiDrugCode: string,
	prescriptionDate: string,
): NhiDrugTerminologyResolution {
	return DEFAULT_NHI_DRUG_TERMINOLOGY_RESOLVER.resolve(
		nhiDrugCode,
		prescriptionDate,
	);
}

export function resolveManyNhiDrugTerminologies(
	inputs: readonly {
		nhiDrugCode: string;
		prescriptionDate: string;
	}[],
): ReturnType<NhiDrugTerminologyResolver["resolveMany"]> {
	return DEFAULT_NHI_DRUG_TERMINOLOGY_RESOLVER.resolveMany(inputs);
}
