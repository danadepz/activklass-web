import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { useAuth } from '@/context/useAuth'
import { api } from '@/lib/api'
import { correctAnswerText, studentAnswerText } from '@/lib/quizGrading'
import { attemptQuestionStatus, filterAttemptReviewQuestions, matchingAnswerRows } from '@/lib/attemptReviewDisplay'
import { feedbackVisibility } from '@/lib/quizFeedback'
import { questionsOfAttempt } from '@/lib/quizPool'
import { finishedAttempts, quizForClass } from '@/lib/quizAttempts'
import { Check, X, Clock, Sparkles, ChevronLeft } from '@/components/icons'
import { navy, ink, gold, goldDeep, muted, faint, green, blueText, red, line, serif, mono } from '@/theme'

async function loadFeedback(attemptId) {
  const aSnap = await getDoc(doc(db, 'quiz_attempts', attemptId))
  if (!aSnap.exists()) throw new Error('not_found')
  const attempt = { id: aSnap.id, ...aSnap.data() }
  // Remediation content is stage-gated; a completed/locked stage must not
  // trigger a direct protected-document read from this results screen.
  let quiz = null
  if (!attempt.remediation_stage && !attempt.remediation_context?.stage) {
    const qSnap = await getDoc(doc(db, 'quizzes', attempt.quiz_id))
    quiz = qSnap.exists() ? { id: qSnap.id, ...qSnap.data() } : null
  }

  /* How many attempts this student has *finished*, for the "release after
     their last attempt" rule.

     Counted rather than read off attempt_number: that field is assigned at
     start time and a deleted attempt would leave a gap, releasing the results
     a try early. Finished only, because an attempt they are still sitting is
     not one they have used -- counting it would show them the answer key while
     the retake was open in another tab, which is the exact leak this setting
     exists to close. */
  let attemptCount = attempt.attempt_number ?? 1
  try {
    const priorSnap = await getDocs(
      query(
        collection(db, 'quiz_attempts'),
        where('quiz_id', '==', attempt.quiz_id),
        where('student_id', '==', attempt.student_id),
      ),
    )
    const finished = finishedAttempts(priorSnap.docs.map((d) => ({ id: d.id, ...d.data() })))
    attemptCount = Math.max(finished.length, attemptCount)
  } catch {
    /* Fall back to attempt_number. Failing the page over a count that only
       affects when results unlock would be the worse trade. */
  }
  /* Group 7 (audit F-06): the correct answers are no longer in the quiz
     document -- they are in `quiz_keys/{quizId}`, which no student rule grants.
     The server hands them over for a finished attempt, and only once this
     quiz's own release rule allows it (app/services/quiz_feedback.py, the
     same rule feedbackVisibility() renders below -- this is the first time it
     is actually ENFORCED rather than merely obeyed by the client).

     Best-effort: a quiz the migration has not reached still carries its keys
     inline, so correctAnswerText(q) below is the fallback and this page is
     never blocked on the request. */
  let correctAnswers = {}
  try {
    const review = await api(`/api/quiz_attempts/${attemptId}/review`)
    correctAnswers = review?.correct_answers ?? {}
    if (!quiz && review?.quiz) quiz = review.quiz
  } catch {
    /* Left empty; the per-question fallback covers legacy quizzes. */
  }

  return { attempt, quiz, attemptCount, correctAnswers }
}

/* T-263: generated on tap, never on load -- owner's cost decision. A null
   explanation (the model disagreed with the teacher's key, the daily limit is
   spent, AI is off) leaves the plain line above it standing, and nothing else. */
