// The frequency code a SIG names (QD, BIDPC, q8h…). Moved from 醫析
// (src/shared/utils/fhir-display-helpers.ts); the source-record matching compares frequencies by it.
export function extractFrequencyFromText(text?: string): string {
  if (!text) return ""
  const upper = text.toUpperCase()
  // Hospital SIGs often concatenate meal timing with frequency (QDPC,
  // BIDAC…). Keep that exact source code instead of shortening QDPC to QD.
  const known = upper.match(
    /(?:^|[^A-Z0-9])(QDAC|QDPC|BIDAC|BIDPC|TIDAC|TIDPC|QIDAC|QIDPC|QOD|QHS|QD|BID|TID|QID|HS|PRN|STAT)(?=$|[^A-Z0-9])/,
  )
  if (known) return known[1]
  const every = upper.match(/Q(\d+)H/)
  if (every) return `q${every[1]}h`
  const everyHours = text.match(/every\s+(\d+)\s*hour/i)
  if (everyHours) return `q${everyHours[1]}h`
  const perDay = text.match(/(\d+)\s*(?:times|x)\s*(?:per|\/)?\s*day/i)
  if (perDay) return `${perDay[1]}×/day`
  return ""
}
