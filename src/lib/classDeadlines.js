/**
 * Editing a quiz's per-class deadlines (`class_deadlines`), for the teacher's
 * quiz screen. Reading them is lib/quizAttempts.js (classDeadline and
 * friends), which both clients share.
 *
 * The map holds only the classes the teacher gave a date of their own. A
 * blank entry is removed rather than stored as '' so "uses the quiz's closing
 * date" has one spelling, and setting one class returns a new map with only
 * that key changed -- the other classes' dates are carried over untouched.
 */

/** The map as the form holds it: 'YYYY-MM-DDTHH:mm' strings, blanks dropped. */
export function classDeadlinesForForm(quiz) {
  const out = {}
  for (const [classId, due] of Object.entries(quiz?.class_deadlines ?? {})) {
    if (typeof due === 'string' && due) out[classId] = due.slice(0, 16)
  }
  return out
}

/** One class's deadline set (or cleared, with ''), every other class kept. */
export function setClassDeadline(map, classId, due) {
  const next = { ...(map ?? {}) }
  if (due) next[classId] = due
  else delete next[classId]
  return next
}

/**
 * What gets written: only classes the quiz is still assigned to, so a class
 * taken off the quiz does not leave a deadline behind that would come back
 * if it were added again later.
 */
export function classDeadlinesPayload(map, classIds) {
  const out = {}
  for (const id of classIds ?? []) {
    if (map?.[id]) out[id] = map[id]
  }
  return out
}

/**
 * Per-class deadlines already behind `now`, removed. Reopening a closed quiz
 * clears a passed quiz-wide date for the same reason (see reopenQuiz): a
 * deadline already gone would keep the class locked out after Reopen.
 */
export function withoutPassedDeadlines(map, now = Date.now()) {
  const out = {}
  for (const [id, due] of Object.entries(map ?? {})) {
    if (due && !(now > new Date(due).getTime())) out[id] = due
  }
  return out
}

/** Why the per-class dates cannot be saved as written, or null. */
export function classDeadlinesProblem({ opensAt, map, classIds }) {
  if (!opensAt) return null
  const opens = new Date(opensAt).getTime()
  for (const id of classIds ?? []) {
    const due = map?.[id]
    if (due && new Date(due).getTime() <= opens) {
      return 'Each class deadline has to be after the quiz opens.'
    }
  }
  return null
}

/**
 * Whether the editor opens in "different deadline per class" mode: the quiz
 * is shared by two or more classes and at least one has its own date.
 */
export function usesPerClassDeadlines(quiz) {
  const ids = quiz?.class_ids ?? []
  return ids.length > 1 && ids.some((id) => !!quiz?.class_deadlines?.[id])
}

/**
 * Turning per-class deadlines on starts every class on the date already in
 * Closes, so ticking the box never loses a date the teacher typed.
 */
export function startPerClass(map, classIds, closesAt) {
  const next = { ...(map ?? {}) }
  for (const id of classIds ?? []) {
    if (!next[id] && closesAt) next[id] = closesAt
  }
  return next
}

/**
 * The two fields to write. One deadline: `closes_at`, and no per-class map.
 * Per class: each class's own date, and no quiz-wide one -- a class left blank
 * then has no deadline, which is what the blank row says. There is never a
 * hidden shared date sitting behind the per-class rows.
 */
export function deadlineFields({ perClass, closesAt, map, classIds }) {
  if (!perClass || (classIds ?? []).length < 2) {
    return { closes_at: closesAt || null, class_deadlines: {} }
  }
  return { closes_at: null, class_deadlines: classDeadlinesPayload(map, classIds) }
}