function ExplainAnswer({ attemptId, questionId, studentText }) {
  const [status, setStatus] = useState('idle')
  const [ex, setEx] = useState(null)
  async function explain() {
    setStatus('loading')
    try {
      const res = await api(`/api/quiz_attempts/${attemptId}/explain`, { method: 'POST', body: { question_id: questionId } })
      setEx(res?.explanation ?? null)
      setStatus(res?.explanation ? 'done' : 'none')
    } catch {
      setStatus('none')
    }
  }
  if (status === 'none') return null
  if (status !== 'done') {
    return (
      <button type="button" onClick={explain} disabled={status === 'loading'}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 10, padding: '7px 12px', fontSize: 12.5, fontWeight: 700, color: navy, background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 9, cursor: status === 'loading' ? 'wait' : 'pointer' }}>
        <Sparkles className="h-3.5 w-3.5" />{status === 'loading' ? 'Explaining…' : 'Explain my answer'}
      </button>
    )
  }
  return <ExplanationView ex={ex} studentText={studentText} />
}

export function ExplanationView({ ex, studentText }) {
  return (
    <div style={{ display: 'grid', gap: 8, marginTop: 10, fontSize: 13, color: muted, lineHeight: 1.55 }}>
      <strong style={{ color: ink }}>AI explanation</strong>
      <p style={{ margin: 0 }}><strong style={{ color: ink }}>Why “{studentText}” is wrong:</strong> {ex.why_yours_is_wrong}</p>
      <p style={{ margin: 0 }}><strong style={{ color: ink }}>Why the answer is right:</strong> {ex.why_correct_is_right}</p>
      <p style={{ margin: 0 }}><strong style={{ color: ink }}>The idea:</strong> {ex.concept}</p>
      <p style={{ margin: 0 }}><strong style={{ color: ink }}>Remember:</strong> {ex.takeaway}</p>
    </div>
  )
}

function ResultIcon({ state }) {
  if (state === 'correct') return <span style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(31,138,91,0.12)', color: green, display: 'grid', placeItems: 'center', flexShrink: 0 }}><Check className="h-4 w-4" /></span>
  if (state === 'pending') return <span style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(63,169,245,0.12)', color: blueText, display: 'grid', placeItems: 'center', flexShrink: 0 }}><Clock className="h-4 w-4" /></span>
  if (state === 'partial') return <span aria-label="Partially correct" style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(245,197,24,0.16)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><span style={{ width: 11, height: 2, background: goldDeep, boxShadow: '0 3px 0 rgba(159,106,0,0.45)' }} /></span>
  if (state === 'no-answer') return <span aria-label="No answer" style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(14,42,92,0.08)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><span style={{ width: 8, height: 8, border: `1.5px solid ${muted}`, borderRadius: '50%' }} /></span>
  return <span style={{ width: 26, height: 26, borderRadius: '50%', background: 'rgba(192,57,43,0.10)', color: red, display: 'grid', placeItems: 'center', flexShrink: 0 }}><X className="h-4 w-4" /></span>
}

