import { evidenceText } from '@/lib/riskSignals'

/**
 * Wording and levels for the Performance tab's at-risk panel
 * (components/PredictedRisk.jsx). Display only: the model, its inputs and the
 * thresholds are unchanged.
 */

/**
 * The badge a student gets. Same bands as the Students directory badge
 * (riskLevel in routes/teacher/students.jsx): High from 0.50 -- the backend's
 * own flag, so a flagged student is High whatever the number -- Moderate from
 * 0.35, Low below. A student the model did not score gets no badge.
 */
export function riskTier(risk) {
  if (risk?.status !== 'scored') return null
  if (risk.atRisk || risk.score >= 0.5) return 'high'
  return risk.score >= 0.35 ? 'medium' : 'low'
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/* Plain words for the one line under a name. The grade is left out: the
   popup shows the current grade beside the full list of reasons. */
const SHORT = {
  attendance_low: (v) => `Attendance ${Math.round(v * 100)}%`,
  attendance_falling: () => 'Attendance dropping',
  work_not_submitted: (v, evidence) => {
    const missing = evidence?.work?.missing
    return missing > 0 ? `${plural(missing, 'missing item')}` : `${Math.round(v * 100)}% of work not submitted`
  },
  quiz_scores_falling: () => 'Quiz scores dropping',
  quiz_average_low: (v) => `Quiz average ${Math.round(v)}%`,
}

/** Up to `max` reasons in the backend's worst-first order, in plain words. */
export function shortReasons(signals, evidence, max = 3) {
  return (signals ?? [])
    .map((s) => SHORT[s.code]?.(s.value, evidence))
    .filter(Boolean)
    .slice(0, max)
}

/** The records behind a score, one item per list line (evidenceText's parts). */
export function recordItems(evidence) {
  const text = evidenceText(evidence)
  return text ? text.split(' · ') : []
}
