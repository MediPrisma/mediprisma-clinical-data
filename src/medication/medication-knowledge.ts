// A MedicationRequest's official NHI drug terminology, read from the MedicationKnowledge the
// enrichment linked to it (supportingInformation), with verified dictionary errata applied.
// Moved from mediprisma-app (src/infrastructure/fhir/services/local-bundle.service.ts:
// terminologyFromMedicationKnowledge, nhiDrugCodeOfKnowledge, and their use in parse()).
import { applyNhiDictionaryErrata } from './nhi-dictionary-errata'
import { isNhiDrugCodeSystem } from './source'
import type { MedicationDrugTerminology } from './terminology-types'

const NHI_DRUG_SNAPSHOT_TAG_SYSTEM =
  'https://nhi-fhir-bridge.github.io/CodeSystem/drug-terminology-snapshot'
const NHI_DRUG_OFFICIAL_URL_IDENTIFIER_SYSTEM =
  'https://nhi-fhir-bridge.github.io/IdentifierSystem/nhi-drug-official-url'

// As 醫析's referenceId (src/core/utils/observation-selectors.ts): the id a reference points to.
function referenceId(reference?: string): string | undefined {
  if (!reference) return undefined
  let ref = reference
  if (ref.startsWith('urn:uuid:')) ref = ref.slice('urn:uuid:'.length)
  else if (ref.startsWith('urn:oid:')) ref = ref.slice('urn:oid:'.length)
  // Drop a trailing version specifier, then take the last path segment.
  ref = ref.replace(/\/_history\/[^/]+$/, '')
  return ref.split('/').pop() || undefined
}

/** The NHI drug code of the first linked MedicationKnowledge that carries one. */
export function nhiDrugCodeOfKnowledge(request: any, knowledgeById: Map<string, any>): string | undefined {
  const references = Array.isArray(request.supportingInformation) ? request.supportingInformation : []
  for (const candidate of references) {
    const id = typeof candidate?.reference === 'string' ? referenceId(candidate.reference) : undefined
    const knowledge = id ? knowledgeById.get(id) : undefined
    const coding = Array.isArray(knowledge?.code?.coding)
      ? knowledge.code.coding.find((c: any) => isNhiDrugCodeSystem(c?.system) && typeof c?.code === 'string')
      : undefined
    if (coding) return coding.code
  }
  return undefined
}

