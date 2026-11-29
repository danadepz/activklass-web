import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { collection, getDocs, query, where, documentId } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { loadSyllabus } from '@/lib/studentData'
import { useAuth } from '@/context/useAuth'
import Markdown from '@/components/Markdown'
import { TrendingUp, ArrowRight, BookOpen, Check, X } from '@/components/icons'
import { navy, ink, goldDeep, muted, faint, green, line, serif, mono } from '@/theme'
import { attemptsAllowedFor, finishedAttempts, openAttempt } from '@/lib/quizAttempts'
import {
  BUCKETS,
  RESOURCE_META,
  assignedToStudent,
  findTopic,
  masteryOf,
  quizTotalPoints,
  remediationQuizzes,
  resourceState,
  topicHref,
  topicLocation,
} from './scaffolding'
import { SkeletonList } from '@/components/ui/Skeleton'
import { useDialogBehavior } from '@/components/ui/useDialogBehavior'
import { api } from '@/lib/api'

/**
 * Scaffolded Learning, student side.
 *
 * Each remediation is one weak topic, and carries the two modules that act on
 * it: Take Test Mastery (sit the quiz linked to the topic; the result moves the
 * mastery figure) and Review Materials (the resources the teacher attached to
 * that topic in the syllabus).
 *
 * What a card can show is exactly what the publish path writes onto each
 * student's copy — see assignmentFrom() in features/classes/remediation.js:
 * topic, title, guidance, recommended_quiz_id, class_id. This page used to
 * read study_guide_markdown / practice_items / recommended_materials /
 * weakness_description, which nothing on the web or in /api/remediate has
 * ever written, so the teacher's guidance never reached the student and every
 * card was a heading over two empty modules.
 */
