/**
 * The standard a generated syllabus is aligned to, and the school's choice of it.
 *
 * CURRICULA moved here from the syllabus page (2026-12-10) so the admin console
 * offers the same list. An institution admin picks one for K-12 classes and one
 * for College classes (`schools/{id}.curricula = { k12?, college? }`, written by
 * `PUT /api/admin/school`); a teacher of that school then sees it fixed in the
 * Generate dialog instead of a dropdown. The values are the backend's.
 */
export const CURRICULA = [
  { value: 'deped_k12', label: 'DepEd K-12 (MELCs)', hint: 'Topics follow the DepEd MELCs and each gets a competency code.' },
  { value: 'ched_ge', label: 'CHED General Education', hint: 'Topics follow the CHED General Education outcomes.' },
  { value: 'ched_professional', label: 'CHED Professional / Program', hint: 'Topics follow the CHED program standards for this course.' },
  { value: 'general', label: 'No official standard', hint: 'No curriculum alignment — competency codes are left blank.' },
  { value: 'custom', label: 'Other / institution-specific framework', hint: 'Use the exact framework identifier you supply. No official alignment is assumed.' },
]

/** What an admin may choose: the presets, not the free-text "custom" one. */
export const SCHOOL_CURRICULA = CURRICULA.filter((c) => c.value !== 'custom')

/**
 * The curricula an institution teacher may generate against, or null for a
 * teacher with no school (a solo subscriber keeps the full dropdown).
 *
 * The admin chooses them, not the teachers (owner, 2026-12-10): any of the
 * four presets, several allowed. An empty list means the admin has not chosen
 * yet, and the teacher cannot generate until they do. The first release the
 * same day stored `{ k12, college }`; that shape reads as its values.
 */
export function allowedCurricula(school) {
  if (!school) return null
  const raw = school.curricula
  const list = Array.isArray(raw) ? raw : Object.values(raw ?? {})
  const known = new Set(SCHOOL_CURRICULA.map((c) => c.value))
  return [...new Set(list.filter((v) => known.has(v)))]
}
