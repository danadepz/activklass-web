/**
 * Draft and published syllabi (owner request 2026-12-07).
 *
 * A draft is a syllabus a teacher saved to finish later: it is applied to no
 * class (students read a syllabus only through `classes.syllabus_id`) and it
 * is left out of every syllabus picker outside the Syllabus page.
 *
 * `status: 'draft'` is the only marker. A syllabus saved before this has no
 * `status` and reads as published, so nothing needed migrating.
 */
export const SYLLABUS_DRAFT = 'draft'
export const SYLLABUS_PUBLISHED = 'published'

export function isDraftSyllabus(syllabus) {
  return syllabus?.status === SYLLABUS_DRAFT
}

/** What the quiz pages may offer: everything except drafts. */
export function publishedSyllabi(list) {
  return (list ?? []).filter((s) => !isDraftSyllabus(s))
}

/** The Syllabus page's two tabs. */
export function splitSyllabi(list) {
  const published = []
  const drafts = []
  for (const s of list ?? []) (isDraftSyllabus(s) ? drafts : published).push(s)
  return { published, drafts }
}

/** A draft may be kept before it has a title; it still needs a name in the list. */
export function draftTitle(title) {
  return (title ?? '').trim() || 'Untitled syllabus'
}