export default function QuizFeedback() {
  const { attemptId } = useParams()
  const { profile } = useAuth()
  const [questionFilter, setQuestionFilter] = useState('All questions')
  const { data, isLoading, isError } = useQuery({
    queryKey: ['quiz-feedback', attemptId],
    queryFn: () => loadFeedback(attemptId),
    retry: false,
  })

  if (isLoading) return <p style={{ color: faint }}>Loading results…</p>
  if (isError || !data?.quiz) {
    return (
      <div style={{ maxWidth: 560, margin: '0 auto', background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 18, padding: 44, textAlign: 'center' }}>
        <h2 style={{ ...serif, fontSize: 22, color: ink, margin: '0 0 8px' }}>Result Not Found</h2>
        <Link to="/student" style={{ fontSize: 13, fontWeight: 700, color: navy }}>← Back to dashboard</Link>
      </div>
    )
  }

  const { attempt, quiz, attemptCount } = data
  // Ownership guard (security rules also enforce this server-side).
  if (attempt.student_id !== profile.id) {
    return (
      <div style={{ maxWidth: 560, margin: '0 auto', background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 18, padding: 44, textAlign: 'center' }}>
        <h2 style={{ ...serif, fontSize: 22, color: ink, margin: '0 0 8px' }}>Not Available</h2>
        <p style={{ fontSize: 14, color: muted, margin: 0 }}>This result belongs to another student.</p>
      </div>
    )
  }

  // Results set to open when the quiz closes open on this class's deadline.
  const visible = feedbackVisibility({ quiz: quizForClass(quiz, attempt.class_id), attemptCount })
  const pct = Math.round((attempt.score_ratio ?? 0) * 100)
  const pending = attempt.has_essays_pending
  const passed = pct >= 75
  const descriptor = pending ? 'Awaiting essay review' : passed ? 'Passed' : 'Need Remediation'
  const accent = pending ? blueText : passed ? green : red
  const byId = Object.fromEntries((attempt.per_question ?? []).map((p) => [p.id, p]))
  const reviewQuestions = questionsOfAttempt(quiz, attempt).map((question, index) => ({
    question,
    index,
    status: attemptQuestionStatus(question, byId[question.id], attempt.answers?.[question.id]),
  }))
  const visibleQuestions = filterAttemptReviewQuestions(reviewQuestions, questionFilter)

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <Link
        to={`/student/classes/${attempt.class_id}`}
        className="inline-flex items-center gap-1 rounded transition hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0E2A5C]/40"
        style={{ fontSize: 13, fontWeight: 600, color: '#0E2A5C', textDecoration: 'none', marginBottom: 14 }}
      >
        <ChevronLeft className="h-4 w-4" strokeWidth={2.25} />
        Back to Class
      </Link>

      {/* Score summary */}
      <div style={{ background: 'linear-gradient(135deg, #0E2A5C, #061840)', borderRadius: 20, padding: 'clamp(22px, 4vw, 32px)', color: '#FAFAF6', position: 'relative', overflow: 'hidden' }}>
        <div aria-hidden="true" style={{ position: 'absolute', top: -60, right: -40, width: 180, height: 180, border: '1px solid rgba(245,197,24,0.14)', borderRadius: '50%' }} />
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between" style={{ position: 'relative' }}>
          <div>
            <div style={{ fontSize: 12.5, color: 'rgba(250,250,246,0.6)', letterSpacing: '0.05em', textTransform: 'uppercase' }}>{quiz.title}</div>
            {visible.showScore ? (
              <>
                <div className="flex items-baseline gap-2" style={{ marginTop: 8 }}>
                  <span style={{ ...serif, fontSize: 52, lineHeight: 1 }}>{attempt.total_score}</span>
                  <span style={{ fontSize: 20, color: 'rgba(250,250,246,0.7)' }}>/ {attempt.total_possible}</span>
                </div>
                <div style={{ fontSize: 14, color: 'rgba(250,250,246,0.82)', marginTop: 4 }}>{pct}% score</div>
              </>
            ) : (
              <>
                <div style={{ ...serif, fontSize: 40, lineHeight: 1.1, marginTop: 8 }}>Answers Submitted</div>
                <div style={{ fontSize: 14, color: 'rgba(250,250,246,0.82)', marginTop: 6, maxWidth: 420 }}>{visible.waitingOn}</div>
              </>
            )}
          </div>
          {visible.showScore && (
            <div style={{ textAlign: 'center' }}>
              <span style={{ display: 'inline-block', padding: '8px 18px', fontSize: 14, fontWeight: 800, borderRadius: 999, color: navy, background: accent === green ? gold : '#FFFFFF', border: `2px solid ${accent}` }}>
                {descriptor}
              </span>
            </div>
          )}
        </div>
      </div>

      {pending && visible.showScore && (
        <div style={{ display: 'flex', gap: 10, background: 'rgba(63,169,245,0.1)', border: '1px solid rgba(63,169,245,0.4)', borderRadius: 12, padding: '12px 16px', marginTop: 16 }}>
          <Clock className="h-4 w-4" style={{ color: blueText, flexShrink: 0, marginTop: 2 }} />
          <p style={{ fontSize: 13.5, color: muted, margin: 0 }}>
            Your objective answers are graded automatically. Essay questions are awaiting your teacher's review — your final score may rise once they're marked.
          </p>
        </div>
      )}

      {/* A released score with no item detail still needs to say so, or the
          page reads as broken rather than as deliberately withheld. */}
      {visible.showScore && !visible.showItems && (
        <p style={{ fontSize: 13.5, color: muted, background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 12, padding: '14px 16px', marginTop: 16 }}>
          Your teacher is releasing the score for this quiz, not the per-question breakdown.
        </p>
      )}

      {/* Question breakdown */}
      {visible.showItems && (
      <>
      <h2 style={{ ...serif, fontSize: 22, color: ink, margin: '26px 0 14px' }}>Question Breakdown</h2>
      <nav aria-label="Question navigation" className="flex flex-wrap gap-1.5" style={{ marginBottom: 10 }}>
        {reviewQuestions.map(({ question, index }) => <a key={question.id} href={`#student-review-question-${question.id}`} style={{ color: blueText, fontSize: 12, padding: '4px 7px', textDecoration: 'underline' }}>Q{index + 1}</a>)}
      </nav>
      <label style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, color: ink, fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
        Filter questions{' '}
        <select aria-label="Filter review questions by status" value={questionFilter} onChange={(event) => setQuestionFilter(event.target.value)} style={{ minHeight: 40, padding: '7px 10px', border: `1px solid ${line}`, borderRadius: 8, background: '#FFFFFF', color: ink }}>
          <option>All questions</option>
          {[...new Set(reviewQuestions.map((entry) => entry.status))].map((status) => <option key={status}>{status}</option>)}
        </select>
      </label>
      <div className="flex flex-col gap-3">
        {visibleQuestions.map(({ question: q, index: i, status: displayStatus }) => {
          const pq = byId[q.id] ?? {}
          // The server's answer wins; correctAnswerText(q) only answers for a
          // legacy quiz whose keys are still in the document it came from.
          const correctText = data.correctAnswers?.[q.id] ?? correctAnswerText(q)
          const state = displayStatus === 'Pending Manual Grading' ? 'pending' : displayStatus === 'Correct' ? 'correct' : 'incorrect'
          const iconState = displayStatus === 'Pending Manual Grading' ? 'pending' : displayStatus === 'Correct' ? 'correct' : displayStatus === 'Partially Correct' ? 'partial' : displayStatus === 'No Answer' ? 'no-answer' : 'incorrect'
          const studentText = studentAnswerText(q, attempt.answers?.[q.id])
          // The AI rationale restates the correct answer in prose, so it is
          // gated on its own switch rather than riding on showCorrectAnswers.
          const showExplanation = visible.showRationale && (state === 'pending' || (state === 'incorrect' && displayStatus !== 'No Answer'))
          const responseColor = displayStatus === 'Correct' ? green : displayStatus === 'Pending Manual Grading' ? ink : displayStatus === 'Partially Correct' ? goldDeep : displayStatus === 'No Answer' ? muted : red
          return (
            <div id={`student-review-question-${q.id}`} key={q.id} style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 14, padding: 'clamp(14px, 3vw, 20px)', minWidth: 0, scrollMarginTop: 16 }}>
              <div className="flex items-start gap-3">
                <ResultIcon state={iconState} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="flex items-start justify-between gap-3">
                    <p style={{ fontSize: 15, fontWeight: 600, color: ink, margin: 0, lineHeight: 1.5 }}>
                      <span style={{ ...mono, color: faint, fontWeight: 700, marginRight: 6 }}>Q{i + 1}</span><span style={{ overflowWrap: 'anywhere' }}>{q.text}</span>
                    </p>
                    <span style={{ ...mono, fontSize: 12.5, fontWeight: 700, color: state === 'correct' ? green : muted, flexShrink: 0, whiteSpace: 'nowrap' }}>
                      {pq.earned ?? 0}/{pq.possible ?? q.points} pts
                    </span>
                  </div>

                  <div style={{ marginTop: 10, fontSize: 13.5 }}>
                    <p style={{ margin: '0 0 6px', fontSize: 12, fontWeight: 700, color: displayStatus === 'Pending Manual Grading' ? blueText : responseColor }}>{displayStatus}</p>
                    <div style={{ color: muted }}>
                      <span style={{ fontWeight: 700, color: ink }}>Your answer:</span>{' '}
                      <span style={{ color: responseColor }}>{q.qtype === 'matching' ? 'Pair responses are listed below.' : studentText}</span>
                    </div>
                    {q.qtype === 'matching' && <div aria-label="Your matching answers" style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                      {matchingAnswerRows(q, attempt.answers?.[q.id]).map((pair, pairIndex) => <div key={`${q.id}-pair-${pairIndex}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(75px, .7fr) minmax(0, 1fr)', gap: 8, padding: '7px 9px', borderRadius: 7, background: 'rgba(14,42,92,0.035)', overflowWrap: 'anywhere' }}><strong style={{ color: ink }}>{pair.left}</strong><span>{pair.given || 'No answer'}</span></div>)}
                    </div>}
                    {visible.showCorrectAnswers && state !== 'correct' && q.qtype !== 'essay' && (
                      <div style={{ color: muted, marginTop: 4 }}>
                        <span style={{ fontWeight: 700, color: ink }}>Correct answer:</span>{' '}
                        <span style={{ color: green }}>{correctText}</span>
                      </div>
                    )}
                  </div>

                  {showExplanation && (
                    <div style={{ display: 'flex', gap: 9, background: 'rgba(63,169,245,0.07)', border: '1px solid rgba(63,169,245,0.28)', borderRadius: 11, padding: '11px 13px', marginTop: 12 }}>
                      <span style={{ color: blueText, flexShrink: 0, marginTop: 1 }}><Sparkles className="h-4 w-4" /></span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: 13, color: muted, lineHeight: 1.55, margin: 0 }}>
                        {q.qtype === 'essay'
                          ? (q.rubric ? <><strong style={{ color: ink }}>What we look for:</strong> {q.rubric}</> : 'Your teacher will review and score this response.')
                          : q.explanation
                            ? <><strong style={{ color: ink }}>Quiz explanation:</strong> {q.explanation}</>
                            : <><strong style={{ color: ink }}>Review suggestion:</strong> The correct answer is “{correctText}”. Revisit this topic in your class materials.</>}
                      </p>
                      {state === 'incorrect' && q.qtype !== 'essay' && !q.explanation && (
                        <ExplainAnswer attemptId={attemptId} questionId={q.id} studentText={studentText} />
                      )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {visibleQuestions.length === 0 && <p role="status" style={{ color: muted, fontSize: 13 }}>No questions match this status.</p>}
      </>
      )}

      {/* Gated on the score, not on the items: "you need remediation" states
          the result in words, so showing it beside a withheld score would
          hand over exactly what was being withheld. */}
      {visible.showScore && !passed && !pending && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'rgba(245,197,24,0.14)', border: '1px solid rgba(245,197,24,0.5)', borderRadius: 14, padding: '14px 18px', marginTop: 18 }}>
          <span style={{ width: 36, height: 36, borderRadius: 10, background: '#FFFFFF', color: goldDeep, display: 'grid', placeItems: 'center', flexShrink: 0 }}><Sparkles className="h-5 w-5" /></span>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>Want to close the gaps?</div>
            <div style={{ fontSize: 13, color: muted, marginTop: 1 }}>Check your Remediation feed for a custom review guide.</div>
          </div>
          <Link to="/student/remediation" style={{ padding: '9px 15px', fontSize: 13, fontWeight: 700, color: navy, background: gold, borderRadius: 10, textDecoration: 'none', flexShrink: 0 }}>Open</Link>
        </div>
      )}
    </div>
  )
}
