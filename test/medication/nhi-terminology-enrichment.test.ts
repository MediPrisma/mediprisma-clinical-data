// Moved from 醫析 __tests__/infrastructure/fhir/nhi-drug-terminology-enrichment.test.ts: the tests that
// read the enrichment alone. Those that parse or store the Bundle stay there until parse moves.
import { describe, expect, it } from 'vitest'
import {
  enrichBundleWithNhiDrugTerminology,
  NHI_DRUG_ENRICHMENT_POLICY_TAG_SYSTEM,
  NHI_DRUG_ENRICHMENT_POLICY_VERSION,
} from '../../src/medication/nhi-terminology-enrichment-snapshot'

const NHI_DRUG_CODE_SYSTEM =
  'https://twcore.mohw.gov.tw/CodeSystem/nhi-drug-code'
const TW_CORE_MEDICATION_NHI_CODE_SYSTEM =
  'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw'

function resources(bundle: Record<string, any>, resourceType: string) {
  return (bundle.entry ?? [])
    .map((entry: any) => entry?.resource)
    .filter((resource: any) => resource?.resourceType === resourceType)
}

function medicationRequest(overrides: Record<string, unknown> = {}) {
  return {
    resourceType: 'MedicationRequest',
    id: 'mr-1',
    status: 'active',
    intent: 'order',
    authoredOn: '2024-04-01T09:00:00+08:00',
    medicationCodeableConcept: {
      coding: [{
        system: NHI_DRUG_CODE_SYSTEM,
        code: 'AC49322100',
        display: 'SOURCE DISPLAY MUST REMAIN',
      }],
      text: '來源藥名不可被覆寫',
    },
    ...overrides,
  }
}

function bundleWith(...inputResources: Record<string, unknown>[]) {
  return {
    resourceType: 'Bundle',
    type: 'collection',
    timestamp: '2026-07-29T12:00:00Z',
    entry: inputResources.map((resource) => ({ resource })),
  }
}

