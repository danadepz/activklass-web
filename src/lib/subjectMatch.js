/**
 * Which classes share a syllabus's subject (owner, 2026-12-16). Two subject
 * codes are the same subject when they match after ignoring capitals, spaces,
 * punctuation and grade numbers: "English", "English 7" and "ENGLISH-8" are
 * one subject; "English" and "ENG 7" are not, on purpose -- a loose match
 * would offer a syllabus to the wrong subject.
 */

/**
 * The comparable part of a subject code: lowercase letters only. A section
 * letter right after the grade ("Math 7A") and a trailing Roman numeral
 * ("English II") go with the grade, so they do not split a subject.
 */
export function subjectKey(code) {
  return String(code ?? '')
    .toLowerCase()
    .replace(/\d+[a-z]?\b/g, '')
    .replace(/[^a-z]+(?:i{1,3}|iv|vi{0,3}|ix|x)\s*$/, '')
    .replace(/[^a-z]/g, '')
}

export function sameSubject(a, b) {
  const key = subjectKey(a)
  return key !== '' && key === subjectKey(b)
}

/** A subject code without its grade, for the card's heading: "English 7" -> "English". */
export function subjectLabel(code) {
  return String(code ?? '').replace(/[\s\-_.]*\d+[a-z]?\s*$/i, '').trim()
}

/**
 * The Apply to Classes list: the classes of the subject, plus any class
 * already applied (so it can be unticked) and any class saved without a
 * subject code (nothing to tell it apart by). No subject code lists every class.
 */
export function classesForSubject(classes, subjectCode, appliedIds = []) {
  if (!subjectKey(subjectCode)) return classes
  return classes.filter(
    (c) => sameSubject(c.subject_code, subjectCode) || !subjectKey(c.subject_code) || appliedIds.includes(c.id),
  )
}

/** A grade level's comparable part: its number ("Grade 7" -> "7"), else the text. */
function gradeKey(level) {
  const text = String(level ?? '').trim().toLowerCase()
  return text.match(/\d+/)?.[0] ?? text
}

/**
 * What a generated draft opens ticked: the picked class and every class of
 * the same subject AND grade -- a Grade 6 draft must not be applied to the
 * teacher's Grade 7 sections. Other grades are still listed, just not ticked.
 */
export function applyClassIdsForDraft(classes, subjectCode, pickedId, gradeLevel = '') {
  const ids = pickedId ? [pickedId] : []
  if (!subjectKey(subjectCode)) return ids
  const grade = gradeKey(gradeLevel)
  for (const c of classes) {
    if (!ids.includes(c.id) && sameSubject(c.subject_code, subjectCode) && gradeKey(c.grade_level) === grade) ids.push(c.id)
  }
  return ids
}
