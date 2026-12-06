import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { enrichBundleWithNhiDrugTerminology } from '../../src/medication/nhi-terminology-enrichment-snapshot'
import { medicationCheckRowsFromBundle, medicationRecordsFromBundle } from '../../src/medication/medication-bundle'

// 醫析's e2e fixture for the 安全 tab (e2e/fixtures/interaction-bundle.json, synthetic): three hospital
// orders and four MediCloud prescriptions over three visits.
const bundle = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/interaction-bundle.json', import.meta.url)), 'utf8'))
const NOW = Date.parse('2026-11-13T04:00:00Z')

describe('a Bundle read for the interaction check', () => {
  it('reads every prescription with its terminology or hospital identity, current first', async () => {
    const { bundle: enriched } = await enrichBundleWithNhiDrugTerminology(bundle, { recordedAt: '2026-11-13T04:00:00Z' })
    const records = medicationRecordsFromBundle(enriched)
    expect(records).toHaveLength(7)
    const rows = medicationCheckRowsFromBundle(enriched, { nowMs: NOW })
    expect(rows).toHaveLength(7)
    expect(rows.every((row) => row.drugTerminology?.ingredientText || row.hospitalMedicationName)).toBe(true)
    const hospital = rows.filter((row) => row.dataOrigin === 'hospital')
    expect(hospital.length).toBeGreaterThan(0)
    expect(hospital.some((row) => row.hospitalNhiCodes?.length)).toBe(true)
    const firstInactive = rows.findIndex((row) => row.isInactive)
    if (firstInactive >= 0) expect(rows.slice(firstInactive).every((row) => row.isInactive)).toBe(true)
  })

  it('leaves the Bundle it is given as it was, so reading it again pairs the same source records', () => {
    const common = { resourceType: 'MedicationRequest', subject: { reference: 'Patient/synthetic' }, encounter: { reference: 'Encounter/one' },
      authoredOn: '2026-09-17', intent: 'order',
      identifier: [{ system: 'urn:oid:vgh.medication.order', value: 'synthetic-order', type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'PLAC' }] } }],
      medicationCodeableConcept: { coding: [{ system: 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw', code: 'SYNTHETIC1' }] } }
    const paired = { entry: [
      { resource: { ...structuredClone(common), id: 'hospital', meta: { source: 'ehr-fhir-bridge/scraper' }, status: 'unknown' } },
      { resource: { ...structuredClone(common), id: 'cloud', meta: { source: 'https://medcloud2.nhi.gov.tw/' }, status: 'active',
        dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } } },
    ] }
    const before = JSON.stringify(paired)
    const first = medicationRecordsFromBundle(paired)
    expect(first[0]._sourcePrescriptionRecords.map((record: any) => record.status)).toEqual(['unknown', 'active'])
    expect(JSON.stringify(paired)).toBe(before)
    medicationCheckRowsFromBundle(paired, { nowMs: Date.parse('2026-09-18T04:00:00Z') })
    expect(medicationRecordsFromBundle(paired)[0]._sourcePrescriptionRecords.map((record: any) => record.status)).toEqual(['unknown', 'active'])
    expect(JSON.stringify(paired)).toBe(before)
  })
})

