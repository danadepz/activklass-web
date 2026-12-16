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
import { latestDeadline } from './quizAttempts.js'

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

// Lives with every other form rule (lib/validation.js); re-exported for the editor.
export { classDeadlinesProblem } from './validation.js'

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
 * Per class: each class's own date, and `closes_at` set to the LAST of them, so
 * a client that only knows `closes_at` (an older mobile build, a stale tab)
 * still stops at that date -- nothing on the server enforces the deadline. A
 * class left blank has no deadline, so then `closes_at` is null as well
 * (latestDeadline), and every class still reads its own row (classDeadline).
 */
export function deadlineFields({ perClass, closesAt, map, classIds }) {
  if (!perClass || (classIds ?? []).length < 2) {
    return { closes_at: closesAt || null, class_deadlines: {} }
  }
  const class_deadlines = classDeadlinesPayload(map, classIds)
  return { closes_at: latestDeadline({ class_ids: classIds, class_deadlines }), class_deadlines }
}
