/**
 * Tell a student their score or attendance contest was decided.
 *
 * Through Flask (`POST /api/contests/{kind}/{contestId}/notify`, backend
 * app/api/contest_notifications.py), not `notifyStudents`: since FINDING-12
 * firestore.rules refuses every client create on `notifications`, so the
 * browser write the contest screens used to make was refused every time --
 * and swallowed -- and no student was ever told. The server checks the caller
 * owns the class and the contest is resolved, and writes the message itself.
 *
 * Call it AFTER the contest document is approved or rejected. Best-effort:
 * the decision already stands, so a failure here is logged, never thrown.
 *
 * @param {'grade' | 'attendance'} kind
 * @param {string} contestId  the grade_contests / attendance_contests doc id
 */
import { api } from './api'

export async function notifyContestResolved(kind, contestId) {
  try {
    await api(`/api/contests/${kind}/${encodeURIComponent(contestId)}/notify`, { method: 'POST' })
  } catch (err) {
    console.error('contest notification failed', err)
  }
}