export function terminologyFromMedicationKnowledge(
  request: any,
  knowledgeById: Map<string, any>,
): MedicationDrugTerminology | undefined {
  const references = Array.isArray(request.supportingInformation)
    ? request.supportingInformation
    : []
  for (const candidate of references) {
    const ref = typeof candidate?.reference === 'string'
      ? candidate.reference
      : ''
    if (!ref) continue
    const id = referenceId(ref)
    const knowledge = id ? knowledgeById.get(id) : undefined
    if (!knowledge) continue

    const snapshotTag = Array.isArray(knowledge.meta?.tag)
      ? knowledge.meta.tag.find(
        (tag: any) =>
          tag?.system === NHI_DRUG_SNAPSHOT_TAG_SYSTEM
          && typeof tag?.code === 'string',
      )
      : undefined
    const drugCoding = Array.isArray(knowledge.code?.coding)
      ? knowledge.code.coding.find(
        (coding: any) => isNhiDrugCodeSystem(coding?.system),
      )
      : undefined
    const snapshotId = snapshotTag?.code ?? drugCoding?.version
    if (typeof snapshotId !== 'string' || !snapshotId) continue

    const classifications = Array.isArray(
      knowledge.medicineClassification?.[0]?.classification,
    )
      ? knowledge.medicineClassification[0].classification
      : []
    const atcConcepts = classifications
      .map((classification: any) => {
        const coding = Array.isArray(classification?.coding)
          ? classification.coding.find(
            (candidate: any) =>
              candidate?.system === 'http://www.whocc.no/atc'
              && typeof candidate?.code === 'string',
          )
          : undefined
        return { classification, coding }
      })
      .filter(({ coding }: any) => coding)
    const fullAtc = atcConcepts.find(
      ({ coding }: any) => /^[A-Z]\d{2}[A-Z]{2}\d{2}$/.test(coding.code),
    )
    const level2Atc = atcConcepts.find(
      ({ coding }: any) => /^[A-Z]\d{2}$/.test(coding.code),
    )
    const level3Atc = atcConcepts.find(
      ({ coding }: any) => /^[A-Z]\d{2}[A-Z]$/.test(coding.code),
    )
    const level4Atc = atcConcepts.find(
      ({ coding }: any) => /^[A-Z]\d{2}[A-Z]{2}$/.test(coding.code),
    )
    const atcCoding = fullAtc?.coding
    const classification = fullAtc?.classification
    const level2Coding = level2Atc?.coding
    const level2Classification = level2Atc?.classification
    const level3Coding = level3Atc?.coding
    const level3Classification = level3Atc?.classification
    const level4Coding = level4Atc?.coding
    const level4Classification = level4Atc?.classification
    const officialProductIdentifier = Array.isArray(knowledge.identifier)
      ? knowledge.identifier.find(
        (identifier: any) =>
          identifier?.system === NHI_DRUG_OFFICIAL_URL_IDENTIFIER_SYSTEM,
      )
      : undefined

    const officialNameZh = typeof knowledge.code?.text === 'string'
      ? knowledge.code.text
      : undefined
    const officialNameEn = typeof drugCoding?.display === 'string'
      ? drugCoding.display
      : undefined
    const atcNameEn = typeof atcCoding?.display === 'string'
      ? atcCoding.display
      : undefined
    const classificationText = typeof classification?.text === 'string'
      ? classification.text
      : undefined
    const atcLevel2NameEn = typeof level2Coding?.display === 'string'
      ? level2Coding.display
      : undefined
    const atcLevel2NameZh =
      typeof level2Classification?.text === 'string'
      && level2Classification.text !== atcLevel2NameEn
        ? level2Classification.text
        : undefined
    const atcLevel3NameEn = typeof level3Coding?.display === 'string'
      ? level3Coding.display
      : undefined
    const atcLevel3NameZh =
      typeof level3Classification?.text === 'string'
      && level3Classification.text !== atcLevel3NameEn
        ? level3Classification.text
        : undefined
    const atcLevel4NameEn = typeof level4Coding?.display === 'string'
      ? level4Coding.display
      : undefined
    const atcLevel4NameZh =
      typeof level4Classification?.text === 'string'
      && level4Classification.text !== atcLevel4NameEn
        ? level4Classification.text
        : undefined

    return {
      source: 'nhi-official-drug-master',
      snapshotId,
      ...(officialNameZh ? { officialNameZh } : {}),
      ...(officialNameEn && officialNameEn !== officialNameZh
        ? { officialNameEn }
        : {}),
      ...(typeof knowledge.ingredient?.[0]?.itemCodeableConcept?.text === 'string'
        ? { ingredientText: knowledge.ingredient[0].itemCodeableConcept.text }
        : {}),
      ...(typeof knowledge.doseForm?.text === 'string'
        ? { doseForm: knowledge.doseForm.text }
        : {}),
      ...(typeof atcCoding?.code === 'string'
        ? { atcCode: atcCoding.code }
        : {}),
      ...(atcNameEn ? { atcNameEn } : {}),
      ...(classificationText && classificationText !== atcNameEn
        ? { atcNameZh: classificationText }
        : {}),
      ...(typeof level2Coding?.code === 'string'
        ? { atcLevel2Code: level2Coding.code }
        : {}),
      ...(atcLevel2NameEn ? { atcLevel2NameEn } : {}),
      ...(atcLevel2NameZh ? { atcLevel2NameZh } : {}),
      ...(typeof level3Coding?.code === 'string'
        ? { atcLevel3Code: level3Coding.code }
        : {}),
      ...(atcLevel3NameEn ? { atcLevel3NameEn } : {}),
      ...(atcLevel3NameZh ? { atcLevel3NameZh } : {}),
      ...(typeof level4Coding?.code === 'string'
        ? { atcLevel4Code: level4Coding.code }
        : {}),
      ...(atcLevel4NameEn ? { atcLevel4NameEn } : {}),
      ...(atcLevel4NameZh ? { atcLevel4NameZh } : {}),
      ...(typeof (level4Coding?.version ?? level3Coding?.version ?? level2Coding?.version) === 'string'
        ? { atcHierarchySnapshotId: level4Coding?.version ?? level3Coding?.version ?? level2Coding?.version }
        : {}),
      ...(typeof officialProductIdentifier?.value === 'string'
        ? { officialProductUrl: officialProductIdentifier.value }
        : {}),
    }
  }
  return undefined
}

/** The record's drug terminology as parse() sets it: the linked knowledge, with dictionary errata applied. */
export function medicationDrugTerminology(request: any, knowledgeById: Map<string, any>): MedicationDrugTerminology | undefined {
  const officialTerminology = terminologyFromMedicationKnowledge(request, knowledgeById)
  return officialTerminology
    && applyNhiDictionaryErrata(nhiDrugCodeOfKnowledge(request, knowledgeById), officialTerminology)
}