// One 28 天 × 3 slip written 2026-09-01 at 臺北榮總 (hospital order and its MediCloud copy), the fills a
// pharmacy dispensed later (MediCloud lists them under the same visit), and an unrelated 7-day order.
describe('a chronic slip and its later fills', () => {
  const REFILL_DAY = 'https://cloud-wildcatch.invalid/fhir/StructureDefinition/medcloud-source-medication-end-date'
  const nhi = (code: string) => ({ coding: [{ system: 'https://twcore.mohw.gov.tw/ig/twcore/CodeSystem/medication-nhi-tw', code }] })
  const slip = { resourceType: 'MedicationRequest', subject: { reference: 'Patient/synthetic' }, encounter: { reference: 'Encounter/visit' },
    authoredOn: '2026-09-01', intent: 'order', status: 'active', requester: { display: '臺北榮總' },
    courseOfTherapyType: { coding: [{ code: 'continuous' }] }, medicationCodeableConcept: nhi('SYNTHETIC1'),
    dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' }, numberOfRepeatsAllowed: 2 } }
  const cloud = { source: 'https://medcloud2.nhi.gov.tw/' }
  const visit = { resourceType: 'Encounter', id: 'visit', class: { code: 'AMB' }, subject: { reference: 'Patient/synthetic' },
    period: { start: '2026-09-01' }, serviceProvider: { display: '臺北榮總' }, status: 'finished' }
  const hospital = { ...structuredClone(slip), id: 'hospital', meta: { source: 'ehr-fhir-bridge/scraper' } }
  const cloudCopy = { ...structuredClone(slip), id: 'cloud-copy', meta: cloud }
  const fill = (id: string, day: string) => ({ ...structuredClone(slip), id, meta: cloud, extension: [{ url: REFILL_DAY, valueString: day }] })
  const acute = { ...structuredClone(slip), id: 'acute', meta: cloud, courseOfTherapyType: undefined, medicationCodeableConcept: nhi('SYNTHETIC2'),
    dispenseRequest: { expectedSupplyDuration: { value: 7, code: 'd' } } }
  const read = (resources: any[], day: string) => medicationCheckRowsFromBundle({ entry: resources.map((resource) => ({ resource })) },
    { nowMs: Date.parse(`${day}T12:00:00+08:00`) })
  const inUse = (resources: any[], day: string) => read(resources, day).filter((row) => !row.isInactive).map((row) => row.id)

  it('keeps a slip with no later fill in use through day 84, its row ending with the fill it dispensed', () => {
    const resources = [visit, hospital, cloudCopy, acute]
    expect(inUse(resources, '2026-09-29')).toEqual(['hospital'])
    expect(inUse(resources, '2026-11-23')).toEqual(['hospital'])
    expect(inUse(resources, '2026-11-24')).toEqual([])
    // The interaction check adds the later fills itself (stillCoveredUntil), so the row keeps one fill's end.
    expect(read(resources, '2026-10-10').find((row) => row.id === 'hospital')).toMatchObject({ endDateIso: '2026-09-28', chronicFills: 3 })
  })

  it('reads the slip and a later fill as one medicine in use, never two', () => {
    const resources = [visit, hospital, cloudCopy, fill('fill-2', '2026-09-29'), acute]
    for (const day of ['2026-09-15', '2026-09-28']) expect(inUse(resources, day)).toEqual(['hospital'])
    // The later fill takes over the day it was dispensed and covers what remains of the slip.
    for (const day of ['2026-09-29', '2026-10-27', '2026-11-23']) expect(inUse(resources, day)).toEqual(['fill-2'])
    expect(inUse(resources, '2026-11-24')).toEqual([])
    const rows = read(resources, '2026-10-10')
    expect(rows.find((row) => row.id === 'hospital')).toMatchObject({ endDateIso: '2026-09-28', chronicFills: 3, isInactive: true })
    expect(rows.find((row) => row.id === 'fill-2')).toMatchObject({ endDateIso: '2026-10-26', dispensedOnIso: '2026-09-29' })
    expect(rows.find((row) => row.id === 'fill-2')?.chronicFills).toBeUndefined()
  })

  it('hands over from fill to fill, also when only MediCloud recorded the slip', () => {
    const resources = [visit, hospital, cloudCopy, fill('fill-2', '2026-09-29'), fill('fill-3', '2026-10-27'), acute]
    expect(inUse(resources, '2026-10-26')).toEqual(['fill-2'])
    expect(inUse(resources, '2026-10-27')).toEqual(['fill-3'])
    expect(inUse(resources, '2026-11-23')).toEqual(['fill-3'])
    expect(inUse([visit, cloudCopy, fill('fill-2', '2026-09-29')], '2026-10-10')).toEqual(['fill-2'])
  })

  it('carries what an early fill left over, and shows a fill picked up late as the gap it was', () => {
    // Fill 2 four days early: fill 1's last four days come first, so fill 2 lasts to 10-26.
    const early = [visit, hospital, cloudCopy, fill('fill-2', '2026-09-25'), fill('fill-3', '2026-10-27'), acute]
    expect(inUse(early, '2026-09-24')).toEqual(['hospital'])
    for (const day of ['2026-09-25', '2026-10-23', '2026-10-26']) expect(inUse(early, day)).toEqual(['fill-2'])
    expect(inUse(early, '2026-10-27')).toEqual(['fill-3'])
    // Fill 2 two weeks late: nothing covered 09-29 to 10-12.
    const late = [visit, hospital, cloudCopy, fill('fill-2', '2026-10-13'), acute]
    expect(inUse(late, '2026-10-01')).toEqual([])
    expect(inUse(late, '2026-10-13')).toEqual(['fill-2'])
  })

  it('leaves another drug written the same day alone', () => {
    const resources = [visit, hospital, cloudCopy, fill('fill-2', '2026-09-29'), acute]
    expect(inUse(resources, '2026-09-07').sort()).toEqual(['acute', 'hospital'])
    expect(read(resources, '2026-09-07').find((row) => row.id === 'acute')).toMatchObject({ endDateIso: '2026-09-07', isInactive: false })
  })

  // owner 2026-11-29：「三個月內後續一樣的藥 視為領藥不是重複用藥（但自購藥不會出現在後面的領藥，這點要注意，不需要名單100%一樣）」
  it('reads each drug of a three-drug slip once, a self-paid one through the whole slip, the later list shorter', () => {
    const line = (id: string, code: string, extra: Record<string, any> = {}) => ({ ...structuredClone(slip), id, meta: { source: 'ehr-fhir-bridge/scraper' },
      medicationCodeableConcept: nhi(code), ...extra })
    const pharmacy = (id: string, code: string, day: string) => ({ ...structuredClone(slip), id, meta: cloud, authoredOn: day,
      requester: { display: '合成社區藥局' }, courseOfTherapyType: undefined, medicationCodeableConcept: nhi(code),
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } })
    const resources = [visit,
      line('drug-a', 'SYNTHETIC-A'), line('drug-b', 'SYNTHETIC-B'),
      line('self-paid', 'SYNTHETIC-C', { courseOfTherapyType: undefined, note: [{ text: '自購：Y' }],
        dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }),
      // Fill 2 at a pharmacy, then fill 3 as MediCloud's later fill: the self-paid drug is in neither.
      pharmacy('drug-a-2', 'SYNTHETIC-A', '2026-09-29'), pharmacy('drug-b-2', 'SYNTHETIC-B', '2026-09-29'),
      { ...fill('drug-a-3', '2026-10-27'), medicationCodeableConcept: nhi('SYNTHETIC-A') },
      { ...fill('drug-b-3', '2026-10-27'), medicationCodeableConcept: nhi('SYNTHETIC-B') }]
    const expected: Record<string, string[]> = {
      '2026-09-15': ['drug-a', 'drug-b', 'self-paid'],
      '2026-10-10': ['drug-a-2', 'drug-b-2', 'self-paid'],
      '2026-11-23': ['drug-a-3', 'drug-b-3', 'self-paid'],
      '2026-11-24': [],
    }
    for (const [day, ids] of Object.entries(expected)) expect(inUse(resources, day).sort()).toEqual(ids)
  })

  it('keeps the same drug from another hospital as its own prescription', () => {
    const elsewhere = { ...structuredClone(slip), id: 'elsewhere', meta: cloud, authoredOn: '2026-10-01', requester: { display: '合成區域醫院' },
      courseOfTherapyType: undefined, dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    expect(inUse([visit, hospital, cloudCopy, elsewhere], '2026-10-10').sort()).toEqual(['elsewhere', 'hospital'])
  })

  // owner 2026-11-29：「應該說開藥有慢簽的那個診是A，領藥的是B，A>=B」
  it('links only the drugs of A: a drug of B not in A, or a later record of a drug never on a slip, is its own prescription', () => {
    const pharmacy = (id: string, code: string, day: string) => ({ ...structuredClone(slip), id, meta: cloud, authoredOn: day,
      requester: { display: '合成社區藥局' }, courseOfTherapyType: undefined, medicationCodeableConcept: nhi(code),
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } })
    // A: the slip, and a drug written at the same visit with no fill count of its own.
    const unmarked = { ...structuredClone(slip), id: 'unmarked', meta: { source: 'ehr-fhir-bridge/scraper' }, courseOfTherapyType: undefined,
      medicationCodeableConcept: nhi('SYNTHETIC-D'), dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    // B: the slip's drug, and a drug A did not have.
    const resources = [visit, hospital, cloudCopy, unmarked, pharmacy('fill-2', 'SYNTHETIC1', '2026-09-29'), pharmacy('new-drug', 'SYNTHETIC-E', '2026-09-29')]
    expect(inUse(resources, '2026-10-10').sort()).toEqual(['fill-2', 'new-drug', 'unmarked'])
    expect(inUse(resources, '2026-11-23').sort()).toEqual(['fill-2', 'unmarked'])
    // The drug not in A runs its own 28 days.
    expect(read(resources, '2026-10-27').find((row) => row.id === 'new-drug')?.isInactive).toBe(true)
    // A 7-day order renewed while it ran is not a slip: both records keep their own supply, as before.
    const short = { ...structuredClone(acute), id: 'short', authoredOn: '2026-09-01' }
    const renewed = { ...structuredClone(acute), id: 'renewed', authoredOn: '2026-09-05' }
    expect(inUse([visit, short, renewed], '2026-09-06').sort()).toEqual(['renewed', 'short'])
  })

  // owner 2026-11-29：「領藥處跟開藥處可能同成分的藥用的是不同的廠牌，這樣也能被辨識嗎？」 Unless the slip says 不得替代, a
  // pharmacist may dispense another maker's product of the same ingredient, strength and dose form (三同). NHI drug master
  // codes (public): A034286100 and A042704100 are both AMLODIPINE (BESYLATE) 5 MG 錠劑; A044687100 is the 10 MG 錠劑.
  it('reads another maker of the same ingredient, strength and dose form as a fill, a different strength not', async () => {
    const pharmacy = (id: string, code: string) => ({ ...structuredClone(slip), id, meta: cloud, authoredOn: '2026-09-29',
      requester: { display: '合成社區藥局' }, courseOfTherapyType: undefined, medicationCodeableConcept: nhi(code),
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } })
    const prescribed = { ...structuredClone(hospital), medicationCodeableConcept: nhi('A034286100') }
    const read = async (dispensed: any, day: string) => {
      const { bundle: enriched } = await enrichBundleWithNhiDrugTerminology({ resourceType: 'Bundle', type: 'collection',
        entry: [visit, prescribed, dispensed].map((resource) => ({ resource })) }, { recordedAt: '2026-11-29T00:00:00Z' })
      return medicationCheckRowsFromBundle(enriched, { nowMs: Date.parse(`${day}T12:00:00+08:00`) })
    }
    const switched = await read(pharmacy('other-maker', 'A042704100'), '2026-10-10')
    expect(switched.filter((row) => !row.isInactive).map((row) => row.id)).toEqual(['other-maker'])
    expect(switched.find((row) => row.id === 'hospital')).toMatchObject({ isInactive: true, endDateIso: '2026-09-28' })
    expect((await read(pharmacy('other-maker', 'A042704100'), '2026-11-23')).filter((row) => !row.isInactive).map((row) => row.id))
      .toEqual(['other-maker'])
    const stronger = await read(pharmacy('ten-mg', 'A044687100'), '2026-10-10')
    expect(stronger.filter((row) => !row.isInactive).map((row) => row.id).sort()).toEqual(['hospital', 'ten-mg'])

  })

  // Public NHI codes: A002589100 and A011041100 are the same chlordiazepoxide 5 MG + clidinium 2.5 MG 糖衣錠, the drug master
  // listing the two ingredients in opposite order; B024978414 is a 持續性 (LA) 點眼液 and A045062421 a plain one, both
  // CARTEOLOL HCL 10 MG/ML 點眼液劑.
  it('matches a compound whatever order its ingredients are listed in, never a modified-release product with a plain one', async () => {
    const pharmacy = (id: string, code: string) => ({ ...structuredClone(slip), id, meta: cloud, authoredOn: '2026-09-29',
      requester: { display: '合成社區藥局' }, courseOfTherapyType: undefined, medicationCodeableConcept: nhi(code),
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } })
    const read = async (prescribed: string, dispensed: string) => {
      const { bundle: enriched } = await enrichBundleWithNhiDrugTerminology({ resourceType: 'Bundle', type: 'collection',
        entry: [visit, { ...structuredClone(hospital), medicationCodeableConcept: nhi(prescribed) }, pharmacy('dispensed', dispensed)]
          .map((resource) => ({ resource })) }, { recordedAt: '2026-11-29T00:00:00Z' })
      return medicationCheckRowsFromBundle(enriched, { nowMs: Date.parse('2026-10-10T12:00:00+08:00') })
        .filter((row) => !row.isInactive).map((row) => row.id).sort()
    }
    expect(await read('A002589100', 'A011041100')).toEqual(['dispensed'])
    expect(await read('B024978414', 'A045062421')).toEqual(['dispensed', 'hospital'])
    // B019425100 心多克持續錠 (CEDOCARD-RETARD) and B019740100 心多克錠, both ISOSORBIDE DINITRATE 20 MG 錠劑.
    expect(await read('B019425100', 'B019740100')).toEqual(['dispensed', 'hospital'])
    // KC00898266 Humalog Mix 25 and KC00899266 Mix 50, both recorded as INSULIN LISPRO 100 IU/ML.
    expect(await read('KC00898266', 'KC00899266')).toEqual(['dispensed', 'hospital'])
  })

  it('gives a self-paid drug recorded by name alone the slip it was written with, never a drug of another hospital that day', () => {
    const selfPaid = { ...structuredClone(hospital), id: 'self-paid', courseOfTherapyType: undefined, note: [{ text: '自購：Y' }],
      medicationCodeableConcept: { text: '合成自費藥' }, dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    const elsewhere = { ...structuredClone(selfPaid), id: 'elsewhere', meta: cloud, note: undefined, encounter: { reference: 'Encounter/other' },
      requester: { display: '合成區域醫院' }, medicationCodeableConcept: nhi('SYNTHETIC-F') }
    const resources = [visit, hospital, cloudCopy, selfPaid, elsewhere]
    expect(inUse(resources, '2026-11-23').sort()).toEqual(['hospital', 'self-paid'])
    expect(inUse(resources, '2026-09-28').sort()).toEqual(['elsewhere', 'hospital', 'self-paid'])
  })

  // owner 2026-11-29：「如果ICD碼不一樣視為另一張處方」 — the same drug from another hospital is a fill only when its visit shares an ICD-10 code with A.
  it('reads the same drug from another hospital as a fill only when the visits share an ICD-10 code', () => {
    const icd = (...codes: string[]) => codes.map((code) => ({ coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code }] }))
    // A's diagnoses come with its MediCloud copy (paired into the hospital order); B's with its visit.
    const prescribed = { ...structuredClone(cloudCopy), reasonCode: icd('E11.9', 'I10') }
    const otherVisit = (codes: string[]) => ({ resourceType: 'Encounter', id: 'other-visit', meta: cloud, class: { code: 'AMB' },
      subject: { reference: 'Patient/synthetic' }, period: { start: '2026-10-01' }, serviceProvider: { display: '合成區域醫院' }, status: 'finished',
      ...(codes.length ? { reasonCode: icd(...codes) } : {}) })
    const elsewhere = { ...structuredClone(slip), id: 'elsewhere', meta: cloud, authoredOn: '2026-10-01', encounter: { reference: 'Encounter/other-visit' },
      requester: { display: '合成區域醫院' }, courseOfTherapyType: undefined, dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    const at = (codes: string[]) => [visit, otherVisit(codes), hospital, prescribed, elsewhere]
    // Same code (I10): one prescription; the other hospital's record covers the rest of the slip.
    expect(inUse(at(['I10']), '2026-10-10')).toEqual(['elsewhere'])
    expect(inUse(at(['I10']), '2026-11-23')).toEqual(['elsewhere'])
    // A different code, or no diagnosis recorded: another prescription, both in use.
    expect(inUse(at(['E78.5']), '2026-10-10').sort()).toEqual(['elsewhere', 'hospital'])
    expect(inUse(at([]), '2026-10-10').sort()).toEqual(['elsewhere', 'hospital'])
  })

  // vghtpe-fhir-bridge's shape: the hospital visit's diagnoses only as Encounter.diagnosis → Condition (encounter.js,
  // condition.js), the order pointing at its Encounter (medication.js).
  it("reads the hospital visit's Encounter.diagnosis Conditions as A's diagnoses", () => {
    const condition = (id: string, system: string, code: string) => ({ resourceType: 'Condition', id, meta: { source: 'ehr-fhir-bridge/scraper' },
      subject: { reference: 'Patient/synthetic' }, encounter: { reference: 'Encounter/visit' }, code: { coding: [{ system, code }] } })
    const hospitalVisit = { ...structuredClone(visit), meta: { source: 'ehr-fhir-bridge/scraper' },
      diagnosis: [{ condition: { reference: 'Condition/dx-1' }, rank: 1 }, { condition: { reference: 'Condition/dx-2' }, rank: 2 }] }
    const otherVisit = { resourceType: 'Encounter', id: 'other-visit', meta: cloud, class: { code: 'AMB' }, subject: { reference: 'Patient/synthetic' },
      period: { start: '2026-10-01' }, status: 'finished', reasonCode: [{ coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'I10' }] }] }
    const elsewhere = { ...structuredClone(slip), id: 'elsewhere', meta: cloud, authoredOn: '2026-10-01', encounter: { reference: 'Encounter/other-visit' },
      requester: { display: '合成區域醫院' }, courseOfTherapyType: undefined, dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    const resources = (dx2: string) => [hospitalVisit, condition('dx-1', 'http://hl7.org/fhir/sid/icd-10-cm', 'E11.9'),
      condition('dx-2', 'http://hl7.org/fhir/sid/icd-10', dx2), otherVisit, hospital, elsewhere]
    expect(inUse(resources('I10'), '2026-10-10')).toEqual(['elsewhere'])
    expect(inUse(resources('E78.5'), '2026-10-10').sort()).toEqual(['elsewhere', 'hospital'])
  })

  it('reads the institution from the visit when an order records no prescriber', () => {
    const bare = (order: any) => ({ ...order, requester: undefined })
    const visitAt = (id: string, provider: string) => ({ ...structuredClone(visit), id, serviceProvider: { display: provider } })
    const short = { ...structuredClone(acute), id: 'short', authoredOn: '2026-09-15', medicationCodeableConcept: nhi('SYNTHETIC1'),
      encounter: { reference: 'Encounter/visit-b' } }
    const resources = [visit, visitAt('visit-b', '合成區域醫院'), bare(hospital), bare(short)]
    expect(inUse(resources, '2026-09-18').sort()).toEqual(['hospital', 'short'])
    expect(inUse(resources, '2026-10-10')).toEqual(['hospital'])
  })

  it('keeps another hospital the same day apart, and an order that states no refills at its own supply', () => {
    const sameDay = { ...structuredClone(slip), id: 'same-day-elsewhere', meta: cloud, encounter: { reference: 'Encounter/other' },
      requester: { display: '合成區域醫院' }, courseOfTherapyType: undefined, dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    const resources = [visit, hospital, cloudCopy, sameDay, fill('fill-2', '2026-09-15')]
    expect(inUse(resources, '2026-09-20').sort()).toEqual(['fill-2', 'same-day-elsewhere'])
    const once = { ...structuredClone(hospital), id: 'once', courseOfTherapyType: { coding: [{ code: 'acute' }] }, medicationCodeableConcept: { text: '合成單次藥' },
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' }, numberOfRepeatsAllowed: 0 } }
    expect(inUse([visit, hospital, once], '2026-09-29')).toEqual(['hospital'])
  })

  it("links a later fill to its own hospital's slip when two hospitals wrote the same drug that day, in either order", () => {
    const icd = (code: string) => [{ coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code }] }]
    const first = { ...structuredClone(slip), id: 'first', meta: cloud, encounter: { reference: 'Encounter/first' }, requester: { display: '合成甲醫院' }, reasonCode: icd('I10') }
    const second = { ...structuredClone(slip), id: 'second', meta: cloud, encounter: { reference: 'Encounter/second' }, requester: { display: '合成乙醫院' }, reasonCode: icd('E11.9') }
    const later = { ...structuredClone(second), id: 'second-fill', extension: [{ url: REFILL_DAY, valueString: '2026-09-15' }] }
    for (const resources of [[first, second, later], [second, first, later]]) {
      expect(inUse(resources, '2026-09-20').sort()).toEqual(['first', 'second-fill'])
    }
    // Both visits coded E11.9: the fill still belongs to its own hospital's slip.
    const sharedFirst = { ...structuredClone(first), reasonCode: icd('E11.9') }
    for (const resources of [[sharedFirst, second, later], [second, sharedFirst, later]]) {
      expect(inUse(resources, '2026-09-20').sort()).toEqual(['first', 'second-fill'])
    }
  })

  it("links a pharmacy's later fill to the slip of the visit it names, when two hospitals wrote the drug that day", () => {
    const first = { ...structuredClone(slip), id: 'first', meta: cloud, encounter: { reference: 'Encounter/first' }, requester: { display: '合成甲醫院' } }
    const second = { ...structuredClone(slip), id: 'second', meta: cloud, encounter: { reference: 'Encounter/second' }, requester: { display: '合成乙醫院' } }
    const later = { ...structuredClone(second), id: 'pharmacy-fill', requester: { display: '合成社區藥局' }, extension: [{ url: REFILL_DAY, valueString: '2026-09-29' }] }
    for (const resources of [[first, second, later], [second, first, later]]) {
      expect(inUse(resources, '2026-10-10').sort()).toEqual(['first', 'pharmacy-fill'])
    }
  })

  it('never lengthens a fill whose treatment end the source recorded', () => {
    const recorded = { ...fill('fill-2', '2026-09-20'), dosageInstruction: [{ timing: { repeat: { boundsPeriod: { end: '2026-10-01' } } } }] }
    const resources = [visit, hospital, cloudCopy, recorded, fill('fill-3', '2026-10-06')]
    expect(inUse(resources, '2026-10-01')).toEqual(['fill-2'])
    expect(inUse(resources, '2026-10-03')).toEqual([])
    expect(inUse(resources, '2026-10-06')).toEqual(['fill-3'])
    // A recorded end time keeps its hour: ended by the afternoon of that day.
    const morning = { ...recorded, dosageInstruction: [{ timing: { repeat: { boundsPeriod: { end: '2026-10-01T08:00:00+08:00' } } } }] }
    const withMorning = [visit, hospital, cloudCopy, morning, fill('fill-3', '2026-10-06')]
    expect(read(withMorning, '2026-10-01').find((row) => row.id === 'fill-2')?.isInactive).toBe(true)
  })

  it('hands a slip whose treatment end the source recorded over to a pharmacy fill picked up early', () => {
    const ended = { ...structuredClone(hospital), dosageInstruction: [{ timing: { repeat: { boundsPeriod: { end: '2026-09-28' } } } }] }
    const pharmacy = { ...fill('pharmacy-fill', '2026-09-20'), requester: { display: '合成藥局' } }
    expect(inUse([visit, ended, pharmacy], '2026-09-19')).toEqual(['hospital'])
    for (const day of ['2026-09-20', '2026-09-28']) expect(inUse([visit, ended, pharmacy], day)).toEqual(['pharmacy-fill'])
  })

  it('gives every drug written with a slip its fills, whichever order they are read in', () => {
    const plain = (id: string, text: string) => ({ ...structuredClone(hospital), id, courseOfTherapyType: undefined,
      medicationCodeableConcept: { text }, dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } })
    const [a, b] = [plain('drug-a', '合成甲藥'), plain('drug-b', '合成乙藥')]
    for (const resources of [[visit, a, b, hospital], [visit, hospital, a, b]]) {
      expect(inUse(resources, '2026-11-23').sort()).toEqual(['drug-a', 'drug-b', 'hospital'])
    }
  })

  it("gives a drug written with a slip the slip's fills, even when the slip's own record ends earlier", () => {
    const plain = { ...structuredClone(hospital), id: 'drug-a', courseOfTherapyType: undefined, medicationCodeableConcept: { text: '合成甲藥' },
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' } } }
    const ended = { ...structuredClone(hospital), dosageInstruction: [{ timing: { repeat: { boundsPeriod: { end: '2026-09-28' } } } }] }
    expect(inUse([visit, plain, ended], '2026-09-29')).toEqual(['drug-a'])
  })

  it('keeps a short acute order of the same drug at the same hospital as its own prescription', () => {
    const acuteSame = { ...structuredClone(hospital), id: 'acute-same', authoredOn: '2026-09-10', courseOfTherapyType: { coding: [{ code: 'acute' }] },
      dispenseRequest: { expectedSupplyDuration: { value: 7, code: 'd' }, numberOfRepeatsAllowed: 0 } }
    const resources = [visit, hospital, acuteSame]
    expect(inUse(resources, '2026-09-10').sort()).toEqual(['acute-same', 'hospital'])
    expect(inUse(resources, '2026-09-17')).toEqual(['hospital'])
  })

  it("hands a renewed slip's own later fill the renewal's supply", () => {
    const renewal = { ...structuredClone(hospital), id: 'renewal', authoredOn: '2026-11-20' }
    const renewalFill = { ...structuredClone(renewal), id: 'renewal-fill', meta: cloud, extension: [{ url: REFILL_DAY, valueString: '2026-12-18' }] }
    const resources = [visit, hospital, cloudCopy, renewal, renewalFill]
    expect(inUse(resources, '2026-12-17')).toEqual(['renewal'])
    expect(inUse(resources, '2026-12-18')).toEqual(['renewal-fill'])
  })

  it("checks another hospital's order against the slip whose period it falls in, not the first one", () => {
    const icd = (code: string) => [{ coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code }] }]
    const first = { ...structuredClone(cloudCopy), id: 'first', reasonCode: icd('I10') }
    const renewal = { ...structuredClone(cloudCopy), id: 'renewal', authoredOn: '2026-11-20', reasonCode: icd('E11.9') }
    const elsewhere = (code: string) => ({ ...structuredClone(cloudCopy), id: 'elsewhere', authoredOn: '2026-12-18', encounter: { reference: 'Encounter/other' },
      requester: { display: '合成區域醫院' }, reasonCode: icd(code), courseOfTherapyType: undefined,
      dispenseRequest: { expectedSupplyDuration: { value: 28, code: 'd' }, numberOfRepeatsAllowed: 0 } })
    expect(inUse([visit, first, renewal, elsewhere('E11.9')], '2026-12-20')).toEqual(['elsewhere'])
    expect(inUse([visit, first, renewal, elsewhere('I10')], '2026-12-20').sort()).toEqual(['elsewhere', 'renewal'])
    // Renewed early: the first slip's period still runs on 11-22, but the renewal is the slip in effect.
    const early = (code: string) => ({ ...elsewhere(code), authoredOn: '2026-11-22' })
    expect(inUse([visit, first, renewal, early('I10')], '2026-11-25').sort()).toEqual(['elsewhere', 'renewal'])
    expect(inUse([visit, first, renewal, early('E11.9')], '2026-11-25')).toEqual(['elsewhere'])
    // A fill of the first slip picked up after the renewal never cuts the renewal short.
    const oldFill = { ...structuredClone(first), id: 'old-fill', requester: { display: '合成區域醫院' }, extension: [{ url: REFILL_DAY, valueString: '2026-11-22' }] }
    expect(inUse([visit, first, renewal, oldFill], '2026-11-25').sort()).toEqual(['old-fill', 'renewal'])
    expect(inUse([visit, first, renewal, oldFill], '2027-01-10')).toEqual(['renewal'])
  })

  it("checks another hospital's later fill against the diagnoses of the slip it names, a renewal included", () => {
    const icd = (code: string) => [{ coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code }] }]
    const first = { ...structuredClone(cloudCopy), id: 'first', reasonCode: icd('I10') }
    const renewal = { ...structuredClone(cloudCopy), id: 'renewal', authoredOn: '2026-11-20', reasonCode: icd('E11.9') }
    const elsewhere = (code: string) => ({ ...structuredClone(renewal), id: 'elsewhere-fill', encounter: { reference: 'Encounter/other' },
      requester: { display: '合成區域醫院' }, reasonCode: icd(code), extension: [{ url: REFILL_DAY, valueString: '2026-12-18' }] })
    expect(inUse([visit, first, renewal, elsewhere('E11.9')], '2026-12-18')).toEqual(['elsewhere-fill'])
    expect(inUse([visit, first, renewal, elsewhere('I10')], '2026-12-18').sort()).toEqual(['elsewhere-fill', 'renewal'])
  })
})
