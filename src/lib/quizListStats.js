/**
 * What the Quizzes list shows about each quiz's attempts, and the counts at the
 * top of the page (2026-12-12, quiz management redesign).
 *
 * Pure: the page reads the attempts of every class it teaches
 * (`useQuizListStats`) and hands them here. Each figure follows a rule the
 * rest of the app already uses, so the list never disagrees with the quiz's own
 * results view or the class record:
 *
 * - **Who is expected** is the assigned classes' rosters without dropped
 *   students (`rosterIds`), narrowed to the quiz's own list when it was given
 *   to specific students (`assignedToStudent`).
 * - **Submitted** counts students with a finished attempt (`finishedAttempts`),
 *   not attempts: a retake does not count a student twice, and an attempt
 *   still in progress is not a submission.
 * - **To mark** counts finished attempts still waiting on essay marking -- the
 *   same test `quizScoreCells` uses to hold a score back from the record.
 * - **Average** is each student's mark under the quiz's own scoring policy
 *   (`attemptForScoring`), as a percentage of that attempt's total, over the
 *   students who have a mark. Attempts waiting on marking are left out, since
 *   their score still rises.
 */
import { assignedToStudent } from '@/lib/deliverables'
import { classDeadline, finishedAttempts, lifecycleOf } from '@/lib/quizAttempts'
import { rosterIds } from '@/lib/quizAssignment'
import { quizClassIds } from '@/lib/quizPassword'
import { attemptForScoring } from '@/lib/quizToRecord'

/** Closing within this many hours puts a quiz in "Closing in 48 Hours". */
export const CLOSING_SOON_HOURS = 48

const waitingOnMarking = (a) => a?.status === 'submitted' || !!a?.has_essays_pending

/** The students a quiz is for, as ids. */
export function expectedStudents(quiz, classes = []) {
  const assigned = classes.filter((c) => quizClassIds(quiz).includes(c.id))
  return [...rosterIds(assigned)].filter((id) => assignedToStudent(quiz, id))
}

/**
 * Progress for one quiz: `{ expected, submitted, toMark, average }`.
 * `average` is a whole percent, or null when nobody has a mark yet.
 */
export function quizProgress({ quiz, classes = [], attempts = [] }) {
  const roster = expectedStudents(quiz, classes)
  const onRoster = new Set(roster)
  const byStudent = {}
  for (const a of attempts) {
    if (a?.quiz_id !== quiz?.id || !onRoster.has(a.student_id)) continue
    ;(byStudent[a.student_id] ??= []).push(a)
  }

  let submitted = 0
  let toMark = 0
  const ratios = []
  for (const id of roster) {
    const mine = byStudent[id] ?? []
    const finished = finishedAttempts(mine)
    if (!finished.length) continue
    submitted += 1
    toMark += finished.filter(waitingOnMarking).length
    const mark = attemptForScoring(mine, quiz?.scoring_attempt)
    if (!mark || waitingOnMarking(mark)) continue
    const possible = Number(mark.total_possible)
    if (Number.isFinite(possible) && possible > 0) ratios.push(Number(mark.total_score) / possible)
  }

  const average = ratios.length
    ? Math.round((ratios.reduce((sum, r) => sum + r, 0) / ratios.length) * 100)
    : null
  return { expected: roster.length, submitted, toMark, average }
}

/** The earliest deadline still ahead among the quiz's classes, in ms, or null. */
export function nextDeadlineMs(quiz, now = Date.now()) {
  const own = quizClassIds(quiz)
  const ids = own.length ? own : [null]
  let next = null
  for (const id of ids) {
    const due = classDeadline(quiz, id)
    const ms = due ? new Date(due).getTime() : NaN
    if (Number.isFinite(ms) && ms > now && (next === null || ms < next)) next = ms
  }
  return next
}

/** An open quiz whose next deadline falls within the next 48 hours. */
export function closingSoon(quiz, now = Date.now()) {
  if (lifecycleOf(quiz, now) !== 'ongoing') return false
  const next = nextDeadlineMs(quiz, now)
  return next !== null && next - now <= CLOSING_SOON_HOURS * 3600 * 1000
}

/**
 * The four counts at the top of the page. `progressById` is optional: without
 * attempts (still loading, or the read failed) `toMark` is null, so the page
 * shows a dash rather than a zero it cannot vouch for.
 */
export function quizListSummary({ quizzes = [], progressById = null, now = Date.now() }) {
  let openNow = 0
  let closing = 0
  let drafts = 0
  let toMark = progressById ? 0 : null
  for (const quiz of quizzes) {
    const phase = lifecycleOf(quiz, now)
    if (phase === 'ongoing') openNow += 1
    if (phase === 'draft') drafts += 1
    if (closingSoon(quiz, now)) closing += 1
    if (progressById && phase !== 'draft') toMark += progressById[quiz.id]?.toMark ?? 0
  }
  return { openNow, closingSoon: closing, drafts, toMark }
}

/**
 * The small line under each count at the top of the page:
 * `{ openClasses, nextClosingMs, toMarkQuizzes }`.
 * - `openClasses`: how many different classes the open quizzes reach.
 * - `nextClosingMs`: the soonest deadline among quizzes closing within 48
 *   hours, or null.
 * - `toMarkQuizzes`: how many quizzes have an attempt waiting on marking, or
 *   null while attempts are not loaded (the count beside it is a dash then).
 */
export function quizListNotes({ quizzes = [], progressById = null, now = Date.now() }) {
  const classes = new Set()
  let nextClosingMs = null
  let toMarkQuizzes = progressById ? 0 : null
  for (const quiz of quizzes) {
    const phase = lifecycleOf(quiz, now)
    if (phase === 'ongoing') for (const id of quizClassIds(quiz)) classes.add(id)
    if (closingSoon(quiz, now)) {
      const next = nextDeadlineMs(quiz, now)
      if (nextClosingMs === null || next < nextClosingMs) nextClosingMs = next
    }
    if (progressById && phase !== 'draft' && (progressById[quiz.id]?.toMark ?? 0) > 0) toMarkQuizzes += 1
  }
  return { openClasses: classes.size, nextClosingMs, toMarkQuizzes }
}