async function loadScaffolding(studentId) {
  const remSnap = await getDocs(query(collection(db, 'remediations'), where('student_id', '==', studentId)))
  const remediations = remSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.created_at?.seconds ?? 0) - (a.created_at?.seconds ?? 0))

  const classIds = [...new Set(remediations.map((r) => r.class_id).filter(Boolean))]

  // Class labels in batched reads (enrolled classes are readable). Tolerant
  // like every other read below: a remediation can outlive its class (deleted,
  // or unreadable under current rules), and one bad chunk must cost only its
  // labels -- not the whole page. This exact query throwing is what made the
  // dashboard say "1 review guide waiting" while this page showed none.
  const labels = {}
  for (let i = 0; i < classIds.length; i += 30) {
    const chunk = classIds.slice(i, i + 30)
    const cSnap = await getDocs(query(collection(db, 'classes'), where(documentId(), 'in', chunk))).catch(() => null)
    cSnap?.forEach((d) => {
      const c = d.data()
      labels[d.id] = c.subject_code || c.subject || c.section || 'Class'
    })
  }

  /* Every read is individually tolerant: a class whose syllabus or quizzes are
     unreadable should cost that one card its extras, not blank the page. */
  const [syllabi, quizSnaps, attemptsSnap] = await Promise.all([
    Promise.all(classIds.map((id) => loadSyllabus(id).catch(() => null))),
    Promise.all(
      classIds.map((id) =>
        getDocs(query(collection(db, 'quizzes'), where('class_ids', 'array-contains', id))).catch(() => null),
      ),
    ),
    getDocs(query(collection(db, 'quiz_attempts'), where('student_id', '==', studentId))).catch(() => null),
  ])

  const syllabusByClass = {}
  const quizzesByClass = {}
  classIds.forEach((id, i) => {
    syllabusByClass[id] = syllabi[i] ?? null
    // Students never see drafts, and only quizzes actually assigned to them.
    quizzesByClass[id] = (quizSnaps[i]?.docs ?? [])
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((q) => (q.status === 'published' || q.status === 'closed') && assignedToStudent(q, studentId))
  })

  const attemptsByQuiz = {}
  ;(attemptsSnap?.docs ?? []).forEach((d) => {
    const a = { id: d.id, ...d.data() }
    ;(attemptsByQuiz[a.quiz_id] ??= []).push(a)
  })
  for (const list of Object.values(attemptsByQuiz)) {
    list.sort((a, b) => (b.submitted_at?.seconds ?? 0) - (a.submitted_at?.seconds ?? 0))
  }

  const stageProgressByAssignment = {}
  await Promise.all(remediations.filter((row) => row.progression_version === 1).map(async (row) => {
    try {
      const progress = await api(`/api/remediations/${encodeURIComponent(row.id)}/progress`, { method: 'POST', body: {} })
      stageProgressByAssignment[row.id] = progress
      const stageQuizIds = {
        guided_practice: row.guided_practice_quiz_id,
        independent_practice: row.independent_practice_quiz_id,
        reassessment: row.recommended_quiz_id,
      }
      const quizId = stageQuizIds[progress.current_stage]
      if (quizId && ['guided_practice', 'independent_practice', 'reassessment'].includes(progress.current_stage)) {
        const response = await api('/api/remediations/assessment-content', {
          method: 'POST', body: { assignment_id: row.id, stage: progress.current_stage, quiz_id: quizId, class_id: row.class_id },
        })
        quizzesByClass[row.class_id] = [...(quizzesByClass[row.class_id] ?? []).filter((quiz) => quiz.id !== quizId), {
          ...response.quiz, _protectedRemediationAssessment: true, assigned_to: [studentId],
        }]
      }
    } catch {
      stageProgressByAssignment[row.id] = { error: true }
    }
  }))

  // Legacy single-quiz assignments use the same protected storage but do not
  // participate in five-stage progression. Retrieval remains assignment-bound.
  await Promise.all(remediations.filter((row) => !row.progression_version && row.recommended_quiz_id).map(async (row) => {
    try {
      const response = await api('/api/remediations/assessment-content', {
        method: 'POST', body: { assignment_id: row.id, stage: 'legacy', quiz_id: row.recommended_quiz_id, class_id: row.class_id },
      })
      quizzesByClass[row.class_id] = [...(quizzesByClass[row.class_id] ?? []).filter((quiz) => quiz.id !== row.recommended_quiz_id), {
        ...response.quiz, _protectedRemediationAssessment: true, assigned_to: [studentId],
      }]
    } catch { /* Unpublished/legacy historical rows remain handled by their existing page state. */ }
  }))

  return {
    remediations: remediations.map((r) => ({ ...r, class_label: labels[r.class_id] ?? null })),
    syllabusByClass,
    quizzesByClass,
    attemptsByQuiz,
    stageProgressByAssignment,
  }
}

function SectionLabel({ children }) {
  return (
    <div style={{ fontSize: 11, fontWeight: 700, color: faint, letterSpacing: '0.07em', textTransform: 'uppercase', marginBottom: 10 }}>
      {children}
    </div>
  )
}

/* ─────────────────────── Take Test Mastery ─────────────────────── */

/**
 * The quiz(zes) wired to this topic, plus what the student's result has done to
 * their mastery of it. Nothing here writes: mastery is recomputed from attempts,
 * so finishing a quiz is what moves the number.
 */
