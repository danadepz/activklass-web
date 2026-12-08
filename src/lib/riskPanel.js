/**
 * Levels and wording for the Performance tab's at-risk card and section
 * (components/PredictedRisk.jsx), from the owner's layout guide (2026-12-08).
 * Display only: the model, its inputs and the backend's 50% flag are
 * unchanged. Plain words throughout -- no record shorthand, no model terms.
 */

/**
 * The level of a flagged student, or null.
 *
 * A student is flagged at 50% -- the backend's own line, so a student the
 * backend flagged is at least Low whatever the number. Flagged students are
 * banded Low 50-64%, Moderate 65-79%, High 80% and up (the guide's suggested
 * bands). A scored student under 50% is not flagged, and a student the model
 * could not score has no level at all.
 *
 * Not the Students directory's bands (routes/teacher/students.jsx, 0.35 /
 * 0.50) -- aligning that page is a separate decision.
 */
export function riskTier(risk) {
  if (risk?.status !== 'scored') return null
  const score = risk.score ?? 0
  if (!risk.atRisk && !(score >= 0.5)) return null
  if (score >= 0.8) return 'high'
  if (score >= 0.65) return 'medium'
  return 'low'
}

const TIER_RANK = { high: 0, medium: 1, low: 2 }

/**
 * One reading of the class's risk results, shared by the summary card, the
 * chips and the list so they can never disagree: the flagged students
 * (High, then Moderate, then Low, highest score first in each), the count of
 * each level, and the students without enough records.
 */
export function summarizeRisk(rows, data) {
  const results = (rows ?? [])
    .map((row) => ({ row, risk: data?.[row.student_id] }))
    .filter((x) => x.risk)
  const flagged = results
    .map((x) => ({ ...x, tier: riskTier(x.risk) }))
    .filter((x) => x.tier)
    .sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || (b.risk.score ?? 0) - (a.risk.score ?? 0))
  const count = (tier) => flagged.filter((x) => x.tier === tier).length
  return {
    results,
    flagged,
    notScored: results.filter((x) => x.risk.status === 'insufficient_data'),
    counts: { all: flagged.length, high: count('high'), medium: count('medium'), low: count('low') },
  }
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const pct = (v) => Math.round(v * 100)

/* Absences in sessions, when the record carries the split. */
function absences(evidence) {
  const a = evidence?.attendance
  return a && a.absent > 0 && a.held_sessions > 0 ? { absent: a.absent, held: a.held_sessions } : null
}

const SHORT = {
  attendance_low: (v, evidence) => {
    const abs = absences(evidence)
    return abs ? `Absent ${abs.absent} of ${plural(abs.held, 'session')}` : `Attendance ${pct(v)}%`
  },
  attendance_falling: () => 'Attendance dropping',
  work_not_submitted: (v, evidence) => {
    const missing = evidence?.work?.missing
    return missing > 0 ? plural(missing, 'missing item') : `${pct(v)}% of work not turned in`
  },
  quiz_scores_falling: () => 'Quiz scores dropping',
  quiz_average_low: (v) => `Quiz average ${Math.round(v)}%`,
}

/**
 * The plain line under a name: up to `max` reasons, in the backend's
 * worst-first order. The grade is left out -- the popup shows it.
 */
export function shortReasons(signals, evidence, max = 3) {
  return (signals ?? [])
    .map((s) => SHORT[s.code]?.(s.value, evidence))
    .filter(Boolean)
    .slice(0, max)
}

// The popup lists grade and quiz reasons first (what the page is about), then
// the rest in the backend's order. sort() is stable, so ties keep that order.
const POPUP_FIRST = ['grade_low', 'quiz_average_low', 'quiz_scores_falling']
const popupRank = (s) => {
  const i = POPUP_FIRST.indexOf(s.code)
  return i === -1 ? POPUP_FIRST.length : i
}

const FULL = {
  grade_low: (v) => `Low current grade (${Math.round(v)})`,
  quiz_average_low: (v) => `Quiz average is ${Math.round(v)}%`,
  quiz_scores_falling: (v) => `Recent quiz scores are about ${Math.round(Math.abs(v))} points lower than earlier ones`,
  attendance_falling: (v) => `Attendance has dropped about ${pct(Math.abs(v))} points recently`,
  attendance_low: (v, evidence) => {
    const abs = absences(evidence)
    return `Attendance is ${pct(v)}%` + (abs ? ` (absent ${abs.absent} of ${plural(abs.held, 'session')})` : '')
  },
  work_not_submitted: (v, evidence) => {
    const missing = evidence?.work?.missing
    return missing > 0
      ? `${plural(missing, 'item')} not turned in (${pct(v)}% of due work)`
      : `${pct(v)}% of due work not turned in`
  },
}

/** The Why list in the popup: every reason, as a short plain sentence. */
export function popupReasons(signals, evidence) {
  return [...(signals ?? [])]
    .sort((a, b) => popupRank(a) - popupRank(b))
    .map((s) => FULL[s.code]?.(s.value, evidence))
    .filter(Boolean)
}

function attendanceLine(a) {
  const held = a.held_sessions ?? 0
  if (!held) return 'No sessions held yet'
  // An older record has only the number of marks, not the split.
  if (a.present == null && a.late == null && a.absent == null) return `${a.marks ?? 0} of ${held} sessions marked`
  const parts = [
    [a.present, 'present'], [a.late, 'late'], [a.absent, 'absent'],
    [a.excused, 'excused'], [a.not_recorded, 'not marked'],
  ].filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`)
  return `${plural(held, 'session')} held${parts.length ? `: ${parts.join(', ')}` : ''}`
}

function quizLine(q) {
  return `${plural(q.gradedQuizzes ?? 0, 'quiz', 'quizzes')} graded` +
    (q.awaitingGrading ? `, ${q.awaitingGrading} waiting to be graded` : '') +
    (q.undatedQuizzes ? `, ${q.undatedQuizzes} without a due date` : '')
}

function workLine(w) {
  // A quiz taken after it closed counts as handed in; whether it is graded
  // is the quiz line's job, so it is not repeated here.
  const due = (w.missing ?? 0) + (w.submitted ?? 0) + (w.attempted ?? 0) + (w.ungraded ?? 0)
  if (!due) return 'No work due yet'
  return `${w.missing ?? 0} of ${plural(due, 'due item')} missing` +
    (w.ungraded ? `, ${w.ungraded} not graded yet` : '') +
    (w.excusals_unknown ? ' (excused quizzes could not be checked)' : '')
}

/** The records behind a level, one plain line each: attendance, quizzes, due work. */
export function recordItems(evidence) {
  if (!evidence) return []
  return [
    attendanceLine(evidence.attendance ?? {}),
    quizLine(evidence.quizzes ?? {}),
    workLine(evidence.work ?? {}),
  ]
}

const NEEDED = {
  prior_average_grade: 'a grade for this period',
  attendance_rate: 'attendance marks',
  attendance_trend: 'more attendance days',
  quiz_average: 'a graded quiz',
  quiz_trend: 'more graded quizzes with due dates',
  missing_work_rate: 'work that is due',
}

/** What a student without a level still needs, in plain words. */
export function missingText(missing) {
  return (missing ?? []).map((f) => NEEDED[f] ?? String(f).replace(/_/g, ' ')).join(', ')
}