describe('App-side NHI drug terminology enrichment', () => {
  it('does not load or alter anything when no exact NHI medication is eligible', async () => {
    const source = bundleWith(
      { resourceType: 'Patient', id: 'p1' },
      medicationRequest({
        medicationCodeableConcept: {
          coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '42347' }],
          text: 'Bupropion',
        },
      }),
    )

    const result = await enrichBundleWithNhiDrugTerminology(source)

    expect(result.bundle).toBe(source)
    expect(result.report).toMatchObject({
      status: 'not-applicable',
      medicationRequestCount: 1,
      eligibleRequestCount: 0,
      linkedRequestCount: 0,
      skipped: { missingNhiDrugCode: 1 },
    })
  })

  it('adds date-effective MedicationKnowledge and Provenance without rewriting source fields', async () => {
    const sourceRequest = medicationRequest()
    const source = bundleWith(
      { resourceType: 'Patient', id: 'p1' },
      sourceRequest,
    )

    const result = await enrichBundleWithNhiDrugTerminology(source)
    const request = resources(result.bundle, 'MedicationRequest')[0]
    const knowledge = resources(result.bundle, 'MedicationKnowledge')[0]
    const provenance = resources(result.bundle, 'Provenance')[0]

    expect(result.report).toMatchObject({
      status: 'enriched',
      snapshotId: 'nhi-drug-terminology-20260728',
      medicationRequestCount: 1,
      eligibleRequestCount: 1,
      linkedRequestCount: 1,
      knowledgeResourceCount: 1,
      atcResolvedCount: 1,
      byResolutionStatus: { resolved: 1 },
    })
    expect(sourceRequest).not.toHaveProperty('supportingInformation')
    expect(request.medicationCodeableConcept).toEqual(
      sourceRequest.medicationCodeableConcept,
    )
    expect(request.supportingInformation).toEqual([
      { reference: `MedicationKnowledge/${knowledge.id}` },
    ])
    expect(knowledge).toMatchObject({
      resourceType: 'MedicationKnowledge',
      meta: {
        tag: expect.arrayContaining([{
          system: NHI_DRUG_ENRICHMENT_POLICY_TAG_SYSTEM,
          code: NHI_DRUG_ENRICHMENT_POLICY_VERSION,
          display: 'Use the latest covered drug record for newer prescriptions',
        }]),
      },
      code: {
        coding: [{
          system: NHI_DRUG_CODE_SYSTEM,
          version: 'nhi-drug-terminology-20260728',
          code: 'AC49322100',
          display: 'Buprotrin sustained release F.C. Tablets 150mg 〝Royal〞',
        }],
      },
      doseForm: { text: '持續性藥效膜衣錠' },
      ingredient: [{
        itemCodeableConcept: { text: 'BUPROPION HYDROCHLORIDE 150 MG' },
      }],
      medicineClassification: expect.any(Array),
    })
    expect(knowledge.medicineClassification[0].classification).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          coding: [expect.objectContaining({ code: 'N06AX12', display: 'bupropion' })],
        }),
        expect.objectContaining({
          coding: [expect.objectContaining({
            version: 'atc-level2-2026',
            code: 'N06',
            display: 'PSYCHOANALEPTICS',
          })],
          text: '精神興奮／抗憂鬱與失智相關用藥',
        }),
        expect.objectContaining({
          coding: [expect.objectContaining({
            version: 'atc-hierarchy-2026',
            code: 'N06A',
            display: 'ANTIDEPRESSANTS',
          })],
          text: '抗憂鬱藥',
        }),
        expect.objectContaining({
          coding: [expect.objectContaining({
            version: 'atc-hierarchy-2026',
            code: 'N06AX',
            display: 'Other antidepressants',
          })],
          text: '其他抗憂鬱藥',
        }),
      ]),
    )
    expect(provenance).toMatchObject({
      resourceType: 'Provenance',
      recorded: '2026-07-29T12:00:00Z',
      target: [{ reference: `MedicationKnowledge/${knowledge.id}` }],
      entity: [{
        what: {
          display: expect.stringContaining('SHA-256'),
        },
      }, {
        what: {
          identifier: { value: 'atc-hierarchy-2026' },
        },
      }],
    })
  })

  it('uses the latest covered drug record when a prescription is newer than the snapshot', async () => {
    const sourceRequest = medicationRequest({
      authoredOn: '2026-08-12T00:00:00+08:00',
      medicationCodeableConcept: {
        coding: [{
          system: NHI_DRUG_CODE_SYSTEM,
          code: 'AB45993100',
          display: 'ACTEIN EFFERVESCENT TABLETS 600MG',
        }],
        text: '愛克痰發泡錠600毫克',
      },
    })
    const source = bundleWith(
      { resourceType: 'Patient', id: 'p1' },
      sourceRequest,
    )

    const result = await enrichBundleWithNhiDrugTerminology(source)
    const request = resources(result.bundle, 'MedicationRequest')[0]
    const knowledge = resources(result.bundle, 'MedicationKnowledge')[0]

    expect(result.report).toMatchObject({
      status: 'enriched',
      eligibleRequestCount: 1,
      linkedRequestCount: 1,
      atcResolvedCount: 1,
      byResolutionStatus: { resolved: 1 },
    })
    expect(request.authoredOn).toBe(sourceRequest.authoredOn)
    expect(request.medicationCodeableConcept).toEqual(
      sourceRequest.medicationCodeableConcept,
    )
    expect(request.supportingInformation).toEqual([
      { reference: `MedicationKnowledge/${knowledge.id}` },
    ])
    expect(knowledge).toMatchObject({
      code: {
        coding: [{
          system: NHI_DRUG_CODE_SYSTEM,
          version: 'nhi-drug-terminology-20260728',
          code: 'AB45993100',
          display: 'ACTEIN EFFERVESCENT TABLETS 600MG',
        }],
        text: '愛克痰發泡錠600毫克',
      },
      ingredient: [{
        itemCodeableConcept: { text: 'ACETYLCYSTEINE 600 MG' },
      }],
    })
  })

  it('is idempotent and keeps one link, one knowledge resource, and one provenance', async () => {
    const once = await enrichBundleWithNhiDrugTerminology(
      bundleWith(
        { resourceType: 'Patient', id: 'p1' },
        medicationRequest(),
      ),
    )
    const twice = await enrichBundleWithNhiDrugTerminology(once.bundle)

    expect(resources(twice.bundle, 'MedicationRequest')[0].supportingInformation)
      .toHaveLength(1)
    expect(resources(twice.bundle, 'MedicationKnowledge')).toHaveLength(1)
    expect(resources(twice.bundle, 'Provenance')).toHaveLength(1)
    expect(twice.report).toMatchObject({
      status: 'enriched',
      linkedRequestCount: 1,
      knowledgeResourceCount: 0,
    })
  })

  it('upgrades an older knowledge resource in place with the level 2-4 hierarchy', async () => {
    const current = await enrichBundleWithNhiDrugTerminology(
      bundleWith(
        { resourceType: 'Patient', id: 'p1' },
        medicationRequest(),
      ),
    )
    const oldBundle = JSON.parse(
      JSON.stringify(current.bundle),
    ) as Record<string, any>
    const oldKnowledge = resources(oldBundle, 'MedicationKnowledge')[0]
    oldKnowledge.medicineClassification[0].classification =
      oldKnowledge.medicineClassification[0].classification
        .filter((classification: any) =>
          classification?.coding?.[0]?.code !== 'N06')
    oldKnowledge.meta.tag = oldKnowledge.meta.tag.filter(
      (tag: any) =>
        tag?.system
        !== 'https://nhi-fhir-bridge.github.io/CodeSystem/atc-hierarchy-snapshot',
    )

    const upgraded = await enrichBundleWithNhiDrugTerminology(oldBundle)
    const knowledge = resources(upgraded.bundle, 'MedicationKnowledge')
    const provenance = resources(upgraded.bundle, 'Provenance')

    expect(knowledge).toHaveLength(1)
    expect(knowledge[0].medicineClassification[0].classification)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({
          coding: [expect.objectContaining({
            code: 'N06',
            version: 'atc-level2-2026',
          })],
        }),
      ]))
    expect(provenance).toHaveLength(1)
    expect(provenance[0].entity).toEqual(expect.arrayContaining([
      expect.objectContaining({
        what: expect.objectContaining({
          identifier: expect.objectContaining({
            value: 'atc-hierarchy-2026',
          }),
        }),
      }),
    ]))
  })

  it('fails closed for a missing date and for multiple NHI codes', async () => {
    const source = bundleWith(
      { resourceType: 'Patient', id: 'p1' },
      medicationRequest({ id: 'missing-date', authoredOn: undefined }),
      medicationRequest({
        id: 'ambiguous',
        medicationCodeableConcept: {
          coding: [
            { system: NHI_DRUG_CODE_SYSTEM, code: 'AC49322100' },
            { system: NHI_DRUG_CODE_SYSTEM, code: 'BC26476100' },
          ],
        },
      }),
    )

    const result = await enrichBundleWithNhiDrugTerminology(source)

    expect(result.bundle).toBe(source)
    expect(result.report).toMatchObject({
      status: 'not-applicable',
      eligibleRequestCount: 0,
      linkedRequestCount: 0,
      skipped: {
        missingPrescriptionDate: 1,
        ambiguousNhiDrugCode: 1,
      },
    })
  })

  it('resolves a NHI code carried by a referenced Medication resource', async () => {
    const source = bundleWith(
      { resourceType: 'Patient', id: 'p1' },
      {
        resourceType: 'Medication',
        id: 'med-1',
        code: {
          coding: [{ system: NHI_DRUG_CODE_SYSTEM, code: 'AC49322100' }],
          text: '來源藥名',
        },
      },
      medicationRequest({
        medicationCodeableConcept: undefined,
        medicationReference: { reference: 'Medication/med-1' },
      }),
    )

    const result = await enrichBundleWithNhiDrugTerminology(source)

    expect(result.report.linkedRequestCount).toBe(1)
    expect(resources(result.bundle, 'MedicationKnowledge')).toHaveLength(1)
  })

})