function TakeTestMastery({ r, quizzes, attemptsByQuiz, studentId }) {
  const linked = remediationQuizzes(r, quizzes)
  const mastery = masteryOf(linked, attemptsByQuiz)
  const bucket = BUCKETS[mastery.bucket]

  if (linked.length === 0) {
    return (
      <p style={{ fontSize: 13, color: muted, lineHeight: 1.55, border: `1px dashed ${line}`, borderRadius: 12, padding: '14px 16px', margin: 0 }}>
        {r.topic_id
          ? 'No mastery test has been published for this topic yet. Work through the materials above — your teacher may publish one to check your progress.'
          : 'This review guide isn’t linked to a module topic, and no mastery test has been attached to it yet.'}
      </p>
    )
  }

  return (
    <>
      <div
        className="flex flex-wrap items-center gap-3"
        style={{ background: 'rgba(14,42,92,0.025)', border: `1px solid ${line}`, borderRadius: 12, padding: '13px 15px', marginBottom: 12 }}
      >
        <span
          style={{
            display: 'inline-flex', alignItems: 'center', flexShrink: 0,
            fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '4px 12px',
            color: bucket.fg, background: bucket.bg, border: `1px solid ${bucket.border}`,
          }}
        >
          {mastery.pct == null ? bucket.label : `${bucket.label} · ${mastery.pct}%`}
        </span>
        <span style={{ flex: '1 1 200px', minWidth: 0, fontSize: 12.5, color: muted, lineHeight: 1.5 }}>
          {mastery.pct == null
            ? 'You have not been scored on this topic yet. Your first result sets your mastery.'
            : `Your best of ${mastery.attempts} scored attempt${mastery.attempts === 1 ? '' : 's'}. A higher score replaces it.`}
        </span>
      </div>

      {mastery.pct != null && (
        <div style={{ height: 8, borderRadius: 999, background: 'rgba(14,42,92,0.07)', overflow: 'hidden', marginBottom: 14 }}>
          <div style={{ height: '100%', width: `${Math.min(100, mastery.pct)}%`, background: bucket.fg, borderRadius: 999, transition: 'width 0.6s' }} />
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        {mastery.quizzes.map((quiz) => {
          const attempts = attemptsByQuiz[quiz.id] ?? []
          // An open attempt is not a used one. Counting it showed "1 of 1
          // used" and no button to the student who was still sitting it.
          // Same rule as the class page's Topics tab and lib/quizAttempts.
          const finished = finishedAttempts(attempts)
          const live = openAttempt(attempts)
          const allowed = attemptsAllowedFor(quiz, studentId)
          const used = finished.length
          const total = quizTotalPoints(quiz)
          const scored = finished.map((a) => a.total_score).filter((v) => v != null)
          const best = scored.length ? Math.max(...scored) : null
          const canTake = quiz.status === 'published' && (live || used < allowed)
          const latest = finished[finished.length - 1] ?? null

          return (
            <div
              key={quiz.id}
              className="flex flex-wrap items-center justify-between gap-3"
              style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 12, padding: '13px 15px' }}
            >
              <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>{quiz.title}</div>
                <div style={{ fontSize: 12.5, color: faint, marginTop: 2 }}>
                  {live
                    ? 'In progress — carry on where you left off'
                    : best == null
                      ? `${total} point${total === 1 ? '' : 's'} · not taken`
                      : Number.isFinite(allowed)
                        ? `Best ${best}/${total} · ${used} of ${allowed} attempt${allowed === 1 ? '' : 's'} used`
                        : `Best ${best}/${total} · ${used} attempt${used === 1 ? '' : 's'} so far, unlimited until it closes`}
                </div>
              </div>

              {canTake ? (
                <Link
                  to={`/student/classes/${r.class_id}/quizzes/${quiz.id}`}
                  className="transition hover:brightness-110"
                  style={{ flexShrink: 0, padding: '9px 16px', fontSize: 13, fontWeight: 700, color: '#FAFAF6', background: navy, borderRadius: 10, textDecoration: 'none' }}
                >
                  {live ? 'Resume' : used > 0 ? 'Retake' : 'Take test'}
                </Link>
              ) : latest ? (
                <Link
                  to={`/student/quizzes/${latest.id}/result`}
                  className="transition hover:brightness-105"
                  style={{ flexShrink: 0, padding: '9px 16px', fontSize: 13, fontWeight: 700, color: navy, background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.16)', borderRadius: 10, textDecoration: 'none' }}
                >
                  View Result
                </Link>
              ) : (
                <span style={{ flexShrink: 0, fontSize: 12.5, color: faint }}>Closed</span>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

/* ─────────────────────── Review Materials ─────────────────────── */

/** One resource row. Unavailable ones say why instead of offering a dead link. */
function ResourceRow({ res, onOpenNote }) {
  const meta = RESOURCE_META[res.resource_type] ?? RESOURCE_META.file
  const state = resourceState(res)

  if (!state.available) {
    return (
      <div
        className="flex items-start gap-3"
        style={{ border: `1px dashed ${line}`, borderRadius: 12, padding: '13px 15px', background: 'rgba(14,42,92,0.015)' }}
      >
        <span style={{ width: 36, height: 36, borderRadius: 9, background: '#FFFFFF', border: `1px solid ${line}`, display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 17, opacity: 0.45 }}>
          {meta.icon}
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 10.5, fontWeight: 700, color: faint, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
            {meta.label} · unavailable
          </div>
          <div style={{ fontSize: 14, fontWeight: 700, color: muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={res.title}>
            {res.title}
          </div>
          <div style={{ fontSize: 11.5, color: faint, marginTop: 3, lineHeight: 1.45 }}>{state.reason}</div>
        </div>
      </div>
    )
  }

  const inner = (
    <>
      <span style={{ width: 36, height: 36, borderRadius: 9, background: 'rgba(63,169,245,0.12)', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 17 }}>
        {meta.icon}
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: faint, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          {meta.label}
        </span>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {res.title}
        </span>
      </span>
      <ArrowRight className="h-4 w-4 shrink-0" style={{ color: '#CBD5E1' }} />
    </>
  )

  const shell = {
    display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left',
    background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 12, padding: '13px 15px',
    textDecoration: 'none', cursor: 'pointer',
  }

  if (res.resource_type === 'rich_text') {
    return (
      <button type="button" className="ak-card-hov" style={shell} onClick={() => onOpenNote(res)}>
        {inner}
      </button>
    )
  }

  return (
    <a href={res.url} target="_blank" rel="noopener noreferrer" className="ak-card-hov" style={shell}>
      {inner}
    </a>
  )
}

function ReviewMaterials({ syllabus, topicId, onOpenNote }) {
  const found = findTopic(syllabus, topicId)
  const resources = found?.topic?.resources ?? []

  if (!found) {
    return (
      <p style={{ fontSize: 13, color: muted, lineHeight: 1.55, border: `1px dashed ${line}`, borderRadius: 12, padding: '14px 16px', margin: 0 }}>
        {syllabus
          ? 'This topic is no longer in the published modules, so its materials cannot be shown.'
          : 'The modules for this class have not been published yet.'}
      </p>
    )
  }

  if (resources.length === 0) {
    return (
      <p style={{ fontSize: 13, color: muted, lineHeight: 1.55, border: `1px dashed ${line}`, borderRadius: 12, padding: '14px 16px', margin: 0 }}>
        Your teacher hasn&apos;t attached any materials to <strong style={{ color: ink }}>{found.topic.title}</strong> yet.
      </p>
    )
  }

  return (
    <>
      {(found.topic.learning_objectives ?? found.topic.objectives ?? []).length > 0 && (
        <ul style={{ margin: '0 0 12px', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {(found.topic.learning_objectives ?? found.topic.objectives).map((o, oi) => (
            <li key={oi} style={{ display: 'flex', gap: 7, fontSize: 12.5, color: muted }}>
              <Check className="h-3.5 w-3.5" style={{ color: green, flexShrink: 0, marginTop: 2 }} />
              {o}
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {resources.map((res, i) => (
          <ResourceRow key={res.id ?? res._key ?? i} res={res} onOpenNote={onOpenNote} />
        ))}
      </div>
    </>
  )
}

/* ─────────────────────── Where this fits ─────────────────────── */

/**
 * The scaffold's place in the teacher's modules, and a way back to it.
 *
 * A remediation is one weak topic lifted out of the syllabus. On its own the
 * card shows the topic's materials, but not what it is part of — a student who
 * wants to read around the topic had nowhere to go. This names the module and
 * the sub-module the topic belongs to, in the numbering the Modules tab uses,
 * and links to that sub-module on the class page.
 */
function WhereThisFits({ r, syllabus }) {
  const loc = topicLocation(syllabus, r.topic_id)

  if (!loc) {
    return (
      <p style={{ fontSize: 13, color: muted, lineHeight: 1.55, border: `1px dashed ${line}`, borderRadius: 12, padding: '12px 16px', margin: 0 }}>
        {!r.topic_id
          ? 'This review guide is not linked to a module in your class.'
          : syllabus
            ? 'The module this topic came from is not in the published modules right now.'
            : 'The modules for this class have not been published yet.'}
      </p>
    )
  }

  const crumb = { fontSize: 10.5, fontWeight: 700, color: faint, letterSpacing: '0.06em', textTransform: 'uppercase', display: 'block' }
  const name = { fontSize: 14, fontWeight: 700, color: ink, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

  return (
    <div
      className="flex flex-wrap items-center gap-3"
      style={{ background: 'rgba(63,169,245,0.07)', border: '1px solid rgba(63,169,245,0.35)', borderRadius: 12, padding: '13px 15px' }}
    >
      <span style={{ width: 36, height: 36, borderRadius: 9, background: '#FFFFFF', border: `1px solid ${line}`, display: 'grid', placeItems: 'center', flexShrink: 0, color: navy }}>
        <BookOpen className="h-4 w-4" />
      </span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1" style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ minWidth: 0, maxWidth: '100%' }}>
          <span style={crumb}>{loc.moduleLabel}</span>
          <span style={name} title={loc.moduleTitle}>{loc.moduleTitle}</span>
        </div>
        <span aria-hidden="true" style={{ color: faint, fontSize: 16, lineHeight: 1 }}>›</span>
        <div style={{ minWidth: 0, maxWidth: '100%' }}>
          <span style={crumb}>{loc.topicLabel}</span>
          <span style={name} title={loc.topicTitle}>{loc.topicTitle}</span>
        </div>
      </div>
      <Link
        to={topicHref(r.class_id, r.topic_id)}
        className="transition hover:brightness-105"
        style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', fontSize: 13, fontWeight: 700, color: navy, background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.16)', borderRadius: 10, textDecoration: 'none' }}
      >
        Read more in Modules <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    </div>
  )
}

const PROGRESSIVE_STAGE_LABELS = {
  concept_review: 'Concept Review',
  worked_example: 'Worked Example',
  guided_practice: 'Guided Practice',
  independent_practice: 'Independent Practice',
  reassessment: 'Reassessment',
}

function ProgressiveStages({ assignment, progress, quizzes, attemptsByQuiz, studentId, onProgressChanged }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  if (!progress || progress.error) {
    return <p role="status" style={{ fontSize: 13, color: muted }}>Your stage progress could not be loaded. Refresh this page or ask your teacher for help.</p>
  }

  const current = progress.current_stage
  const currentIsAssessment = ['guided_practice', 'independent_practice', 'reassessment'].includes(current)
  const quizField = current === 'guided_practice'
    ? 'guided_practice_quiz_id'
    : current === 'independent_practice'
      ? 'independent_practice_quiz_id'
      : current === 'reassessment' ? 'recommended_quiz_id' : null
  const quizId = quizField ? assignment[quizField] : null
  const quiz = quizzes.find((row) => row.id === quizId)
  const attempts = quizId ? (attemptsByQuiz[quizId] ?? []).filter((attempt) =>
    attempt.remediation_context?.assignment_id === assignment.id
      && attempt.remediation_context?.stage === current,
  ) : []
  const finalized = attempts.filter((attempt) => attempt.status === 'graded' && !attempt.has_essays_pending && Number(attempt.total_possible) > 0)
  const latest = [...attempts].sort((a, b) => (b.submitted_at?.seconds ?? 0) - (a.submitted_at?.seconds ?? 0))[0]
  const latestPercent = latest?.status === 'graded' && !latest.has_essays_pending && Number(latest.total_possible) > 0
    ? Math.round((Number(latest.total_score) / Number(latest.total_possible)) * 100)
    : null
  const live = openAttempt(attempts)
  const allowed = quiz ? attemptsAllowedFor(quiz, studentId) : 0
  const used = quiz ? finishedAttempts(attempts).length : 0
  const canTake = quiz?.status === 'published' && (live || used < allowed)

  async function acknowledge() {
    setBusy(true)
    setError(null)
    try {
      await api(`/api/remediations/${encodeURIComponent(assignment.id)}/acknowledge`, {
        method: 'POST', body: { stage: current },
      })
      await onProgressChanged()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section data-testid="progressive-remediation" aria-label="Learning stage progress">
      <div className="grid gap-2 sm:grid-cols-5" style={{ marginBottom: 18 }}>
        {progress.stages.map((stage, index) => (
          <div key={stage.id} data-stage-status={stage.status} style={{ border: `1px solid ${stage.status === 'current' ? 'rgba(63,169,245,0.55)' : line}`, background: stage.status === 'current' ? 'rgba(63,169,245,0.08)' : '#FFFFFF', borderRadius: 10, padding: '9px 10px' }}>
            <div style={{ fontSize: 10, color: faint, fontWeight: 700 }}>STAGE {index + 1}</div>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: stage.status === 'locked' ? faint : ink, marginTop: 2 }}>{PROGRESSIVE_STAGE_LABELS[stage.id]}</div>
            <div style={{ fontSize: 10.5, color: stage.status === 'complete' ? green : stage.status === 'current' ? navy : faint, marginTop: 2 }}>{stage.status === 'complete' ? 'Complete' : stage.status === 'current' ? 'Current' : 'Locked'}</div>
          </div>
        ))}
      </div>

      {current === 'complete' ? (
        <p role="status" style={{ fontSize: 13, color: green, margin: 0 }}>You completed all five learning stages. Your official grades were not changed by this work.</p>
      ) : (
        <div style={{ border: `1px solid ${line}`, borderRadius: 12, padding: '14px 16px', background: '#FFFFFF' }}>
          <SectionLabel>{PROGRESSIVE_STAGE_LABELS[current]}</SectionLabel>
          {progress.content?.trim()
            ? <div style={{ marginBottom: 12 }}><Markdown text={progress.content} /></div>
            : <p style={{ fontSize: 13, color: muted }}>Your teacher is preparing this stage. Check back later.</p>}

          {current === 'concept_review' || current === 'worked_example' ? (
            <button type="button" onClick={acknowledge} disabled={busy || !progress.content?.trim()} className="rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50" style={{ background: navy }}>
              {busy ? 'Saving…' : 'Mark Stage Complete'}
            </button>
          ) : currentIsAssessment ? (
            <>
              {latest?.status === 'submitted' && <p role="status" style={{ fontSize: 12, color: muted }}>Your work is waiting for teacher grading. It will not count as a pass until finalized.</p>}
              {latestPercent != null && latestPercent < 75 && <p role="status" style={{ fontSize: 12, color: goldDeep }}>Your latest score is {latestPercent}%. A score of at least 75% is needed to continue. Continue this stage and ask your teacher for more attempts when the allowance is used.</p>}
              {quiz?.status !== 'published' && <p role="status" style={{ fontSize: 12, color: muted }}>The assessment is not available yet. Your teacher must review and publish it.</p>}
              {quiz?.status === 'published' && !canTake && <p role="status" style={{ fontSize: 12, color: muted }}>You have used the available attempts for this stage. Ask your teacher for further support or another attempt.</p>}
              {canTake && (
                <Link to={`/student/classes/${assignment.class_id}/quizzes/${quiz.id}`} state={{ remediationContext: { assignment_id: assignment.id, stage: current } }} className="inline-flex rounded-lg px-4 py-2 text-sm font-bold text-white" style={{ background: navy, textDecoration: 'none' }}>
                  {live ? 'Resume Assessment' : finalized.length ? 'Try Again' : 'Start Assessment'}
                </Link>
              )}
            </>
          ) : null}
          {error && <p role="alert" style={{ color: '#A12B20', fontSize: 12, marginBottom: 0 }}>{error}</p>}
        </div>
      )}
    </section>
  )
}

/* ─────────────────────────── card ─────────────────────────── */

function RemediationCard({ r, syllabus, quizzes, attemptsByQuiz, stageProgress, studentId, onOpenNote, onProgressChanged }) {
  return (
    <article style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 18, padding: 'clamp(18px, 3vw, 26px)' }}>
      <div className="flex flex-wrap items-center gap-2" style={{ marginBottom: 10 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: goldDeep, background: 'rgba(245,197,24,0.18)', border: '1px solid rgba(245,197,24,0.5)', borderRadius: 999, padding: '4px 11px' }}>
          <TrendingUp className="h-3.5 w-3.5" /> Remediation
        </span>
        {r.class_label && (
          <span style={{ ...mono, fontSize: 11.5, color: muted, background: 'rgba(14,42,92,0.05)', borderRadius: 999, padding: '4px 10px' }}>{r.class_label}</span>
        )}
      </div>

      <h2 style={{ ...serif, fontSize: 24, color: ink, margin: '0 0 8px', lineHeight: 1.15 }}>
        {r.topic || r.topic_id || 'Review Guide'}
      </h2>

      {/* Where the topic sits in the teacher's modules, with a way back to it
          for a student who wants more than the scaffold. */}
      <section style={{ marginBottom: 20 }}>
        <SectionLabel>Where this fits in your modules</SectionLabel>
        <WhereThisFits r={r} syllabus={syllabus} />
      </section>

      {r.progression_version === 1 ? (
        <ProgressiveStages
          assignment={r}
          progress={stageProgress}
          quizzes={quizzes}
          attemptsByQuiz={attemptsByQuiz}
          studentId={studentId}
          onProgressChanged={onProgressChanged}
        />
      ) : <>
      {/* What the teacher wrote when they published this — the one field on
          the assignment that is theirs, and the reason the card exists. */}
      {r.guidance?.trim() && (
        <section style={{ marginBottom: 20 }}>
          <SectionLabel>From Your Teacher</SectionLabel>
          <div style={{ background: 'rgba(245,197,24,0.07)', border: '1px solid rgba(245,197,24,0.4)', borderRadius: 14, padding: '16px 18px' }}>
            <Markdown text={r.guidance} />
          </div>
        </section>
      )}

      {/* Module: Review Materials — what the teacher attached to this topic. */}
      <section style={{ marginBottom: 20 }}>
        <SectionLabel>Review Materials</SectionLabel>
        <ReviewMaterials syllabus={syllabus} topicId={r.topic_id} onOpenNote={onOpenNote} />
      </section>

      {/* Module: Take Test Mastery — sit the quiz, move the mastery figure. */}
      <section>
        <SectionLabel>Take Test Mastery</SectionLabel>
        <TakeTestMastery r={r} quizzes={quizzes} attemptsByQuiz={attemptsByQuiz} studentId={studentId} />
      </section>
      </>}
    </article>
  )
}

export default function StudentRemediation() {
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [activeNote, setActiveNote] = useState(null)
  const { panelProps: notePanel } =
    useDialogBehavior(() => setActiveNote(null), { open: !!activeNote, label: 'Practice note' })

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['student-scaffolding', profile?.id],
    queryFn: () => loadScaffolding(profile?.id),
    enabled: !!profile?.id,
  })

  const list = data?.remediations ?? []
  const refreshProgress = () => queryClient.invalidateQueries({ queryKey: ['student-scaffolding', profile?.id] })

  return (
    <div style={{ maxWidth: 1040, margin: '0 auto' }}>
      <h1 className="text-[clamp(28px,4vw,38px)]" style={{ ...serif, lineHeight: 1.1, margin: '0 0 4px', color: ink }}>
        Scaffolded Learning
      </h1>
      <p style={{ fontSize: 14, color: muted, margin: '0 0 24px' }}>
        Review guides generated when a learning gap is detected — with the materials for each
        topic and a mastery test to prove you have closed it.
      </p>

      {isLoading ? (
        <SkeletonList count={2} height={220} label="Loading your practice plans" />
      ) : isError ? (
        /* A failed load must never wear the "all caught up" face -- that is
           how a student with a pending review guide was told they had none. */
        <div style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 18, padding: 48, textAlign: 'center' }}>
          <h3 style={{ ...serif, fontSize: 22, margin: '0 0 6px', color: ink }}>Could not load your review guides</h3>
          <p style={{ fontSize: 14, color: muted, margin: '0 0 18px', maxWidth: 420, marginInline: 'auto' }}>
            Something went wrong while fetching your practice plans. Check your connection and try again.
          </p>
          <button
            onClick={() => refetch()}
            style={{ padding: '9px 18px', fontSize: 13, fontWeight: 700, color: '#FAFAF6', background: ink, border: 'none', borderRadius: 9, cursor: 'pointer' }}
          >
            Try Again
          </button>
        </div>
      ) : list.length === 0 ? (
        <div style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 18, padding: 48, textAlign: 'center' }}>
          <div style={{ display: 'inline-grid', placeItems: 'center', width: 52, height: 52, borderRadius: 13, background: 'rgba(31,138,91,0.12)', color: green }}>
            <TrendingUp className="h-6 w-6" />
          </div>
          <h3 style={{ ...serif, fontSize: 22, margin: '16px 0 6px', color: ink }}>You&apos;re all caught up!</h3>
          <p style={{ fontSize: 14, color: muted, margin: 0, maxWidth: 420, marginInline: 'auto' }}>
            No learning gaps have been flagged. When a quiz shows you&apos;re struggling with a topic, a
            custom review guide will appear here.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {list.map((r) => (
            <RemediationCard
              key={r.id}
              r={r}
              syllabus={data.syllabusByClass[r.class_id] ?? null}
              quizzes={data.quizzesByClass[r.class_id] ?? []}
              attemptsByQuiz={data.attemptsByQuiz}
              stageProgress={data.stageProgressByAssignment?.[r.id]}
              studentId={profile.id}
              onOpenNote={setActiveNote}
              onProgressChanged={refreshProgress}
            />
          ))}
        </div>
      )}

      {activeNote && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setActiveNote(null) }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}
        >
          <div {...notePanel} style={{ width: '100%', maxWidth: 600, background: '#FFFFFF', borderRadius: 18, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden' }}>
            <div className="flex items-center justify-between" style={{ padding: '20px 24px 16px', borderBottom: `1px solid ${line}` }}>
              <div className="flex items-center gap-2">
                <span style={{ fontSize: 19 }}>✍️</span>
                <h3 style={{ ...serif, fontSize: 20, color: ink, margin: 0 }}>{activeNote.title}</h3>
              </div>
              <button onClick={() => setActiveNote(null)} aria-label="Close" style={{ width: 30, height: 30, borderRadius: 8, border: 'none', background: 'transparent', color: faint, cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div style={{ padding: 24, maxHeight: '60vh', overflowY: 'auto' }}>
              <Markdown text={activeNote.content_markdown} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
