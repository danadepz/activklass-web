import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { predictRisk, riskReasons } from '@/lib/ai'
import { db } from '@/lib/firebase'
import { fetchMyExcusals } from '@/lib/quizExcusals'
import { sessionStatus } from '@/lib/attendanceSessions'
import { quizForClass } from '@/lib/quizAttempts'
import {
  attendanceRateFromLog,
  attendanceTrendFromLog,
  missedQuizCountsIfKnown,
  missingRate,
  missingWorkCountsFromEntry,
  quizDueDates,
  quizTrendFromAttempts,
} from '@/lib/riskSignals'
import { ink, muted, faint, green, goldDeep, line, serif, mono } from '@/theme'

/**
 * Predict Class Standing — the student's own view of the early-warning model.
 *
 * Worded deliberately differently from the teacher's version. A teacher needs a
 * shortlist of who to look at; a student is being told something about
 * themselves, and a flat "you are at risk" is both discouraging and overclaims
 * what a model trained on synthetic data can know.
 *
 * The point of showing it to the student at all is that a grade arrives too
 * late to act on. So this names the specific thing that is slipping and by how
 * much — "your attendance has dropped about 26 points recently" — because that
 * is something a student can still do something about in week eight. A label
 * they cannot act on would be worse than showing nothing.
 *
 * It computes its own trends from the attendance log and attempts the class
 * page already loaded, through the same helpers the teacher's panel uses, so
 * the two cannot tell a student and their teacher different stories.
 */
