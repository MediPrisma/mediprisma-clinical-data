// What drug a medication record is: the clinical identity key that groups one
// product's records, its source code, and whether it is a chronic prescription.
// Moved from 醫析 (src/shared/utils/fhir-display-helpers.ts).

/**
 * Returns true when the MedicationRequest's FHIR `courseOfTherapyType` marks
 * this order as a continuous / long-term therapy — i.e. the bridge classified
 * it as a NHI 慢性處方箋 (refillable chronic prescription).
 *
 * Bridge contract: NHI-FHIR-Bridge v0.6.10+ sets
 *   courseOfTherapyType.coding[].code === "continuous"
 *   (system http://terminology.hl7.org/CodeSystem/medicationrequest-course-of-therapy)
 * Acute orders simply omit the field — treat that as non-chronic.
 *
 * We also accept the `text` field "Continuous long term therapy" as a fallback
 * since the bridge populates both. Loose code match (no system check) is
 * intentional — matches the bridge's own recommended detection snippet.
 */
export function isChronicPrescription(med: any): boolean {
  const cot = med?.courseOfTherapyType
  if (!cot) return false
  if (Array.isArray(cot.coding) && cot.coding.some((c: any) => c?.code === 'continuous')) {
    return true
  }
  if (typeof cot.text === 'string' && /continuous/i.test(cot.text)) return true
  return false
}

function normalizedMedicationIdentityPart(value: unknown): string {
  return typeof value === 'string'
    ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase()
    : ''
}

/** Original medication code carried by the source resource.
 *
 * This remains the per-prescription audit identifier. It is intentionally
 * separate from `medicationClinicalIdentityKey`, because NHI can issue more
 * than one reimbursement/package code for the same licensed clinical product.
 */
export function medicationSourceCode(medication: any): string {
  const concept =
    medication?.medicationCodeableConcept
    || medication?.code
    || medication?.resource?.code
  const coding = Array.isArray(concept?.coding)
    ? concept.coding.find(
      (candidate: any) =>
        typeof candidate?.code === 'string'
        && candidate.code.trim().length > 0,
    )
    : undefined
  return typeof coding?.code === 'string' ? coding.code.trim() : ''
}

/** Stable clinical product identity for display grouping.
 *
 * Exact source codes remain untouched on every MedicationRequest. For grouping
 * only, package/reimbursement variants such as NHI `...00` and `...G0` may
 * collapse when the governed terminology proves they share the same official
 * product licence, ingredient/strength, and dose form. Missing terminology
 * fails closed to the complete source code so unrelated products are never
 * merged merely because their ingredient labels look alike.
 */
export function medicationClinicalIdentityKey(medication: any): string {
  const terminology = medication?.drugTerminology
  const officialProductUrl = normalizedMedicationIdentityPart(
    terminology?.officialProductUrl,
  )
  const ingredient = normalizedMedicationIdentityPart(
    terminology?.ingredientText,
  )
  const doseForm = normalizedMedicationIdentityPart(
    terminology?.doseForm,
  )

  if (officialProductUrl && ingredient && doseForm) {
    return [
      'official-product',
      officialProductUrl,
      ingredient,
      doseForm,
    ].join('|')
  }

  const concept =
    medication?.medicationCodeableConcept
    || medication?.code
    || medication?.resource?.code
  const coding = Array.isArray(concept?.coding)
    ? concept.coding.find(
      (candidate: any) =>
        typeof candidate?.code === 'string'
        && candidate.code.trim().length > 0,
    )
    : undefined
  const sourceCode = normalizedMedicationIdentityPart(coding?.code)
  const sourceSystem = normalizedMedicationIdentityPart(coding?.system)
  if (sourceCode) {
    return `source-code|${sourceSystem}|${sourceCode}`
  }

  const fallbackDisplay = normalizedMedicationIdentityPart(
    concept?.text
    || medication?.medicationReference?.display
    || medication?.medication?.text,
  )
  return fallbackDisplay ? `source-display|${fallbackDisplay}` : ''
}
