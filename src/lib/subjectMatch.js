/**
 * Which classes share a syllabus's subject (owner, 2026-12-16). Two subject
 * codes are the same subject when they match after ignoring capitals, spaces,
 * punctuation and grade numbers: "English", "English 7" and "ENGLISH-8" are
 * one subject; "English" and "ENG 7" are not, on purpose -- a loose match
 * would offer a syllabus to the wrong subject.
 */

/** The comparable part of a subject code: lowercase letters only. */
export function subjectKey(code) {
  return String(code ?? '').toLowerCase().replace(/[^a-z]/g, '')
}

export function sameSubject(a, b) {
  const key = subjectKey(a)
  return key !== '' && key === subjectKey(b)
}

/**
 * The Apply to Classes list: the classes of the subject, plus any class
 * already applied (so it can be unticked). No subject code lists every class.
 */
export function classesForSubject(classes, subjectCode, appliedIds = []) {
  if (!subjectKey(subjectCode)) return classes
  return classes.filter((c) => sameSubject(c.subject_code, subjectCode) || appliedIds.includes(c.id))
}

/** What a generated draft opens ticked: the picked class and every class of the subject. */
export function applyClassIdsForDraft(classes, subjectCode, pickedId) {
  const ids = pickedId ? [pickedId] : []
  if (!subjectKey(subjectCode)) return ids
  for (const c of classes) {
    if (!ids.includes(c.id) && sameSubject(c.subject_code, subjectCode)) ids.push(c.id)
  }
  return ids
}