export default function ClassStandingForecast({
  classId,
  studentId,
  grade,
  attendanceRate,
  quizAverage,
  attendanceLog,
  attempts,
  assessments,
  quizzes: sharedQuizzes,
  attemptedQuizIds,
}) {
  // A quiz shared with other classes is due on this class's own deadline.
  const quizzes = useMemo(
    () => sharedQuizzes?.map((q) => quizForClass(q, classId)),
    [sharedQuizzes, classId],
  )
  // The student's own official excusals (A4): the same quizzes leave their
  // missing-work count as leave it on the teacher's screen. Only a SUCCESSFUL
  // read is evidence: while it is pending or after it fails the excusals are
  // unknown (undefined), never "none" -- counting none would turn an excused
  // quiz into missed work. missedQuizCountsIfKnown then withholds the rate.
  const excusalQuery = useQuery({
    queryKey: ['my-quiz-excusals', classId, studentId],
    enabled: !!classId && !!studentId,
    retry: false,
    queryFn: () => fetchMyExcusals(db, classId, studentId),
  })
  const excused = excusalQuery.isSuccess ? excusalQuery.data : undefined
  const indicators = useMemo(() => {
    // undefined while the quiz half is unknown (pending or failed reads): the
    // missing-work rate is then withheld, never guessed.
    const quizWork = missedQuizCountsIfKnown(quizzes, attemptedQuizIds, studentId, excused)
    return {
      // From the log, through the teacher panel's own weights (present 1,
      // late 0.5, absent 0; excused and unrecorded left out), over HELD
      // sessions only -- a cancelled or moved-away date never counts, as on
      // the teacher's screen. The summary's `rate` (present/all marks) is a
      // display figure and is used only when no log was passed at all.
      attendanceRate: (attendanceLog
        ? attendanceRateFromLog(attendanceLog.filter((r) => sessionStatus(r) === 'held'))
        : attendanceRate) ?? undefined,
      priorAverageGrade: grade ?? undefined,
      quizAverage: quizAverage ?? undefined,
      // Held sessions only, as the rate above and the teacher panel: a mark on a
      // cancelled or moved-away day is history, not attendance. A day with no
      // session_status is a legacy held day (sessionStatus defaults to 'held').
      attendanceTrend: attendanceTrendFromLog(attendanceLog?.filter((r) => sessionStatus(r) === 'held')),
      // Ordered by each quiz's due date (A3), the teacher panel's rule.
      quizTrend: quizTrendFromAttempts(attempts, quizDueDates(quizzes, assessments)),
      // Assessments the teacher marked missing, pooled with quizzes that closed
      // without an attempt. The second half is the one a student is least
      // likely to have noticed themselves -- a quiz never opened leaves nothing
      // on screen to remind them it existed.
      missingWorkRate: quizWork ? missingRate(missingWorkCountsFromEntry(assessments), quizWork) : undefined,
    }
  },
    [
      attendanceRate, grade, quizAverage, attendanceLog, attempts, assessments,
      quizzes, attemptedQuizIds, studentId, excused,
    ],
  )

  const { data, isLoading, isError } = useQuery({
    queryKey: ['standing', studentId, indicators],
    // Not before the excusal read settles, so a pending read neither sends a
    // premature request nor flashes "insufficient data" before the real answer.
    enabled: !!studentId && !excusalQuery.isLoading,
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: () => predictRisk(indicators),
  })

  const shell = {
    background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: '20px 22px',
  }

  if (isLoading || excusalQuery.isLoading) {
    return (
      <div style={shell}>
        <h3 style={{ ...serif, fontSize: 18, color: ink, margin: 0 }}>Projected Standing</h3>
        <p style={{ fontSize: 13, color: faint, margin: '6px 0 0' }}>Working it out…</p>
      </div>
    )
  }

  // Silence beats a broken panel here. A student does not need to know the
  // prediction service is down, and a red error box about their own standing
  // would read as bad news rather than a technical fault.
  if (isError || !data) return null

  const supplied = data.supplied ?? []
  const lowCoverage = (data.coverage ?? 0) < 0.7
  const reasons = riskReasons(data.signals, 'student')
  if (data.status !== 'scored') {
    return (
      <div style={shell}>
        <h3 style={{ ...serif, fontSize: 18, color: ink, margin: '0 0 4px' }}>Projected Standing</h3>
        <p style={{ fontSize: 12.5, color: muted, margin: 0 }}>
          There is not enough recorded grade, attendance, and quiz history to produce a projection yet.
          Your recorded grades remain available above.
        </p>
      </div>
    )
  }
  const label = data.atRisk ? 'Needs attention' : 'No warning from this model'
  const tone = data.atRisk ? goldDeep : green
  const tint = data.atRisk ? 'rgba(245,197,24,0.12)' : 'rgba(31,138,91,0.08)'
  const edge = data.atRisk ? 'rgba(245,197,24,0.35)' : 'rgba(31,138,91,0.25)'

  const READABLE = {
    attendance_rate: 'your attendance',
    prior_average_grade: 'your current grade',
    quiz_average: 'your quiz scores',
    attendance_trend: 'how your attendance has changed',
    quiz_trend: 'how your quiz scores have changed',
    missing_work_rate: 'unsubmitted work',
  }

  return (
    <div style={shell}>
      <h3 style={{ ...serif, fontSize: 18, color: ink, margin: '0 0 4px' }}>Projected Standing</h3>
      <p style={{ fontSize: 12.5, color: muted, margin: '0 0 14px' }}>
        A projection, not a grade. It looks at where your attendance and scores are heading, so it
        can change well before your grade does.
      </p>

      <div style={{
        display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
        background: tint, border: `1px solid ${edge}`, borderRadius: 12, padding: '14px 16px',
      }}>
        <span style={{ ...serif, fontSize: 22, lineHeight: 1, color: tone }}>{label}</span>
        <span style={{ fontSize: 13, color: muted }}>
          {data.atRisk
            ? 'There is still time to change this.'
            : 'Keep going — attendance and quiz scores are what move this most.'}
        </span>
      </div>

      {/* The whole reason a student sees this at all. "Needs attention" is not
          actionable in week eight; "your attendance dropped 26 points" is. */}
      {reasons.length > 0 && (
        <div style={{ margin: '14px 0 0' }}>
          <p style={{ fontSize: 12.5, color: ink, margin: '0 0 6px', fontWeight: 600 }}>
            What’s driving this
          </p>
          <ul style={{ margin: 0, padding: '0 0 0 18px', color: muted, fontSize: 13, lineHeight: 1.7 }}>
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <p style={{ fontSize: 12.5, color: muted, margin: '10px 0 0' }}>
            Talking to your teacher about any one of these is a good next step.
          </p>
        </div>
      )}

      {supplied.length > 0 && (
        <p style={{ fontSize: 12.5, color: muted, margin: '14px 0 0' }}>
          Based on {supplied.map((f) => READABLE[f] ?? f).join(', ')}.
        </p>
      )}

      {lowCoverage && (
        <p style={{ ...mono, fontSize: 11.5, color: faint, margin: '8px 0 0' }}>
          Only part of your record is available, so treat this loosely.
        </p>
      )}

      {data.training?.real_data === false && (
        <p style={{ fontSize: 11.5, color: faint, margin: '8px 0 0', lineHeight: 1.5 }}>
          This development model was trained on generated data and may not match real academic outcomes.
          Its score is uncalibrated; this is not a grade or a validated prediction.
        </p>
      )}
    </div>
  )
}
