/**
 * Topic mastery: one threshold for every screen (owner decision 2026-12-07).
 *
 * Before this the student page called 80 "mastered", the teacher's Scaffold
 * Topics counted a student as "needing help" under 75, and neither read the
 * class's own pass mark -- so a CHED class passing at 60 was told 70 was not
 * mastered. Now the threshold IS the pass mark (`recoveryCap`, the same number
 * Recover Marks lifts a score to), and "developing" is the 15 points below it.
 *
 * A class masters a topic when at least 75% of the students with a score on it
 * reached the threshold. An average was used before, and it hides a split class:
 * half at 100 and half at 50 averaged to 75 and read as fine.
 */
import { recoveryCap } from './remediationRecovery'

export const DEVELOPING_BAND = 15
export const CLASS_MASTERED_SHARE = 75 // % of assessed students at/above the threshold
// shortcut: the needs/developing split for a class has no owner decision yet; half the class is the working line.
export const CLASS_DEVELOPING_SHARE = 50

/** The mastery threshold for a class, from its gradebook or a student's entry. */
export function masteryThreshold(source) {
  if (!source) return recoveryCap(null)
  // An entry stores the grading mode as `mode`; a gradebook as `grading_mode`.
  return recoveryCap({ ...source, grading_mode: source.grading_mode ?? source.mode })
}

/** One student's band on one topic: 'none' | 'needs' | 'developing' | 'mastered'. */
export function studentBand(pct, threshold = masteryThreshold(null)) {
  if (pct == null || !Number.isFinite(Number(pct))) return 'none'
  if (pct >= threshold) return 'mastered'
  if (pct >= threshold - DEVELOPING_BAND) return 'developing'
  return 'needs'
}

/**
 * A class's result on one topic from each student's best percentage.
 * Students without a score are not counted: no evidence is not a failure.
 */
export function classTopicMastery(bestByStudent = {}, threshold = masteryThreshold(null)) {
  const scored = Object.entries(bestByStudent).filter(([, p]) => p != null && Number.isFinite(Number(p)))
  if (!scored.length) return { assessed: 0, mastered: 0, share: null, average: null, band: 'none', belowIds: [] }
  const belowIds = scored.filter(([, p]) => p < threshold).map(([id]) => id)
  const mastered = scored.length - belowIds.length
  const share = Math.round((mastered / scored.length) * 100)
  const average = Math.round(scored.reduce((s, [, p]) => s + Number(p), 0) / scored.length)
  const band = share >= CLASS_MASTERED_SHARE ? 'mastered' : share >= CLASS_DEVELOPING_SHARE ? 'developing' : 'needs'
  return { assessed: scored.length, mastered, share, average, band, belowIds }
}
