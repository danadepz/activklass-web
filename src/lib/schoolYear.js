/**
 * School years as one value: "2026-2027" -- the school's `school_year_current`
 * and a class's `academic_year`. A school year is always two consecutive
 * calendar years, so every picker here keeps the pair one year apart.
 *
 * The picker shows a window of SCHOOL_YEAR_WINDOW start years at a time (an
 * endless list is bad UI). Picking the last one slides the window forward so
 * the chosen year leads it and the next four follow. Past years are never
 * offered: the window starts at the school year in progress today.
 *
 * Pure functions, so the pairing and the sliding are tested without
 * rendering. The same rule is enforced for the registration request by
 * firestore.rules and for approval by the backend (api/superadmin.py).
 */

export const SCHOOL_YEAR_WINDOW = 5

/** The first year of the school year in progress on `today`: the Philippine
 *  school year opens in June, so before June it began the calendar year before. */
export function currentSchoolYearStart(today = new Date()) {
  return today.getMonth() < 5 ? today.getFullYear() - 1 : today.getFullYear()
}

/** "2026-2027" from its first year. */
export function schoolYearValue(from) {
  return `${from}-${Number(from) + 1}`
}

/** { from, to } as numbers from a stored value, or null when it is not a
 *  school year. Tolerates the older "2026 - 2027" spelling. */
export function parseSchoolYear(value) {
  const match = /^\s*(\d{4})\s*[-–]\s*(\d{4})\s*$/.exec(String(value ?? ''))
  if (!match) return null
  const from = Number(match[1])
  const to = Number(match[2])
  return to === from + 1 ? { from, to } : null
}

/** The message under a school-year field, or '' when it is acceptable. */
export function schoolYearError(value) {
  if (!String(value ?? '').trim()) return 'Choose the school year your school is registering for.'
  return parseSchoolYear(value) ? '' : 'A school year runs from one year to the next, like 2026-2027.'
}

/** The first dropdown's years for a window starting at `windowStart`. */
export function fromYearOptions(windowStart) {
  return Array.from({ length: SCHOOL_YEAR_WINDOW }, (_, i) => windowStart + i)
}

/** The second dropdown's years: always the first's, plus one. */
export function toYearOptions(windowStart) {
  return fromYearOptions(windowStart).map((y) => y + 1)
}

/**
 * Pick the first year (`{ from }`) or the second (`{ to }`). The pair stays
 * consecutive either way, and choosing the last year on offer slides the
 * window so it leads the next list.
 * @returns {{ from: number, to: number, windowStart: number }}
 */
export function pickSchoolYear(windowStart, pick) {
  const from = pick.from != null ? Number(pick.from) : Number(pick.to) - 1
  const last = windowStart + SCHOOL_YEAR_WINDOW - 1
  return { from, to: from + 1, windowStart: from >= last ? from : windowStart }
}
