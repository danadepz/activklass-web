import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { collection, doc, getDoc, getDocs, query, serverTimestamp, where } from 'firebase/firestore'
import { loadQuizWithKey, writeQuizWithKey } from '@/lib/quizAnswerKey'
import { db } from '@/lib/firebase'
import { draftToQuestions, generateQuiz, generateScaffoldMaterials } from '@/lib/ai'
import { curriculumFor, curriculumLabel } from '@/lib/topicCurriculum'
import { confirmedRelatedTopics } from '@/lib/topicRelations'
import { classEducationalContext } from '@/lib/classForm'
import { scaffoldRecipients } from '@/features/classes/scaffoldInitiation'
import { scaffoldMaterialRequest } from '@/features/classes/scaffoldMaterialRequest'
import { fetchUsersByIds } from '@/lib/roster'
import { finishedAttempts } from '@/lib/quizAttempts'
import {
  REMEDIATION_PUBLISHED,
  createRemediationPlan,
  loadRemediationAssessmentDrafts,
  saveRemediationAssessmentDraft,
  deleteRemediationPlan,
  loadClassRemediations,
  newRemediationPlanEditorState,
  publishRemediation,
  unpublishRemediation,
  updateRemediationPlan,
} from '@/features/classes/remediation'
import { remediationAssessmentStems } from '@/features/classes/remediationAssessmentStems'
import { attachReviewedTopicMetadata } from '@/features/classes/assessmentRegenerationInputs'
import { leaveRemediationEditor, remediationGenerationContext, remediationLeaveTarget, runReviewedAssessmentRegeneration } from '@/features/classes/remediationAssessmentWorkflow'
import { enqueueRemediationMaterialSave } from '@/features/classes/remediationMaterialAutosave'
import { runSingleFlight } from '@/features/classes/singleFlight'
import {
  applyRecoveryToAssessment,
  loadRecoveryTargets,
  previewRecovery,
} from '@/features/classes/gradeRecovery'
import {
  remediationEvidenceInstructions,
  remediationPracticeConfig,
  scaffoldMaterialsToGuidance,
  scaffoldMaterialsToStageContent,
  targetedEvidenceSummary,
  targetedRemediationEvidence,
} from '@/features/classes/remediationEvidence'
import { groupRemediationEvidence } from '@/lib/attemptReviewDisplay'
import {
  PASSING,
  RECOVERY_POLICIES,
  CAPPED_REPLACE,
  describeRecoveryResult,
} from '@/lib/remediationRecovery'
import { useAuth } from '@/context/useAuth'
import { Sparkles } from '@/components/icons'
import { navy, navyDeep, ink, gold, goldDeep, muted, faint, green, blueText, red, line, serif, mono, sansFamily as sans } from '@/theme'
import { confirmDialog } from '@/components/ui/dialogs'
import { toast } from '@/components/ui/toast'
import { SkeletonList } from '@/components/ui/Skeleton'
import { MetricCard } from '@/components/ui/Card'
import { CLASS_DEVELOPING_SHARE, CLASS_MASTERED_SHARE, classTopicMastery, masteryThreshold, studentBand } from '@/lib/mastery'
import BloomsBreakdown from '@/components/BloomsBreakdown'
import { aggregateBloomPerformance } from '@/lib/bloomsPerformance'
import { useDialogBehavior } from '@/components/ui/useDialogBehavior'
import Modal from '@/components/ui/Modal'
import AssessmentReviewError from '@/features/classes/AssessmentReviewError'
import { QuestionCard, toEditable, toPayload } from '@/routes/teacher/quizzes.$quizId'
import { BLOOMS_ORDER, BLOOM_TYPE_GUIDANCE } from '@/lib/bloomsAllocation'
import { quizPublishError } from '@/lib/validation'
import { resolveSyllabus } from './classSyllabus'
import InfoTooltip from './InfoTooltip'

async function loadScaffolds(classId) {
  const [classSnap, gradebookSnap] = await Promise.all([
    getDoc(doc(db, 'classes', classId)),
    getDoc(doc(db, 'gradebooks', classId)).catch(() => null),
  ])
  const clazz = classSnap.exists() ? classSnap.data() : null
  // The class's own pass mark is the mastery threshold (lib/mastery.js).
  const threshold = masteryThreshold(gradebookSnap?.exists() ? gradebookSnap.data() : null)

  // syllabus_id first, per-class document second (classSyllabus.js): a
  // remediation must carry topic ids from the document the student reads, or
  // the student's card can never find the module it came from.
  const { data: syl } = await resolveSyllabus(classId, clazz)
  let extraTopics = []
  if (clazz?.syllabus_id) {
    const curSnap = await getDoc(doc(db, 'classes', classId, 'syllabus', 'current')).catch(() => null)
    if (curSnap?.exists()) {
      const curSyl = curSnap.data()
      extraTopics = (curSyl?.modules ?? []).flatMap((m) =>
        (m.topics ?? []).map((t) => ({
          id: t.id,
          title: t.title,
          moduleTitle: m.title,
          objectives: (t.learning_objectives ?? t.objectives ?? []).filter((o) => typeof o === 'string' && o.trim()),
          curriculum_refs: t.curriculum_refs,
          related_topic_ids: t.related_topic_ids,
          related_topic_links: t.related_topic_links,
        })),
      )
    }
  }
  const knownTopicIds = new Set()
  const topics = []
  const allTopicSources = [
    ...(syl?.modules ?? []).flatMap((m) => (m.topics ?? []).map((t) => ({ ...t, moduleTitle: m.title }))),
    ...extraTopics,
  ]
  const topicPool = { modules: [{ topics: allTopicSources }] }
  for (const t of allTopicSources) {
    if (t.id && !knownTopicIds.has(t.id)) {
      knownTopicIds.add(t.id)
      topics.push({
        id: t.id,
        title: t.title,
        moduleTitle: t.moduleTitle,
        objectives: (t.learning_objectives ?? t.objectives ?? []).filter((o) => typeof o === 'string' && o.trim()),
        // Teacher-confirmed curriculum matches; stale ones never come back.
        curriculum: curriculumFor(t),
        // Teacher-confirmed related sub-modules only (lib/topicRelations.js).
        relatedTopics: confirmedRelatedTopics(topicPool, t.id),
      })
    }
  }

  // class_ids (array) is the canonical link -- a quiz can belong to several
  // classes. Older docs carried a scalar class_id; both are queried until the
  // backfill is confirmed everywhere, since array-contains cannot match a
  // scalar field and would silently return nothing for them.
  const [qNew, qOld] = await Promise.all([
    getDocs(query(collection(db, 'quizzes'), where('class_ids', 'array-contains', classId))),
    getDocs(query(collection(db, 'quizzes'), where('class_id', '==', classId))),
  ])
  const qSnap = { docs: [...qNew.docs, ...qOld.docs.filter((d) => !qNew.docs.some((n) => n.id === d.id))] }
  const quizzes = qSnap.docs.map((d) => ({ id: d.id, ...d.data() }))

  // Attempts per quiz (quiz_attempts carry quiz_id, student_id, total_score).
  const attemptsByQuiz = {}
  await Promise.all(
    quizzes.map(async (q) => {
      const aSnap = await getDocs(query(collection(db, 'quiz_attempts'), where('quiz_id', '==', q.id), where('class_id', '==', classId)))
      attemptsByQuiz[q.id] = aSnap.docs.map((d) => d.data())
    }),
  )

  // Gradebook assessments (so teacher-entered scores on quizzes and topics are counted too)
  const aDocsSnap = await getDocs(collection(db, 'gradebooks', classId, 'assessments')).catch(() => ({ docs: [] }))
  const recordAssessments = aDocsSnap.docs.map((d) => ({ id: d.id, ...d.data() }))

  const ids = clazz ? clazz.student_ids ?? [] : []
  const users = ids.length ? await fetchUsersByIds(ids) : []
  const nameById = {}
  users.forEach((u) => { nameById[u.id] = `${u.last_name}, ${u.first_name}` })

  const rows = []
  for (const topic of topics) {
    const tq = quizzes.filter((q) => q.topic_id === topic.id)
    const raList = recordAssessments.filter(
      (a) => a.topic_id === topic.id || (a.source_quiz_id && tq.some((q) => q.id === a.source_quiz_id)),
    )
    if (!tq.length && !raList.length) continue
    const bestByStudent = {}
    let attemptCount = 0
    for (const q of tq) {
      const tp = (q.questions ?? []).reduce((s, x) => s + (Number(x.points) || 0), 0)
      if (!tp) continue
      for (const a of attemptsByQuiz[q.id] ?? []) {
        if (a.total_score == null) continue
        const pct = (a.total_score / tp) * 100
        attemptCount++
        const prev = bestByStudent[a.student_id]
        if (prev == null || pct > prev) bestByStudent[a.student_id] = pct
      }
    }
    for (const ra of raList) {
      const maxPts = Number(ra.total_points) || 0
      if (maxPts <= 0) continue
      const scores = ra.scores || {}
      for (const [sid, entry] of Object.entries(scores)) {
        const raw = typeof entry === 'object' ? entry?.raw_score : entry
        if (raw != null && Number.isFinite(Number(raw))) {
          const pct = (Number(raw) / maxPts) * 100
          attemptCount++
          const prev = bestByStudent[sid]
          if (prev == null || pct > prev) bestByStudent[sid] = pct
        }
      }
    }
    const pcts = Object.values(bestByStudent)
    if (!pcts.length) continue // no graded submissions yet — can't compute mastery
    const classMastery = classTopicMastery(bestByStudent, threshold)
    const affectedIds = classMastery.belowIds
    rows.push({
      ...topic,
      // The class average, still what a remediation plan records as evidence.
      mastery: classMastery.average,
      classMastery,
      quizCount: tq.length + raList.length,
      attemptCount,
      studentsAffected: affectedIds.length,
      affectedNames: affectedIds.map((sid) => nameById[sid] ?? sid),
      evidenceByStudent: bestByStudent,
      // Ids as well as names: a remediation plan targets student_ids, and the
      // display names cannot be turned back into uids.
      affectedIds,
    })
  }

  const linkedQuizzes = quizzes.filter((q) => q.topic_id).length
  const remediation = await loadClassRemediations(classId).catch(() => ({ plans: [], legacy: [] }))
  const remediationDrafts = await loadRemediationAssessmentDrafts(classId, clazz?.teacher_id).catch(() => [])
  quizzes.push(...remediationDrafts)
  const stageQuizIds = [...new Set(remediation.plans
    .filter((plan) => plan.progression_version === 1)
    .flatMap((plan) => [plan.guided_practice_quiz_id, plan.independent_practice_quiz_id, plan.recommended_quiz_id])
    .filter((id) => typeof id === 'string' && id && !quizzes.some((quiz) => quiz.id === id)))]
  const stageQuizzes = await Promise.all(stageQuizIds.map((id) => loadQuizWithKey(id).catch(() => null)))
  for (const quiz of stageQuizzes) {
    if (!quiz) continue
    quizzes.push(quiz)
    const attempts = await getDocs(query(
      collection(db, 'quiz_attempts'),
      where('quiz_id', '==', quiz.id),
      where('class_id', '==', classId),
    )).catch(() => ({ docs: [] }))
    attemptsByQuiz[quiz.id] = attempts.docs.map((attempt) => ({ id: attempt.id, ...attempt.data() }))
  }
  return {
    rows,
    threshold,
    // The syllabus topics themselves, for the practice-quiz fence: a plan
    // remembers only its topic's id and title, not the objectives.
    topics,
    topicCount: topics.length,
    linkedQuizzes,
    clazz,
    nameById,
    rosterIds: ids,
    remediation,
    // Kept for the remediation panel: a plan is "completed" by a student when
    // they have a FINISHED attempt on its practice quiz. Nothing is written --
    // completion is read off the same attempts mastery is.
    attemptsByQuiz,
    quizzes,
  }
}

/* Per-student completion of one plan, from attempts on its practice quiz.
   Returns null when the plan has no quiz -- there is then nothing a student
   can finish, and saying "0 of 5 completed" would read as a failing class. */
function completionOf(plan, attemptsByQuiz, quizzes) {
  const quizId = plan.recommended_quiz_id
  if (!quizId) return null
  const quiz = quizzes.find((q) => q.id === quizId)
  const total = (quiz?.questions ?? []).reduce((s, x) => s + (Number(x.points) || 0), 0)
  const targets = (plan.assignments ?? []).map((a) => a.student_id).filter(Boolean)
  const byStudent = {}
  for (const a of attemptsByQuiz[quizId] ?? []) (byStudent[a.student_id] ??= []).push(a)
  const rows = targets.map((sid) => {
    const done = finishedAttempts(byStudent[sid] ?? [])
    const best = done.reduce((m, a) => (a.total_score != null && (m == null || a.total_score > m) ? a.total_score : m), null)
    return {
      student_id: sid,
      completed: done.length > 0,
      bestPct: best != null && total ? Math.round((best / total) * 100) : null,
    }
  })
  return { rows, completed: rows.filter((r) => r.completed).length, total: rows.length }
}

/* A topic row's class band. Rows built before classMastery existed (tests,
   cached data) fall back to banding the average. */
function topicBand(row, threshold) {
  return row.classMastery?.band ?? studentBand(row.mastery, threshold)
}

/* Share of students who mastered the topic; sorts and fills the bars. */
function shareOf(row) {
  return row.classMastery?.share ?? row.mastery ?? 0
}

const BAND_STYLE = {
  mastered: { label: 'Mastered', color: green },
  developing: { label: 'Developing', color: goldDeep },
  needs: { label: 'Needs work', color: red },
  none: { label: 'No score', color: faint },
}

/* "15 / 22 mastered" -- the class figure. The average sits beside it. */
function ClassMasteryFigure({ row, color }) {
  const cm = row.classMastery
  if (!cm) return <span style={{ ...mono, fontSize: 13, fontWeight: 700, color }}>{row.mastery}%</span>
  return (
    <span style={{ ...mono, fontSize: 12.5, color: muted }}>
      <strong style={{ color, fontSize: 13.5 }}>{cm.mastered} / {cm.assessed}</strong> mastered ({cm.share}%) · avg {cm.average}%
    </span>
  )
}

/* Each student's best score on the topic, lowest first, behind a toggle. */
function TopicStudents({ row, nameById, threshold }) {
  const entries = Object.entries(row.evidenceByStudent ?? {})
    .filter(([, p]) => p != null)
    .sort(([, a], [, b]) => a - b)
  if (!entries.length) return null
  return (
    <details style={{ marginTop: 10 }}>
      <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 700, color: navy }}>
        Show students ({entries.length})
      </summary>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 4 }} aria-label={`Students on ${row.title}`}>
        {entries.map(([sid, pct]) => {
          const band = BAND_STYLE[studentBand(pct, threshold)]
          return (
            <li key={sid} className="flex items-center justify-between gap-3" style={{ fontSize: 12.5, color: ink }}>
              <span>{nameById[sid] ?? sid}</span>
              <span style={{ ...mono, color: band.color, fontWeight: 700 }}>{Math.round(pct)}% · {band.label}</span>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

function SectionHead({ dot, title, note }) {
  return (
    <div className="mb-2.5 flex items-center gap-2.5">
      <span style={{ width: 10, height: 10, borderRadius: '50%', background: dot }} />
      <h3 style={{ ...serif, fontSize: 20, color: ink, margin: 0 }}>{title}</h3>
      <span style={{ ...mono, fontSize: 12, color: faint }}>{note}</span>
    </div>
  )
}

/* T-248: an AI practice quiz is saved as a draft and only the quiz editor can
   publish it, so a plan whose quiz is still a draft would hand students a quiz
   they cannot open -- and invite publishing it unread. The plan waits for it. */
function practiceQuizBlocker(plan, quizzes, attemptsByQuiz = {}, targetStudentIds = []) {
  if (plan.progression_version === 1) {
    const stageContent = plan.stage_content ?? {}
    for (const [field, label] of [
      ['concept_review', 'Concept Review'],
      ['worked_example', 'Worked Example'],
      ['guided_practice', 'Guided Practice'],
      ['independent_practice', 'Independent Practice'],
    ]) {
      if (typeof stageContent[field] !== 'string' || !stageContent[field].trim()) return `Add teacher-reviewed content for ${label} before publishing the staged plan.`
    }
    if (!/\bhint\s*:/i.test(stageContent.guided_practice) || !/\bfeedback\s*:/i.test(stageContent.guided_practice)) {
      return 'Guided Practice needs both a Hint and Feedback for each exercise before publishing.'
    }
    if (/\b(hint|feedback)\s*:/i.test(stageContent.independent_practice)) {
      return 'Remove hints and instructional feedback from Independent Practice before publishing.'
    }
    const stageQuizIds = [plan.guided_practice_quiz_id, plan.independent_practice_quiz_id, plan.recommended_quiz_id]
    if (stageQuizIds.some((id) => !id) || new Set(stageQuizIds).size !== 3) {
      return 'Each scored stage needs its own distinct assessment.'
    }
    const reassessment = (quizzes ?? []).find((q) => q.id === plan.recommended_quiz_id)
    const hasPriorTargetAttempt = (attemptsByQuiz[plan.recommended_quiz_id] ?? []).some((attempt) => targetStudentIds.includes(attempt.student_id))
    if (plan.recommended_quiz_id && (!reassessment?.title?.startsWith('Remediation ·') || reassessment?.class_mappings || hasPriorTargetAttempt)) {
      return 'Generate a dedicated Reassessment quiz for this plan. The current linked quiz has prior use or class assessment settings, so it cannot safely serve as this stage.'
    }
    const required = [
      ['guided_practice_quiz_id', 'Guided Practice'],
      ['independent_practice_quiz_id', 'Independent Practice'],
      ['recommended_quiz_id', 'Reassessment'],
    ]
    for (const [field, label] of required) {
      const id = plan[field]
      const quiz = (quizzes ?? []).find((q) => q.id === id)
      if (!id || !quiz) return `Create and apply the ${label} assessment in its review window before publishing this remediation plan.`
      if (quiz.status === 'draft' && quiz.remediation_status !== 'ready') return `Review and apply the ${label} assessment in this remediation before publishing.`
      if (quiz.remediation_plan_id && quiz.remediation_plan_id !== plan.id) return `The ${label} assessment is linked to another remediation. Generate or apply one for this plan.`
      if (quiz.remediation_stage && quiz.remediation_stage !== fieldStage(field)) return `The selected assessment is not configured for ${label}. Reapply it from this remediation.`
      const problem = remediationAssessmentProblem(quiz.questions ?? [], quiz.bloom_allocation)
      if (problem) return `${label} needs attention: ${problem}`
    }
    return null
  }
  if (!plan.recommended_quiz_id) return null
  const quiz = (quizzes ?? []).find((q) => q.id === plan.recommended_quiz_id)
  if (!quiz) return 'Create and apply the practice assessment in its review window before publishing this remediation.'
  if (quiz.status === 'draft' && quiz.remediation_status !== 'ready') return 'Review and apply the practice assessment in this remediation before publishing.'
  const problem = remediationAssessmentProblem(quiz.questions ?? [], quiz.bloom_allocation)
  return problem ? `Practice assessment needs attention: ${problem}` : null
}

function fieldStage(field) {
  return field === 'guided_practice_quiz_id' ? 'guided_practice'
    : field === 'independent_practice_quiz_id' ? 'independent_practice' : 'reassessment'
}

export function remediationAssessmentProblem(questions, allocation = null) {
  const publishError = quizPublishError({ title: 'Remediation assessment', questions, classIds: ['class'] })
  if (publishError) return publishError
  const malformed = questions.findIndex((q) => {
    if (!String(q.text ?? '').trim()) return true
    if (!['mcq', 'true_false', 'matching', 'short_answer', 'essay'].includes(q.qtype)) return true
    if (q.qtype === 'mcq' && ((q.options ?? []).length < 2 || q.options.filter((option) => option.is_correct).length !== 1)) return true
    if (q.qtype === 'short_answer' && !(q.answer_key?.answers ?? []).some((answer) => String(answer).trim())) return true
    if (q.qtype === 'matching' && (q.answer_key?.pairs ?? []).filter((pair) => pair.left?.trim() && pair.right?.trim()).length < 2) return true
    if (q.qtype === 'true_false' && typeof q.answer_key?.value !== 'boolean') return true
    if (q.blooms_level && !BLOOMS_ORDER.includes(q.blooms_level)) return true
    if (q.blooms_level && !BLOOM_TYPE_GUIDANCE[q.blooms_level].compatible.includes(q.qtype)) return true
    return !(Number(q.points) > 0)
  })
  if (malformed !== -1) return `Question ${malformed + 1} needs valid text, type-compatible answers, a supported Bloom level and points above 0.`
  if (allocation) {
    const total = Object.values(allocation).reduce((sum, count) => sum + Number(count || 0), 0)
    if (total !== questions.length || BLOOMS_ORDER.some((level) => questions.filter((q) => q.blooms_level === level).length !== Number(allocation[level] || 0))) {
      return 'The Bloom level tags must match the approved question allocation exactly.'
    }
  }
  return null
}

function stageQuizField(stage) {
  if (stage === 'guided_practice') return 'guided_practice_quiz_id'
  if (stage === 'independent_practice') return 'independent_practice_quiz_id'
  return 'recommended_quiz_id'
}

function remediationAssessmentSettings(quiz = {}) {
  return {
    instructions: quiz.instructions ?? '',
    time_limit_minutes: quiz.time_limit_minutes ?? null,
    attempts_allowed: quiz.attempts_allowed === undefined ? 1 : quiz.attempts_allowed,
    shuffle_questions: quiz.shuffle_questions ?? false,
    shuffle_options: quiz.shuffle_options ?? false,
    prevent_backtracking: quiz.prevent_backtracking ?? false,
    opens_at: quiz.opens_at ?? null,
    closes_at: quiz.closes_at ?? null,
    feedback_release: quiz.feedback_release ?? 'immediate',
    feedback_detail: quiz.feedback_detail ?? 'rationale',
    scoring_attempt: quiz.scoring_attempt ?? 'best',
    pool_enabled: quiz.pool_enabled ?? false,
    pool_draw_count: quiz.pool_draw_count ?? null,
  }
}

function duplicateQuestionStem(candidate, existingStems) {
  const normalize = (value) => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const stop = new Set(['a', 'an', 'the', 'and', 'or', 'to', 'of', 'in', 'on', 'is', 'are', 'what', 'which', 'how', 'for'])
  const candidateText = normalize(candidate)
  const candidateWords = new Set(candidateText.split(/\s+/).filter((word) => word && !stop.has(word)))
  return existingStems.some((stem) => {
    const existingText = normalize(stem)
    if (candidateText === existingText) return true
    const existingWords = new Set(existingText.split(/\s+/).filter((word) => word && !stop.has(word)))
    if (!candidateWords.size || !existingWords.size) return false
    const intersection = [...candidateWords].filter((word) => existingWords.has(word)).length
    return intersection / Math.min(candidateWords.size, existingWords.size) >= 0.8
  })
}

/**
 * Remediation plans for the class, with their own edit and publish actions.
 *
 * A draft reaches nobody: the plan document carries no student_id, so neither
 * the student query nor the security rule can see it. Publishing is what fans
 * it out into per-student assignments — see features/classes/remediation.js.
 */
function RemediationPanel({ plans, legacy, nameById, attemptsByQuiz, quizzes, busy, onEdit, onPublish, onUnpublish, onDelete, onRecover }) {
  const [openId, setOpenId] = useState(null)
  if (!plans.length && !legacy.length) return null

  return (
    <div className="mb-[26px]">
      <SectionHead
        dot={blueText}
        title="Remediation"
        note={`${plans.length} plan${plans.length === 1 ? '' : 's'}`}
      />
      <div style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, overflow: 'hidden' }}>
        {plans.map((plan) => {
          const published = plan.status === REMEDIATION_PUBLISHED
          const reach = (plan.assignments ?? []).length
          const targets = plan.target_student_ids ?? []
          // A plan edited after publishing has targets that no longer match what
          // students actually hold; saying so is the difference between "done"
          // and "you still have to re-publish".
          const stale = published && reach !== targets.length
          const quizBlock = practiceQuizBlocker(plan, quizzes)
          const completion = published ? completionOf(plan, attemptsByQuiz ?? {}, quizzes ?? []) : null
          const open = openId === plan.id
          return (
            <div key={plan.id} style={{ padding: '16px 22px', borderBottom: '1px solid rgba(14,42,92,0.05)' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div style={{ minWidth: 240, flex: 1 }}>
                <div className="flex items-center gap-2.5">
                  <span style={{ fontSize: 15, fontWeight: 700, color: ink }}>{plan.title}</span>
                  <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', padding: '3px 8px', borderRadius: 999, color: published ? green : goldDeep, background: published ? 'rgba(39,174,96,0.10)' : 'rgba(212,160,23,0.12)' }}>
                    {published ? 'Published' : 'Draft'}
                  </span>
                  {stale && (
                    <span style={{ fontSize: 11, fontWeight: 700, color: goldDeep }}>
                      edited — re-publish to apply
                    </span>
                  )}
                </div>
                <div className="mt-1" style={{ fontSize: 12, color: muted }}>
                  {published
                    ? `Visible to ${reach} student${reach === 1 ? '' : 's'}`
                    : `Targets ${targets.length} student${targets.length === 1 ? '' : 's'} · not visible yet`}
                  {targets.length > 0 && (
                    <>
                      {' · '}
                      {targets.slice(0, 3).map((id) => nameById[id] ?? id).join(' · ')}
                      {targets.length > 3 ? ` +${targets.length - 3}` : ''}
                    </>
                  )}
                </div>
                {published && (
                  <div className="mt-1.5" style={{ fontSize: 12 }}>
                    {completion ? (
                      <button
                        type="button"
                        onClick={() => setOpenId(open ? null : plan.id)}
                        aria-expanded={open}
                        style={{ fontWeight: 700, color: completion.completed === completion.total && completion.total > 0 ? green : navy, background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: sans }}
                      >
                        {completion.completed} of {completion.total} completed the practice quiz {open ? '▴' : '▾'}
                      </button>
                    ) : (
                      <span style={{ color: faint }}>No practice quiz attached — completion is not tracked for this plan.</span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onEdit(plan)}
                  className="transition hover:brightness-95"
                  style={{ padding: '8px 14px', fontSize: 12, fontWeight: 700, fontFamily: sans, color: navy, background: '#FFFFFF', border: `1.5px solid rgba(14,42,92,0.25)`, borderRadius: 9, cursor: 'pointer' }}
                >
                  Edit
                </button>
                {published && plan.recommended_quiz_id ? (
                  <button
                    onClick={() => onRecover(plan)}
                    title="Use this plan's practice quiz results to repair the marks it was prescribed for"
                    className="transition hover:brightness-95"
                    style={{ padding: '8px 14px', fontSize: 12, fontWeight: 700, fontFamily: sans, color: green, background: '#FFFFFF', border: '1.5px solid rgba(39,174,96,0.45)', borderRadius: 9, cursor: 'pointer' }}
                  >
                    Recover Marks
                  </button>
                ) : null}
                {published ? (
                  <button
                    onClick={() => onUnpublish(plan)}
                    disabled={busy === `unpublish:${plan.id}`}
                    className="transition hover:brightness-95 disabled:opacity-50"
                    style={{ padding: '8px 14px', fontSize: 12, fontWeight: 700, fontFamily: sans, color: goldDeep, background: '#FFFFFF', border: '1.5px solid rgba(212,160,23,0.45)', borderRadius: 9, cursor: 'pointer' }}
                  >
                    {busy === `unpublish:${plan.id}` ? 'Withdrawing…' : 'Withdraw'}
                  </button>
                ) : null}
                <button
                  onClick={() => onPublish(plan)}
                  disabled={busy === `publish:${plan.id}` || targets.length === 0 || !!quizBlock}
                  title={targets.length === 0 ? 'Pick at least one student first' : quizBlock ?? undefined}
                  className="transition hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ padding: '8px 14px', fontSize: 12, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none', borderRadius: 9, cursor: 'pointer', boxShadow: `0 2px 0 ${navyDeep}` }}
                >
                  {busy === `publish:${plan.id}`
                    ? 'Publishing…'
                    : published
                      ? 'Re-publish'
                      : 'Publish'}
                </button>
                <button
                  onClick={() => onDelete(plan)}
                  disabled={busy === `delete:${plan.id}`}
                  className="transition hover:underline disabled:opacity-50"
                  style={{ padding: '8px 6px', fontSize: 12, fontWeight: 600, fontFamily: sans, color: red, background: 'none', border: 'none', cursor: 'pointer' }}
                >
                  Delete
                </button>
              </div>
            </div>
            {open && completion && (
              <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2" style={{ listStyle: 'none', margin: '12px 0 0', padding: 0 }}>
                {completion.rows.map((r) => (
                  <li key={r.student_id} className="flex items-center justify-between gap-3" style={{ fontSize: 12.5, padding: '6px 10px', borderRadius: 8, background: r.completed ? 'rgba(31,138,91,0.07)' : 'rgba(14,42,92,0.03)' }}>
                    <span style={{ color: ink }}>{nameById[r.student_id] ?? r.student_id}</span>
                    <span style={{ ...mono, fontSize: 11.5, fontWeight: 700, color: r.completed ? green : faint }}>
                      {r.completed ? `Completed${r.bestPct != null ? ` · best ${r.bestPct}%` : ''}` : 'Not started'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            </div>
          )
        })}

        {legacy.length > 0 && (
          <div style={{ padding: '12px 22px', fontSize: 12, color: faint, background: 'rgba(14,42,92,0.02)' }}>
            {legacy.length} older remediation record{legacy.length === 1 ? '' : 's'} from the AI
            recommender are already live for the students who own them. They predate plans, so they
            have no draft state to edit here.
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Recover the marks a remediation was prescribed for.
 *
 * The teacher picks which assessment the failing marks sit on, because only
 * they know it: the plan is filed against a topic, and a topic's failing mark
 * may be on an AI-posted quiz column, on a hand-entered long test, or on both.
 * Guessing would be worse than asking -- the wrong guess silently rewrites the
 * wrong column.
 *
 * Nothing is written until Apply. The preview above the button is the same
 * computation the write uses, so what the teacher approves is exactly what
 * lands.
 */
function RecoverMarksModal({ plan, classId, nameById, teacherId, onClose, onApplied }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Recover marks from a remediation', closeOnBackdrop: false })
  const [assessmentId, setAssessmentId] = useState('')
  const [policy, setPolicy] = useState(CAPPED_REPLACE)
  // null = "the class's own pass mark", which arrives with the targets below.
  // A teacher who types a ceiling overrides it for this dialog only.
  const [capOverride, setCapOverride] = useState(null)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState(null)

  const { data: recovery, isLoading: loadingTargets } = useQuery({
    queryKey: ['fs-recovery-targets', classId],
    queryFn: () => loadRecoveryTargets(classId),
  })
  const targets = recovery?.targets ?? []
  const classCap = recovery?.cap ?? PASSING
  const cap = capOverride ?? classCap

  // Re-runs on every policy or ceiling change, so the table below is always
  // the arithmetic that Apply would perform -- never a stale earlier one.
  const { data: preview, isFetching: previewing, error: previewError } = useQuery({
    queryKey: ['fs-recovery-preview', classId, plan.id, assessmentId, policy, cap],
    queryFn: () => previewRecovery({ plan, classId, assessmentId, policy, cap }),
    enabled: !!assessmentId,
    retry: false,
  })

  const chosen = targets.find((t) => t.id === assessmentId)
  const recoveries = Object.entries(preview?.recoveries ?? {})
  const policyMeta = RECOVERY_POLICIES.find((r) => r.id === policy)

  async function apply() {
    setApplying(true)
    setError(null)
    try {
      const result = await applyRecoveryToAssessment({ plan, classId, assessmentId, policy, cap, teacherId })
      onApplied(describeRecoveryResult(result))
    } catch (err) {
      setError(err.message)
      setApplying(false)
    }
  }

  const selectStyle = { width: '100%', marginTop: 6, padding: '10px 12px', fontSize: 14, fontFamily: sans, color: ink, background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 9, cursor: 'pointer' }
  const fieldLabel = { fontSize: 11.5, fontWeight: 700, color: muted, letterSpacing: '0.05em', textTransform: 'uppercase' }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <div {...panelProps} style={{ margin: 'auto', width: '100%', maxWidth: 620, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '22px 26px 18px', borderBottom: '1px solid rgba(14,42,92,0.07)' }}>
          <h2 style={{ ...serif, fontSize: 21, margin: 0, color: ink }}>Recover marks &middot; {plan.topic}</h2>
          <p style={{ fontSize: 12.5, color: muted, margin: '5px 0 0', lineHeight: 1.5 }}>
            Uses each targeted student&apos;s best attempt on this plan&apos;s practice quiz to repair
            the mark they failed. The original score is kept on the record.
          </p>
        </div>

        <div style={{ padding: '20px 26px', overflowY: 'auto' }} className="flex flex-col gap-4">
          {(error || previewError) && (
            <div role="alert" style={{ fontSize: 13, color: red, background: 'rgba(192,57,43,0.07)', border: '1px solid rgba(192,57,43,0.3)', borderRadius: 10, padding: '10px 12px' }}>
              {error || previewError.message}
            </div>
          )}

          <div>
            <label style={fieldLabel}>Which mark are you repairing?</label>
            <select className="ak-input" value={assessmentId} onChange={(e) => setAssessmentId(e.target.value)} style={selectStyle}>
              <option value="">{loadingTargets ? 'Loading the class record…' : '— Pick an assessment —'}</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id} disabled={t.locked}>
                  {t.period_name} &middot; {t.title} ({t.graded_count} scored, out of {t.total_points})
                  {t.source_quiz_id ? ' · from a quiz' : ''}
                  {t.locked ? ' — period locked' : ''}
                </option>
              ))}
            </select>
            {!loadingTargets && targets.length === 0 && (
              <p style={{ fontSize: 12, color: muted, margin: '8px 0 0' }}>
                This class record has no assessments yet, so there is no mark to repair.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <div style={{ flex: '1 1 260px' }}>
              <label style={fieldLabel}>Policy</label>
              <select className="ak-input" value={policy} onChange={(e) => setPolicy(e.target.value)} style={selectStyle}>
                {RECOVERY_POLICIES.map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </select>
            </div>
            <div style={{ width: 130 }}>
              <label style={fieldLabel}>Ceiling %</label>
              <input
                type="number"
                min="1"
                max="100"
                className="ak-input"
                value={cap}
                onChange={(e) => setCapOverride(Number(e.target.value) || null)}
                style={{ ...selectStyle, ...mono, cursor: 'text' }}
              />
            </div>
          </div>
          <p style={{ fontSize: 12, color: muted, margin: 0, lineHeight: 1.5 }}>
            {policyMeta?.describe(cap)} A recovery can only raise a mark, never lower one.
            {' '}{cap === classCap
              ? `${classCap}% is this class's pass mark from Grade Config.`
              : `This class's pass mark is ${classCap}%.`}
          </p>

          {assessmentId && (
            <div style={{ border: `1px solid ${line}`, borderRadius: 12, overflow: 'hidden' }}>
              <div style={{ padding: '10px 14px', background: 'rgba(14,42,92,0.03)', fontSize: 11.5, fontWeight: 700, color: muted, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                {previewing
                  ? 'Working it out…'
                  : `${recoveries.length} of ${(plan.target_student_ids ?? []).length} targeted would be recovered`}
              </div>
              {recoveries.length > 0 && (
                <table className="w-full" style={{ borderCollapse: 'collapse', fontSize: 13 }}>
                  <tbody>
                    {recoveries.map(([studentId, r]) => (
                      <tr key={studentId} style={{ borderTop: '1px solid rgba(14,42,92,0.05)' }}>
                        <td style={{ padding: '9px 14px', color: ink, fontWeight: 600 }}>{nameById[studentId] ?? studentId}</td>
                        <td style={{ ...mono, padding: '9px 14px', color: muted, textAlign: 'right' }}>
                          {r.original_score}/{chosen?.total_points}
                        </td>
                        <td style={{ padding: '9px 4px', color: faint }}>&rarr;</td>
                        <td style={{ ...mono, padding: '9px 14px', color: green, fontWeight: 700 }}>
                          {r.applied_score}/{chosen?.total_points}
                        </td>
                        <td style={{ ...mono, padding: '9px 14px', color: faint, textAlign: 'right' }}>
                          practice {Math.round(r.remediation_pct)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {preview && !previewing && (
                <div style={{ padding: '10px 14px', borderTop: `1px solid ${line}`, fontSize: 12, color: muted, lineHeight: 1.5 }}>
                  {describeRecoveryResult({
                    applied: recoveries.length,
                    notAttempted: preview.notAttempted.length,
                    noOriginal: preview.noOriginal.length,
                    noImprovement: preview.noImprovement.length,
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, padding: '15px 26px', borderTop: '1px solid rgba(14,42,92,0.07)', background: 'rgba(14,42,92,0.02)' }}>
          <button onClick={onClose} disabled={applying} className="transition hover:brightness-105 disabled:opacity-50" style={{ padding: '11px 18px', fontSize: 13.5, fontWeight: 600, fontFamily: sans, color: '#3A4A6B', background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, cursor: 'pointer' }}>
            Cancel
          </button>
          <button
            onClick={apply}
            disabled={applying || previewing || !recoveries.length}
            title={!recoveries.length ? 'Nothing to recover with these settings' : undefined}
            className="transition hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ padding: '11px 18px', fontSize: 13.5, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none', borderRadius: 10, cursor: 'pointer', boxShadow: `0 3px 0 ${navyDeep}` }}
          >
            {applying ? 'Applying…' : `Apply to ${recoveries.length} mark${recoveries.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Edit a plan: its text, its linked practice quiz, and who receives it. */
function RemediationEditor({ plan, quizzes, attemptsByQuiz, nameById, rosterIds, syllabusTopics = [], busy, onClose, onSave, onSaveAndPublish, onGenerateQuiz, onApplyAssessment, onGenerateMaterials, onAutoSaveMaterials, onViewQuiz }) {
  const navigate = useNavigate()
  const [assessmentReview, setAssessmentReview] = useState(null)
  const [title, setTitle] = useState(plan.title ?? '')
  const [guidance, setGuidance] = useState(plan.guidance ?? '')
  const [targets, setTargets] = useState(plan.target_student_ids ?? [])
  const [selectedObjectives, setSelectedObjectives] = useState([])
  const [progressive, setProgressive] = useState(plan.progression_version === 1)
  const [stageContent, setStageContent] = useState(plan.stage_content ?? {
    concept_review: plan.guidance ?? '', worked_example: '', guided_practice: '', independent_practice: '',
  })
  const [materialsError, setMaterialsError] = useState(null)
  const [materialsSaved, setMaterialsSaved] = useState(false)
  const [assessmentReviewError, setAssessmentReviewError] = useState(null)
  const [regenerating, setRegenerating] = useState(false)
  const autosaveCallback = useRef(onAutoSaveMaterials)
  const autosaveTimer = useRef(null)
  const autosaveQueue = useRef(Promise.resolve())
  const initialStageContent = plan.stage_content ?? { concept_review: plan.guidance ?? '', worked_example: '', guided_practice: '', independent_practice: '' }
  const initialMaterialsSignature = JSON.stringify({
    guidance: plan.guidance ?? '',
    stage_content: initialStageContent,
    progression_version: plan.progression_version ?? null,
  })
  const lastSavedMaterials = useRef(initialMaterialsSignature)
  const [renderedLastSavedMaterials, setRenderedLastSavedMaterials] = useState(initialMaterialsSignature)
  const materialSignature = JSON.stringify({
    guidance,
    stage_content: stageContent,
    progression_version: progressive ? 1 : (plan.progression_version ?? null),
  })
  const hasUnsavedMetadata = title.trim() !== (plan.title ?? '')
    || JSON.stringify(targets) !== JSON.stringify(plan.target_student_ids ?? [])
  const hasUnsavedEditorChanges = hasUnsavedMetadata || materialSignature !== renderedLastSavedMaterials
  useEffect(() => { autosaveCallback.current = onAutoSaveMaterials }, [onAutoSaveMaterials])

  const working = !!busy
  const applyingAssessment = !!assessmentReview && busy === `apply:${plan.id}:${assessmentReview.stage}`
  const generatingMaterials = busy === `materials:${plan.id}`
  const generatingLegacyQuiz = busy === `quiz:${plan.id}:legacy`
  const activePlan = { ...plan, progression_version: progressive ? 1 : null, stage_content: stageContent }
  const quizBlock = practiceQuizBlocker(activePlan, quizzes, attemptsByQuiz, targets)
  const quiz = (quizzes ?? []).find((q) => q.id === plan.recommended_quiz_id)
  const targetedEvidence = useMemo(() => targetedRemediationEvidence({
    topicId: plan.topic_id,
    topicLabel: plan.topic,
    targetStudentIds: targets,
    nameById,
    quizzes,
    attemptsByQuiz,
  }), [plan.topic_id, plan.topic, targets, nameById, quizzes, attemptsByQuiz])
  const patch = () => ({
    title: title.trim() || plan.title,
    guidance: guidance.trim(),
    target_student_ids: targets,
    progression_version: progressive ? 1 : null,
    ...(progressive ? {
      stage_content: stageContent,
      guided_practice_quiz_id: plan.guided_practice_quiz_id ?? null,
      independent_practice_quiz_id: plan.independent_practice_quiz_id ?? null,
    } : {}),
  })

  const persistMaterialDraft = useCallback(async () => {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    autosaveTimer.current = null
    const payload = {
      guidance,
      stage_content: stageContent,
      progression_version: progressive ? 1 : (plan.progression_version ?? null),
    }
    const signature = JSON.stringify(payload)
    if (signature === lastSavedMaterials.current) return true
    try {
      await enqueueRemediationMaterialSave(
        autosaveQueue,
        payload,
        signature,
        lastSavedMaterials,
        (draft) => autosaveCallback.current?.(draft),
      )
      setRenderedLastSavedMaterials(signature)
      setMaterialsSaved(true)
      setMaterialsError(null)
      return true
    } catch (err) {
      setMaterialsSaved(false)
      setMaterialsError(err.message || 'Your private draft could not be saved. Keep this editor open and try again.')
      return false
    }
  }, [guidance, stageContent, progressive, plan.progression_version])

  const closeWithDraftSave = useCallback(async () => {
    await leaveRemediationEditor({
      persist: persistMaterialDraft,
      hasUnsavedMetadata,
      confirm: confirmDialog,
      leave: onClose,
    })
  }, [persistMaterialDraft, hasUnsavedMetadata, onClose])

  const { overlayProps, panelProps } = useDialogBehavior(closeWithDraftSave, { label: 'Edit a remediation plan', closeOnBackdrop: false, open: !assessmentReview })

  useEffect(() => {
    const signature = JSON.stringify({
      guidance,
      stage_content: stageContent,
      progression_version: progressive ? 1 : (plan.progression_version ?? null),
    })
    if (signature === lastSavedMaterials.current) return undefined
    setMaterialsSaved(false)
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    autosaveTimer.current = setTimeout(() => { void persistMaterialDraft() }, 500)
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
    }
  }, [guidance, stageContent, progressive, plan.progression_version, persistMaterialDraft])

  useEffect(() => () => {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current)
  }, [])

  useEffect(() => {
    if (!hasUnsavedEditorChanges) return undefined
    const warn = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const intercept = (event) => {
      const href = remediationLeaveTarget({
        hasUnsavedChanges: hasUnsavedEditorChanges,
        event,
        currentPathname: window.location.pathname,
      })
      if (!href) return
      event.preventDefault()
      event.stopPropagation()
      void leaveRemediationEditor({
        persist: persistMaterialDraft,
        hasUnsavedMetadata,
        confirm: confirmDialog,
        leave: () => navigate(href),
      })
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', intercept, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', intercept, true)
    }
  }, [hasUnsavedEditorChanges, hasUnsavedMetadata, persistMaterialDraft, navigate])

  function openAssessment(stage) {
    const id = activePlan[stageQuizField(stage)]
    const existing = (quizzes ?? []).find((item) => item.id === id)
    if (!existing) return
    setAssessmentReviewError(null)
    setAssessmentReview({
      id: existing.id,
      stage,
      title: existing.title,
      questions: (existing.questions ?? []).map(toEditable),
      allocation: existing.bloom_allocation ?? null,
      settings: remediationAssessmentSettings(existing),
      readOnly: existing.status === 'published',
    })
  }

  async function regenerateAssessment(stage) {
    setRegenerating(true)
    setAssessmentReviewError(null)
    await runReviewedAssessmentRegeneration({
      stage,
      review: assessmentReview,
      targetedEvidence,
      generate: onGenerateQuiz,
      onSuccess: async (generated) => {
      const existingId = activePlan[stageQuizField(stage)]
      const existing = (quizzes ?? []).find((item) => item.id === existingId)
      setAssessmentReview({
        stage,
        title: generated.title,
        questions: generated.questions.map(toEditable),
        allocation: generated.allocation,
        settings: remediationAssessmentSettings(assessmentReview?.settings ? { ...generated, ...assessmentReview.settings } : existing ?? generated),
        readOnly: false,
      })
      },
      onError: setAssessmentReviewError,
      onFinally: () => setRegenerating(false),
    })
  }

  async function applyAssessment() {
    const questions = assessmentReview.questions.map(toPayload)
    const problem = remediationAssessmentProblem(questions, assessmentReview.allocation?.counts ?? null)
    if (problem) {
      setAssessmentReviewError(problem)
      return
    }
    try {
      await onApplyAssessment({
        id: assessmentReview.id,
        stage: assessmentReview.stage,
        title: assessmentReview.title,
        questions,
        allocation: assessmentReview.allocation,
        settings: assessmentReview.settings ?? remediationAssessmentSettings(),
        patch: patch(),
      })
      setAssessmentReview(null)
    } catch (err) {
      setAssessmentReviewError(err.message || 'The reviewed assessment could not be saved. Your remediation edits are still here; try again.')
    }
  }

  const toggle = (id) =>
    setTargets((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]))

  async function draftMaterials() {
    setMaterialsError(null)
    try {
      const materials = await onGenerateMaterials(targetedEvidence, selectedObjectives)
      const markdown = scaffoldMaterialsToGuidance(materials)
      if (!markdown) throw new Error('The generated study guide was empty. Please try again or write the guidance yourself.')
      setGuidance((current) => [current.trim(), markdown].filter(Boolean).join('\n\n'))
      const generatedStages = scaffoldMaterialsToStageContent(materials)
      if (generatedStages) {
        setStageContent((current) => Object.fromEntries(Object.keys(generatedStages).map((key) => [key, [current?.[key], generatedStages[key]].filter(Boolean).join('\n\n')])))
        setProgressive(true)
      }
    } catch (err) {
      setMaterialsError(err.message)
    }
  }

  const enableProgressive = () => {
    if (!progressive && !stageContent.concept_review && guidance.trim()) {
      setStageContent((current) => ({ ...current, concept_review: guidance.trim() }))
    }
    setProgressive(true)
  }

  return (
    <>
    <div {...overlayProps} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto" style={{ background: 'rgba(10,20,40,0.55)', padding: 12 }}>
      <div {...panelProps} aria-modal={assessmentReview ? 'false' : 'true'} data-testid="remediation-editor" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: 'clamp(16px, 4vw, 26px)', width: '100%', maxWidth: 620, boxSizing: 'border-box' }}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 style={{ ...serif, fontSize: 21, color: ink, margin: 0 }}>Edit Remediation</h3>
            <p style={{ fontSize: 12.5, color: muted, margin: '4px 0 0' }}>
              {plan.topic ?? 'Topic'} ·{' '}
              {plan.status === REMEDIATION_PUBLISHED
                ? 'published — changes reach students when you re-publish'
                : 'draft — students cannot see this yet'}
            </p>
          </div>
          <button onClick={closeWithDraftSave} style={{ fontSize: 13, fontWeight: 600, color: muted, background: 'none', border: 'none', cursor: 'pointer' }}>
            Close
          </button>
        </div>

        <div className="mt-5">
          <label style={{ fontSize: 11.5, fontWeight: 700, color: muted, letterSpacing: '0.05em', textTransform: 'uppercase' }}>Title</label>
          <input
            className="ak-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            style={{ marginTop: 6, width: '100%', padding: '10px 12px', fontSize: 14, fontFamily: sans, color: ink, border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 9 }}
          />
        </div>

        <div className="mt-4">
          <label style={{ fontSize: 11.5, fontWeight: 700, color: muted, letterSpacing: '0.05em', textTransform: 'uppercase' }}>Guidance for the Student</label>
          <textarea
            className="ak-input"
            rows={4}
            value={guidance}
            onChange={(e) => setGuidance(e.target.value)}
            placeholder="What should they review, and how? This is the part a quiz cannot carry."
            style={{ marginTop: 6, width: '100%', padding: '10px 12px', fontSize: 14, fontFamily: sans, color: ink, border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 9, resize: 'vertical' }}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={draftMaterials}
            disabled={!!busy}
            className="transition hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ padding: '8px 13px', fontSize: 12.5, fontWeight: 700, fontFamily: sans, color: navy, background: '#FFFFFF', border: `1.5px solid rgba(14,42,92,0.25)`, borderRadius: 8, cursor: 'pointer' }}
          >
            {generatingMaterials ? 'Drafting materials…' : 'Draft targeted learning materials'}
          </button>
          <span style={{ fontSize: 11.5, color: muted }}>{plan.mastery_at_creation == null ? 'Teacher-selected support; no assessment evidence is used.' : targetedEvidence.hasScoredEvidence ? 'Recorded results guide this draft; pending work is excluded.' : 'No finalized scored evidence is available; this draft will use the selected topic and objectives.'} Generated content is for your review and editing.</span>
        </div>
        {curriculumLabel(plan.curriculum_refs) && <p className="mt-3" style={{ fontSize: 12, color: muted }}>Curriculum (confirmed on the syllabus when this plan was made): {curriculumLabel(plan.curriculum_refs)}</p>}
        {(syllabusTopics.find((item) => item.id === plan.topic_id)?.objectives ?? []).length > 0 && <fieldset className="mt-3 rounded-lg border p-3" style={{ borderColor: 'rgba(14,42,92,0.14)' }}><legend style={{ fontSize: 12, fontWeight: 700, color: muted }}>Learning objectives (optional)</legend>{syllabusTopics.find((item) => item.id === plan.topic_id).objectives.map((objective) => <label key={objective} className="flex items-start gap-2 py-1" style={{ fontSize: 12, color: ink }}><input type="checkbox" checked={selectedObjectives.includes(objective)} onChange={() => setSelectedObjectives((old) => old.includes(objective) ? old.filter((x) => x !== objective) : [...old, objective])} />{objective}</label>)}</fieldset>}
        {materialsSaved && <p role="status" aria-live="polite" style={{ fontSize: 11.5, color: green, margin: '6px 0 0' }}>Private draft saved automatically.</p>}
        {materialsError && <p role="alert" style={{ fontSize: 12, color: red, margin: '6px 0 0' }}>{materialsError}</p>}

        {!progressive && (
          <button type="button" onClick={enableProgressive} disabled={!!busy} className="mt-3 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50" style={{ color: navy, borderColor: 'rgba(14,42,92,0.2)', background: '#FFFFFF' }}>
            Enable Five-Stage Scaffold
          </button>
        )}

        {progressive && (
          <div className="mt-4 grid gap-3" data-testid="teacher-stage-content">
            <p style={{ fontSize: 12, color: muted, margin: 0 }}>Review and edit each stage. Students receive only the content for their currently unlocked stage.</p>
            {[
              ['concept_review', '1. Concept Review'],
              ['worked_example', '2. Worked Example'],
              ['guided_practice', '3. Guided Practice · hints and feedback'],
              ['independent_practice', '4. Independent Practice · no hints'],
            ].map(([key, label]) => (
              <label key={key} style={{ fontSize: 11.5, fontWeight: 700, color: muted, letterSpacing: '0.03em' }}>
                {label}
                <textarea className="ak-input" rows={key === 'concept_review' ? 4 : 3} value={stageContent[key] ?? ''}
                  onChange={(event) => setStageContent((current) => ({ ...current, [key]: event.target.value }))}
                  style={{ display: 'block', marginTop: 5, width: '100%', padding: '9px 11px', fontSize: 13, fontWeight: 400, letterSpacing: 0, fontFamily: sans, color: ink, border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 9, resize: 'vertical' }} />
              </label>
            ))}
            <div className="grid gap-2" data-testid="teacher-stage-assessments">
              {[
                ['guided_practice', 'guided_practice_quiz_id', 'Guided Practice Assessment'],
                ['independent_practice', 'independent_practice_quiz_id', 'Independent Practice Assessment'],
                ['reassessment', 'recommended_quiz_id', 'Reassessment'],
              ].map(([stage, field, label]) => {
                const quizId = plan[field]
                const stageQuiz = (quizzes ?? []).find((item) => item.id === quizId)
                const currentBusy = busy === `quiz:${plan.id}:${stage}`
                return (
                  <div key={stage} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2" style={{ borderColor: 'rgba(14,42,92,0.12)' }}>
                    <div style={{ fontSize: 12, color: ink }}><strong>{label}</strong><span style={{ color: muted }}> · {stageQuiz?.remediation_status === 'ready' ? 'Ready — awaiting remediation publication' : stageQuiz?.status === 'published' ? 'Published remediation' : (quizId ? 'unavailable' : 'not generated')}</span></div>
                    <div className="flex gap-3">
                      {quizId && <button type="button" onClick={() => openAssessment(stage)} disabled={working} className="underline" style={{ color: blueText, fontSize: 12, fontWeight: 700, background: 'none', border: 0 }}>{stageQuiz?.status === 'published' ? 'View Assessment' : 'Review/Edit'}</button>}
                      <button type="button" onClick={() => regenerateAssessment(stage)} disabled={!!busy || regenerating} className="underline disabled:opacity-50" style={{ color: blueText, fontSize: 12, fontWeight: 700, background: 'none', border: 0 }}>
                        {currentBusy || regenerating ? 'Generating…' : quizId ? 'Regenerate' : 'Generate with AI'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
            {quizBlock && <p role="status" data-testid="quiz-review-block" style={{ fontSize: 12, color: goldDeep, fontWeight: 600, margin: 0 }}>{quizBlock}</p>}
          </div>
        )}

        {!progressive && <div className="mt-4" style={{ background: 'rgba(63,169,245,0.05)', border: '1px solid rgba(63,169,245,0.25)', borderRadius: 11, padding: '12px 14px' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div style={{ fontSize: 13, color: ink }}>
              <strong>Practice quiz:</strong>{' '}
              {plan.recommended_quiz_id && quiz?.remediation_status === 'ready' ? (
                <button type="button" onClick={() => openAssessment('legacy')} className="underline" style={{ color: blueText, fontWeight: 700, background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
                  Review/Edit Practice Assessment
                </button>
              ) : plan.recommended_quiz_id ? (
                <button
                  type="button"
                  onClick={() => onViewQuiz('legacy', patch())}
                  disabled={working}
                  className="underline disabled:opacity-50"
                  style={{ color: blueText, fontWeight: 700, background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
                >
                  {quiz?.generated_by === 'ai_generated' ? 'View AI-Generated Quiz' : 'Open Quiz in Editor'}
                </button>
              ) : (
                <span style={{ color: muted }}>none attached</span>
              )}
            </div>
            <button
              onClick={() => regenerateAssessment('legacy')}
              disabled={!!busy}
              className="transition hover:brightness-110 disabled:opacity-50"
              style={{ padding: '7px 13px', fontSize: 12, fontWeight: 700, fontFamily: sans, color: blueText, background: '#FFFFFF', border: `1.5px solid rgba(63,169,245,0.45)`, borderRadius: 8, cursor: 'pointer' }}
            >
              {generatingLegacyQuiz ? 'Generating…' : plan.recommended_quiz_id ? 'Regenerate' : 'Generate with AI'}
            </button>
          </div>
          <p style={{ fontSize: 11.5, color: muted, margin: '8px 0 0', lineHeight: 1.45 }}>
            Generate and review the practice assessment here, then choose Apply. It stays private
            until you publish the complete remediation plan. Saving a draft is always allowed.
          </p>
          {quizBlock && (
            <p role="status" data-testid="quiz-review-block" style={{ fontSize: 12, color: goldDeep, fontWeight: 600, margin: '8px 0 0', lineHeight: 1.45 }}>
              {quizBlock}
            </p>
          )}
        </div>}

        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3" data-testid="remediation-performance-explanation">
          <p style={{ fontSize: 12.5, color: ink, margin: 0, lineHeight: 1.5 }}>
            <strong>Why this review is suggested</strong><br />
            {targetedEvidenceSummary(targetedEvidence)}
          </p>
          <p style={{ fontSize: 12, color: muted, margin: '7px 0 0', lineHeight: 1.5 }}>
            Only finalized scored items inform question-level difficulties. Pending items are set aside; missing snapshot fields stay Unknown. These results guide teacher review and do not diagnose cognitive mastery or assign remediation automatically.
          </p>
          <ul data-testid="targeted-remediation-evidence" style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'grid', gap: 9 }}>
            {targetedEvidence.students.map((student) => (
              <li key={student.studentId} style={{ paddingTop: 8, borderTop: '1px solid rgba(14,42,92,0.08)' }}>
                <strong style={{ color: ink }}>{student.displayName}</strong>
                <span style={{ color: muted }}> · {student.topicScore ? `${student.topicScore.percentage}% topic evidence (${student.topicScore.earnedPoints}/${student.topicScore.maximumPoints} pts)` : 'no eligible scored item results'}</span>
                {student.items.length > 0 ? (
                  <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, color: muted, display: 'grid', gap: 7 }}>
                    {groupRemediationEvidence(student.items).map((quiz, quizIndex) => (
                      <li key={`${student.studentId}-${quiz.label}-${quizIndex}`}>
                        <strong style={{ color: ink }}>Quiz: {quiz.label}</strong>
                        <ul style={{ listStyle: 'disc', margin: '4px 0 0 18px', padding: 0 }}>
                          {quiz.topics.map((topic, topicIndex) => (
                            <li key={`${quiz.label}-${topic.label}-${topicIndex}`}>
                              Topic: {topic.label}
                              <ul style={{ listStyle: 'circle', margin: '3px 0 0 18px', padding: 0 }}>
                                {topic.objectives.map((objective, objectiveIndex) => (
                                  <li key={`${topic.label}-${objective.label}-${objectiveIndex}`}>
                                    Learning objective: {objective.label}
                                    <ul style={{ listStyle: 'disc', margin: '3px 0 0 18px', padding: 0 }}>
                                      {objective.items.map((item, index) => (
                                        <li key={`${item.questionLabel}-${index}`}>
                                          {item.questionLabel}: {item.outcome === 'incorrect' ? 'Incorrect' : 'Partially correct'} ({item.earnedPoints}/{item.maximumPoints} pts); Bloom: {item.bloomsLevel ?? 'Unknown'}.
                                        </li>
                                      ))}
                                    </ul>
                                  </li>
                                ))}
                              </ul>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                ) : <div style={{ color: muted, marginTop: 3 }}>No scored incorrect or partial-credit question details are available for this student.</div>}
                {student.pendingCount > 0 && <div style={{ color: muted, marginTop: 3 }}>{student.pendingCount} pending question{student.pendingCount === 1 ? '' : 's'} ({student.pendingPoints} pts) excluded from scored evidence.</div>}
                {student.unitemizedAttempts > 0 && <div style={{ color: muted, marginTop: 3 }}>Item-level results unavailable for {student.unitemizedAttempts} attempt{student.unitemizedAttempts === 1 ? '' : 's'}.</div>}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <label style={{ fontSize: 11.5, fontWeight: 700, color: muted, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
              Who receives it ({targets.length})
            </label>
            <button
              onClick={() => setTargets(targets.length === rosterIds.length ? [] : [...rosterIds])}
              style={{ fontSize: 11.5, fontWeight: 600, color: blueText, background: 'none', border: 'none', cursor: 'pointer' }}
            >
              {targets.length === rosterIds.length ? 'Clear all' : 'Select whole class'}
            </button>
          </div>
          <div className="mt-2" style={{ maxHeight: 190, overflowY: 'auto', border: '1px solid rgba(14,42,92,0.12)', borderRadius: 9 }}>
            {rosterIds.length === 0 ? (
              <p style={{ fontSize: 12.5, color: faint, padding: '12px 14px', margin: 0 }}>No students on this roster.</p>
            ) : (
              rosterIds.map((id) => (
                <label key={id} className="flex items-center gap-2.5" style={{ padding: '8px 14px', borderBottom: '1px solid rgba(14,42,92,0.05)', fontSize: 13, color: ink, cursor: 'pointer' }}>
                  <input type="checkbox" checked={targets.includes(id)} onChange={() => toggle(id)} />
                  {nameById[id] ?? id}
                </label>
              ))
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2.5" data-testid="remediation-editor-actions">
          <button
            onClick={() => onSaveAndPublish(patch())}
            disabled={working || targets.length === 0 || !!quizBlock}
            title={quizBlock ?? undefined}
            className="transition hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
          style={{ flex: '1 1 180px', minWidth: 0, minHeight: 42, padding: '10px 16px', fontSize: 13, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none', borderRadius: 9, cursor: 'pointer', boxShadow: `0 3px 0 ${navyDeep}` }}
          >
            {busy === `publish:${plan.id}`
              ? 'Publishing…'
              : plan.status === REMEDIATION_PUBLISHED
                ? 'Save & re-publish'
                : 'Save & publish'}
          </button>
          <button
            onClick={() => onSave(patch())}
            disabled={working}
            className="transition hover:brightness-95 disabled:opacity-50"
          style={{ flex: '1 1 150px', minWidth: 0, minHeight: 42, padding: '10px 16px', fontSize: 13, fontWeight: 700, fontFamily: sans, color: navy, background: '#FFFFFF', border: `1px solid rgba(14,42,92,0.25)`, borderRadius: 9, cursor: 'pointer' }}
          >
            {busy === `save:${plan.id}` ? 'Saving…' : 'Save draft'}
          </button>
        </div>
      </div>
    </div>
    {assessmentReview && <Modal
      size="xl"
      title={`${assessmentReview.readOnly ? 'Published' : 'Review'} · ${assessmentReview.title}`}
      subtitle={`${assessmentReview.stage === 'guided_practice' ? 'Guided Practice' : assessmentReview.stage === 'independent_practice' ? 'Independent Practice' : assessmentReview.stage === 'reassessment' ? 'Reassessment' : 'Practice Quiz'} · changes are not applied until you choose Apply.`}
      onClose={() => { if (!working && !regenerating) { setAssessmentReview(null); setAssessmentReviewError(null) } }}
      closeOnBackdrop={false}
      footer={<div className="flex justify-end gap-3">
        <button type="button" onClick={() => { setAssessmentReview(null); setAssessmentReviewError(null) }} disabled={working || regenerating} className="rounded-lg border px-4 py-2.5 text-sm font-semibold disabled:opacity-50">Close without applying</button>
        {!assessmentReview.readOnly && <button type="button" onClick={() => regenerateAssessment(assessmentReview.stage)} disabled={regenerating || working} className="rounded-lg border px-4 py-2.5 text-sm font-bold disabled:opacity-50">{regenerating ? 'Generating…' : 'Regenerate'}</button>}
        {!assessmentReview.readOnly && <button type="button" onClick={applyAssessment} disabled={working || regenerating} className="rounded-lg px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50" style={{ background: navy }}>{applyingAssessment ? 'Applying…' : 'Apply as private draft'}</button>}
      </div>}
    >
      <AssessmentReviewError message={assessmentReviewError} />
      {assessmentReview.readOnly && <p className="mx-7 mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">This assessment is published for the assigned students and is read-only.</p>}
      <div className="px-7 py-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 text-sm text-slate-600">{assessmentReview.questions.length} questions · {assessmentReview.questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0)} points · answers are visible only to you in this review.</p>
          {assessmentReview.allocation?.counts && <p className="m-0 text-xs font-semibold text-slate-600">Balanced allocation is checked when you apply.</p>}
        </div>
        {assessmentReview.questions.map((question, index) => <QuestionCard
          key={question._key}
          q={question}
          index={index}
          update={(change) => setAssessmentReview((current) => ({ ...current, questions: current.questions.map((item, itemIndex) => itemIndex === index ? { ...item, ...change } : item) }))}
          remove={() => {}}
          moveUp={() => {}}
          moveDown={() => {}}
          saveToBank={async () => {}}
          showBankAction={false}
          showStructureActions={false}
        />)}
      </div>
    </Modal>}
    </>
  )
}

export default function ScaffoldTopicsPage() {
  const { classId } = useParams()
  const navigate = useNavigate()
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(null)
  const [recoveringPlan, setRecoveringPlan] = useState(null)
  const [error, setError] = useState(null)
  const [editingPlan, setEditingPlan] = useState(null)
  const assessmentApplies = useRef(new Map())
  const [searchParams, setSearchParams] = useSearchParams()

  const { data, isLoading, isError } = useQuery({
    queryKey: ['fs-scaffolds', classId],
    queryFn: () => loadScaffolds(classId),
  })
  const bloomPerformance = data ? aggregateBloomPerformance(data) : null

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['fs-scaffolds', classId] })

  const planToRestore = searchParams.get('editPlan')
  const restoredPlan = data?.remediation?.plans?.find((item) => item.id === planToRestore)
  const activeEditingPlan = editingPlan ?? restoredPlan

  function closePlanEditor() {
    setEditingPlan(null)
    if (searchParams.has('editPlan')) {
      const next = new URLSearchParams(searchParams)
      next.delete('editPlan')
      setSearchParams(next, { replace: true })
    }
  }

  /**
   * Start a remediation for a weak topic.
   *
   * Creates the plan as a DRAFT and opens the editor. It does not navigate to
   * the quiz builder: that was the old behaviour, and it meant the only thing a
   * teacher could edit or publish was the quiz. The plan is what carries the
   * guidance and the target list, and it stays invisible to students until
   * published.
   */
  async function startRemediation(topic, mode = 'evidence') {
    setBusy(topic.id)
    setError(null)
    try {
      const targets = scaffoldRecipients({
        mode, focusId, focusIsEligible: !!focusId && !!data.rosterIds?.includes(focusId) && !!data.nameById?.[focusId],
        topicAffectedIds: topic.affectedIds ?? [], rosterIds: data.rosterIds ?? [],
      })
      if (targets == null) throw new Error('The selected student is no longer in this class roster. Clear the student filter and try again.')
      const targetScores = targets.map((id) => topic.evidenceByStudent?.[id]).filter((score) => typeof score === 'number' && Number.isFinite(score))
      const recordedMastery = targetScores.length ? Math.round(targetScores.reduce((sum, score) => sum + score, 0) / targetScores.length) : null
      const ref = await createRemediationPlan({
        classId,
        teacherId: profile.id,
        topicId: topic.id,
        topicTitle: topic.title,
        targetStudentIds: targets,
        mastery: mode === 'teacher' ? null : recordedMastery,
        curriculumRefs: topic.curriculum ?? [],
      })
      await refresh()
      setEditingPlan(newRemediationPlanEditorState(ref.id, {
        classId,
        teacherId: profile.id,
        topicId: topic.id,
        topicTitle: topic.title,
        targetStudentIds: targets,
        mastery: mode === 'teacher' ? null : recordedMastery,
        curriculumRefs: topic.curriculum ?? [],
      }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  /**
   * Generate a practice quiz for a plan's topic and attach it.
   *
   * Returns the new quiz id instead of navigating. Navigating away was what
   * made remediation feel like a quiz: the teacher lost the plan they were
   * building and landed in the quiz editor with no way back to it.
   */
  async function buildPack(topic, plan = null, targetedEvidence = null, stage = 'reassessment', review = null) {
    setBusy(plan ? `quiz:${plan.id}:${stage}` : topic.id)
    setError(null)
    try {
      const educationalContext = classEducationalContext(data?.clazz)
      // A plan carries only the topic's id and title; the objectives live on
      // the syllabus topic this page already loaded.
      const fallbackObjectives = topic.objectives ?? data?.topics?.find((t) => t.id === topic.id)?.objectives ?? []
      const fallbackConfig = remediationPracticeConfig(targetedEvidence, 10)
      const evidenceInstructions = remediationEvidenceInstructions(targetedEvidence)
      const existingQuestionTexts = remediationAssessmentStems(plan, data?.quizzes ?? [])
      const generationContext = remediationGenerationContext({
        review,
        fallback: {
          topic: topic.title,
          objectives: fallbackObjectives,
          bloomsLevels: fallbackConfig.bloomsLevels,
          bloomAllocation: fallbackConfig.bloomAllocation,
        },
        plan,
        stage,
        existingQuestionTexts,
        evidenceInstructions,
      })
      const generationInputs = generationContext.generationInputs
      if (generationInputs.bloomIssue) throw new Error(generationInputs.bloomIssue)
      const practiceConfig = {
        ...fallbackConfig,
        types: generationInputs.bloomsLevels.includes('create')
          ? ['essay']
          : generationInputs.bloomsLevels.includes('evaluate')
            ? ['short_answer']
            : ['mcq'],
        bloomsLevels: generationInputs.bloomsLevels,
        bloomAllocation: generationInputs.bloomAllocation,
      }
      // Applying is the existing topic-only practice default. It does not
      // assign a Bloom weakness when snapshots are absent; the request remains
      // structured so the approved quotas and generated-tag checks still run.
      const stageLabel = stage === 'guided_practice' ? 'Guided Practice'
        : stage === 'independent_practice' ? 'Independent Practice'
          : stage === 'reassessment' ? 'Reassessment' : null
      const quiz = await generateQuiz({
        topic: generationInputs.topic,
        topicId: topic.id ?? null,
        objectives: generationInputs.objectives,
        ...educationalContext,
        numQuestions: 10,
        types: practiceConfig.types,
        bloomsLevels: practiceConfig.bloomsLevels,
        bloomAllocation: practiceConfig.bloomAllocation,
        difficulty: 'medium',
        instructions: generationContext.instructions,
        hints: { subject: data?.clazz?.subject, ...(!practiceConfig.usedRecordedBloomLevels ? { targetLevel: 'apply' } : {}) },
      })
      const questions = attachReviewedTopicMetadata(draftToQuestions(quiz), review, topic.id, topic.title)
      if (plan && existingQuestionTexts.length) {
        if (questions.some((question) => duplicateQuestionStem(question.text, existingQuestionTexts))) {
          throw new Error('The generated assessment repeated an existing question. The draft was not saved; review the existing questions before trying again.')
        }
      }
      const stageTitle = `Remediation · ${topic.title}${stageLabel ? ` · ${stageLabel}` : ''}`
      if (plan) {
        return {
          title: stageTitle,
          questions,
          allocation: { levels: practiceConfig.bloomsLevels, counts: practiceConfig.bloomAllocation },
        }
      }
      // The id is minted here rather than by addDoc: the answer key lands in
      // `quiz_keys/{id}` (Group 7), so the quiz id has to be known before the
      // write, not handed back by it.
      const ref = doc(collection(db, 'quizzes'))
      const quizFields = {
        // The ordinary quiz document is only a stage shell; question text is
        // stored separately and server-released after assignment checks.
        class_ids: [classId],
        teacher_id: profile.id,
        title: stageTitle,
        status: 'draft',
        instructions: '',
        time_limit_minutes: null,
        attempts_allowed: 1,
        shuffle_questions: false,
        prevent_backtracking: false,
        opens_at: null,
        closes_at: null,
        generated_by: 'ai_generated',
        topic_id: topic.id,
        ai_source: 'anthropic',
        created_at: serverTimestamp(),
        ...(plan && ['guided_practice', 'independent_practice', 'reassessment'].includes(stage)
          ? { remediation_plan_id: plan.id, remediation_stage: stage }
          : {}),
      }
      await writeQuizWithKey(ref.id, quizFields, questions, {
        teacherId: profile.id,
        schoolId: profile.school_id ?? null,
      })

      // No plan in hand (topic has no remediation yet) — the quiz is still
      // useful on its own, so behave as before and open the builder.
      navigate(`/teacher/quizzes/${ref.id}`)
      return ref.id
    } catch (err) {
      setError(err.message)
      if (plan) throw err
      return null
    } finally {
      setBusy(null)
    }
  }

  async function buildMaterials(plan, evidence, objectives = []) {
    setBusy(`materials:${plan.id}`)
    setError(null)
    try {
      // The plan's snapshot first; an older plan without one uses the topic's current matches.
      const curriculumRefs = plan.curriculum_refs?.length
        ? plan.curriculum_refs
        : (data?.topics ?? []).find((t) => t.id === plan.topic_id)?.curriculum ?? []
      const relatedTopics = (data?.topics ?? []).find((t) => t.id === plan.topic_id)?.relatedTopics ?? []
      return await generateScaffoldMaterials(scaffoldMaterialRequest({ plan, evidence, objectives, clazz: data?.clazz, curriculumRefs, relatedTopics }))
    } catch (err) {
      setError(err.message)
      throw err
    } finally {
      setBusy(null)
    }
  }

  async function runPlanAction(plan, action, fn) {
    setBusy(`${action}:${plan.id}`)
    setError(null)
    try {
      await fn()
      await refresh()
      return true
    } catch (err) {
      setError(err.message)
      return false
    } finally {
      setBusy(null)
    }
  }

  const header = (
    <div className="mb-[22px] flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-[clamp(26px,3.5vw,32px)]" style={{ ...serif, lineHeight: 1.1, letterSpacing: '-0.01em', margin: '0 0 4px', color: ink, display: 'flex', alignItems: 'center' }}>
          Scaffold Topics
          <InfoTooltip label="What this tab is for">
            Recorded topic performance from syllabus-linked assessments. Create evidence-based
            support from recorded gaps, or start teacher-selected support without claiming a score.
          </InfoTooltip>
        </h1>
      </div>
    </div>
  )

  if (isLoading) return <SkeletonList count={5} height={72} label="Loading scaffold topics" />
  if (isError || !data) return <p style={{ color: red }}>Class not found.</p>

  /* Arriving from Performance carries the selected student in the URL. */
  const focusId = searchParams.get('student')
  const focusName = focusId && data.rosterIds?.includes(focusId) ? data.nameById?.[focusId] : null
  const invalidFocus = !!focusId && !focusName
  const allRows = data.rows ?? []
  const matchingRows = focusName ? allRows.filter((r) => (r.affectedIds ?? []).includes(focusId)) : allRows
  const hasMatching = focusName ? matchingRows.length > 0 : true
  const rows = hasMatching ? matchingRows : allRows
  const { linkedQuizzes } = data
  const threshold = data.threshold ?? masteryThreshold(null)
  const focusBanner = (focusName || invalidFocus) && (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3" style={{ background: 'rgba(245,197,24,0.1)', border: '1px solid rgba(245,197,24,0.4)', borderRadius: 12, padding: '10px 14px' }}>
      <span role={invalidFocus ? 'alert' : undefined} style={{ fontSize: 13.5, color: ink }}>
        {invalidFocus ? 'This student link is invalid or no longer belongs to this class. Clear the filter before creating scaffolding.' : <>
        {hasMatching ? (
          <>
            Showing the {rows.length} topic{rows.length === 1 ? '' : 's'} where <strong>{focusName}</strong> is below mastery (best score under {threshold}%, this class's pass mark).
          </>
        ) : (
          <>
            <strong>{focusName}</strong> has no recorded quiz failure on the tracked topics yet. Showing all {allRows.length} topics so you can choose teacher-selected learning support.
          </>
        )}</>}
      </span>
      <button onClick={() => setSearchParams({})} style={{ fontSize: 12.5, fontWeight: 700, color: navy, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
          {invalidFocus ? 'Clear student filter' : hasMatching ? 'Show all topics' : 'Clear filter'}
      </button>
    </div>
  )
  if (invalidFocus) return <div>{header}{focusBanner}</div>
  // When a student is focused, any topic where they are affected belongs in "needs" for that student!
  const needs = rows.filter((r) => focusName
    ? (r.affectedIds ?? []).includes(focusId)
    : topicBand(r, threshold) === 'needs').sort((a, b) => shareOf(a) - shareOf(b))
  const developing = rows.filter((r) => !(focusName && (r.affectedIds ?? []).includes(focusId)) && topicBand(r, threshold) === 'developing').sort((a, b) => shareOf(a) - shareOf(b))
  const mastered = rows.filter((r) => !(focusName && (r.affectedIds ?? []).includes(focusId)) && topicBand(r, threshold) === 'mastered').sort((a, b) => shareOf(b) - shareOf(a))

  // Topics in the syllabus that do not yet have quiz/assessment attempts:
  const untrackedSyllabusTopics = (data.topics ?? []).filter((t) => !allRows.some((r) => r.id === t.id))

  if (rows.length === 0 && untrackedSyllabusTopics.length === 0) {
    return (
      <div>
        {header}
        {focusBanner}
        <div className="text-center" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: 40 }}>
          <p style={{ color: muted, margin: '0 0 6px' }}>No topic mastery yet.</p>
          <p style={{ fontSize: 13, color: faint, margin: 0, maxWidth: 520, marginInline: 'auto', lineHeight: 1.5 }}>
            Create a syllabus and generate quizzes linked to its topics to see mastery here.
          </p>
          <Link to="/teacher/quizzes" className="mt-4 inline-flex transition hover:brightness-110" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 20px', fontSize: 14, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, borderRadius: 11, textDecoration: 'none', boxShadow: `0 3px 0 ${navyDeep}` }}>
            Go to Quizzes
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="mb-[22px] flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[clamp(26px,3.5vw,32px)]" style={{ ...serif, lineHeight: 1.1, letterSpacing: '-0.01em', margin: '0 0 4px', color: ink, display: 'flex', alignItems: 'center' }}>
            Scaffold Topics
            <InfoTooltip label="What this tab is for">
              Recorded topic performance from syllabus-linked assessments. Create evidence-based
              support from recorded gaps, or start teacher-selected support without claiming a score.
            </InfoTooltip>
          </h1>
        </div>
        <div className="inline-flex items-center gap-2.5" style={{ padding: '10px 14px', background: 'rgba(63,169,245,0.08)', border: '1.5px solid rgba(63,169,245,0.3)', borderRadius: 11 }}>
          <span style={{ color: blueText, display: 'inline-flex' }}><Sparkles className="h-3.5 w-3.5" /></span>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: blueText }}>{rows.length} topics from {linkedQuizzes} linked quiz{linkedQuizzes === 1 ? '' : 'zes'}</span>
        </div>
      </div>

      {error && (
        <p role="alert" className="mb-4" style={{ fontSize: 13, color: red, background: 'rgba(192,57,43,0.07)', border: '1px solid rgba(192,57,43,0.3)', borderRadius: 10, padding: '10px 12px' }}>{error}</p>
      )}

      {focusBanner}

      {(data.topics ?? []).length > 0 && (
        <section className="mb-[22px] rounded-xl border p-4" style={{ borderColor: 'rgba(63,169,245,0.3)', background: 'rgba(63,169,245,0.04)' }}>
          <SectionHead dot={blueText} title="Teacher-selected support" note="Choose a syllabus topic; no assessment evidence is claimed" />
          <p style={{ fontSize: 12.5, color: muted, margin: '0 0 12px' }}>{focusName ? `Support will initially target ${focusName}; clear the student filter to choose recipients.` : 'This starts a private learning-support draft. Choose eligible recipients in the editor before publishing.'}</p>
          <div className="flex flex-wrap gap-2">{data.topics.map((topic) => {
            const existing = (data.remediation?.plans ?? []).find((plan) => plan.topic_id === topic.id)
            return <button key={topic.id} type="button" disabled={busy === topic.id || invalidFocus} onClick={() => existing ? setEditingPlan(existing) : startRemediation(topic, 'teacher')} className="rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50" style={{ color: navy, borderColor: 'rgba(14,42,92,0.2)', background: '#FFFFFF' }}>Teacher-selected: {topic.title}</button>
          })}</div>
        </section>
      )}

      {/* count strip */}
      <div className="mb-[22px] grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <MetricCard label="Topics tracked" value={rows.length} tint="rgba(14,42,92,0.07)" />
        <MetricCard label="Needs scaffolding" value={needs.length} sub={`under ${CLASS_DEVELOPING_SHARE}% of students mastered`} valueColor={red} tint="rgba(192,57,43,0.07)" />
        <MetricCard label="Developing" value={developing.length} sub={`${CLASS_DEVELOPING_SHARE}–${CLASS_MASTERED_SHARE - 1}% of students mastered`} valueColor={goldDeep} tint="rgba(245,197,24,0.15)" />
        <MetricCard label="Mastered" value={mastered.length} sub={`${CLASS_MASTERED_SHARE}%+ of students mastered`} valueColor={green} tint="rgba(31,138,91,0.1)" />
      </div>
      <p style={{ fontSize: 12.5, color: muted, margin: '-10px 0 22px' }}>
        A student has mastered a topic when their best score on it is at least <strong style={{ color: ink }}>{threshold}%</strong>, this class's pass mark. A topic is mastered when {CLASS_MASTERED_SHARE}% of the students with a score have.
      </p>

      {/* needs scaffolding */}
      {needs.length > 0 && (
        <div className="mb-[22px]">
          <SectionHead dot={red} title="Needs scaffolding" note={`${needs.length} topic${needs.length === 1 ? '' : 's'} · urgent`} />
          <div className="flex flex-col gap-3">
            {needs.map((t) => (
              <div key={t.id} style={{ background: '#FFFFFF', border: '1px solid rgba(192,57,43,0.25)', borderRadius: 16, padding: '20px 22px' }}>
                <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: ink }}>{t.title}</div>
                    {curriculumLabel(t.curriculum) && <div style={{ fontSize: 11.5, color: muted, marginTop: 3 }}>Curriculum: {curriculumLabel(t.curriculum)}</div>}
                    <div className="mt-1 flex items-center gap-2.5" style={{ fontSize: 12, color: muted }}>
                      <span style={{ ...mono, color: blueText, fontWeight: 600 }}>{t.moduleTitle}</span>
                      <span>·</span>
                      <span>{focusName ? 'Selected learner has recorded quiz-gap evidence' : `${t.studentsAffected} student${t.studentsAffected === 1 ? '' : 's'} need help`}</span>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ ...serif, fontSize: 26, lineHeight: 1, color: red }}>{t.classMastery ? `${t.classMastery.mastered} / ${t.classMastery.assessed}` : `${t.mastery}%`}</div>
                    <div style={{ ...mono, fontSize: 11, color: faint, marginTop: 4 }}>{t.classMastery ? `students mastered · avg ${t.classMastery.average}%` : 'class mastery'}</div>
                  </div>
                </div>
                <div style={{ height: 8, background: 'rgba(192,57,43,0.08)', borderRadius: 999, overflow: 'hidden', marginBottom: 16 }}>
                  <div style={{ width: `${shareOf(t)}%`, height: '100%', background: red, borderRadius: 999 }} />
                </div>
                <div style={{ marginTop: -8, marginBottom: 14 }}><TopicStudents row={t} nameById={data.nameById ?? {}} threshold={threshold} /></div>

                <div style={{ background: 'rgba(63,169,245,0.05)', border: '1px solid rgba(63,169,245,0.25)', borderRadius: 12, padding: '14px 16px' }}>
                  <div className="mb-2 flex items-center gap-2">
                    <span style={{ display: 'inline-grid', placeItems: 'center', width: 20, height: 20, borderRadius: 6, background: 'rgba(63,169,245,0.2)', color: blueText }}><Sparkles className="h-3 w-3" /></span>
                    <span style={{ fontSize: 11, fontWeight: 700, color: blueText, letterSpacing: '0.06em', textTransform: 'uppercase' }}>Suggested Intervention</span>
                  </div>
                  <div style={{ fontSize: 13.5, color: ink, lineHeight: 1.45, marginBottom: 10 }}>
                    Re-teach <strong>{t.title}</strong> with worked examples, then assign a targeted remediation quiz to the {t.studentsAffected} student{t.studentsAffected === 1 ? '' : 's'} below mastery.
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div style={{ fontSize: 12, color: muted }}>
                      <span style={{ fontWeight: 700, color: ink }}>{focusName ? 'Selected learner:' : 'Affected:'}</span> {focusName || t.affectedNames.slice(0, 4).join(' · ') || '—'}
                      {!focusName && t.affectedNames.length > 4 ? ` +${t.affectedNames.length - 4}` : ''}
                    </div>
                    {(() => {
                      // One remediation plan per topic. If one exists, this
                      // becomes the way back into it rather than a second copy.
                      const existing = (data.remediation?.plans ?? []).find(
                        (p) => p.topic_id === t.id,
                      )
                      if (existing) {
                        return (
                          <button
                            type="button"
                            onClick={() => setEditingPlan(existing)}
                            className="min-h-10 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E6FB0]"
                            style={{ padding: '9px 14px', fontSize: 12.5, fontWeight: 700, fontFamily: sans, color: navy, background: '#FFFFFF', border: `1.5px solid ${navy}`, borderRadius: 9, cursor: 'pointer' }}
                          >
                            {existing.status === REMEDIATION_PUBLISHED
                              ? 'Edit remediation (published)'
                              : 'Edit remediation (draft)'}
                          </button>
                        )
                      }
                      return (
                        <button
                          onClick={() => startRemediation(t, 'evidence')}
                          disabled={busy === t.id || invalidFocus}
                          className="min-h-10 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E6FB0] disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ padding: '9px 14px', fontSize: 12.5, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none', borderRadius: 9, cursor: 'pointer', boxShadow: `0 2px 0 ${navyDeep}` }}
                        >
                          {busy === t.id ? 'Creating…' : 'Create remediation'}
                        </button>
                      )
                    })()}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}


      {/* developing */}
      {developing.length > 0 && (
        <div className="mb-[22px]">
          <SectionHead dot={gold} title="Developing" note={`${developing.length} topic${developing.length === 1 ? '' : 's'} · watch`} />
          <div className="overflow-x-auto" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16 }}>
            {developing.map((t) => (
              <div key={t.id} className="grid items-center gap-4 min-w-[720px]" style={{ gridTemplateColumns: '1fr 160px 110px 240px 120px', padding: '14px 22px', borderBottom: '1px solid rgba(14,42,92,0.05)' }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>{t.title}{curriculumLabel(t.curriculum) && <div style={{ fontSize: 11.5, color: muted, marginTop: 2, fontWeight: 400 }}>Curriculum: {curriculumLabel(t.curriculum)}</div>}</div>
                <div style={{ ...mono, fontSize: 12, color: blueText, fontWeight: 600 }}>{t.moduleTitle}</div>
                <div style={{ fontSize: 12, color: muted }}>{t.studentsAffected} below {threshold}%</div>
                <div style={{ textAlign: 'right' }}><ClassMasteryFigure row={t} color={goldDeep} /></div>
                <div style={{ height: 6, background: 'rgba(14,42,92,0.07)', borderRadius: 999, overflow: 'hidden' }}>
                  <div style={{ width: `${shareOf(t)}%`, height: '100%', background: gold, borderRadius: 999 }} />
                </div>
                <div style={{ gridColumn: '1 / -1' }}><TopicStudents row={t} nameById={data.nameById ?? {}} threshold={threshold} /></div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* untracked syllabus topics ready to scaffold */}
      {untrackedSyllabusTopics.length > 0 && (
        <div className="mb-[22px]">
          <SectionHead dot={blueText} title="Syllabus topics" note={`${untrackedSyllabusTopics.length} topic${untrackedSyllabusTopics.length === 1 ? '' : 's'} · ready for remediation`} />
          <div className="flex flex-col gap-3">
            {untrackedSyllabusTopics.map((t) => (
              <div key={t.id} style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: '20px 22px' }}>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: ink }}>{t.title}</div>
                    {curriculumLabel(t.curriculum) && <div style={{ fontSize: 11.5, color: muted, marginTop: 3 }}>Curriculum: {curriculumLabel(t.curriculum)}</div>}
                    <div className="mt-1 flex items-center gap-2.5" style={{ fontSize: 12, color: muted }}>
                      <span style={{ ...mono, color: blueText, fontWeight: 600 }}>{t.moduleTitle}</span>
                      <span>·</span>
                      <span>No quiz scores tracked yet</span>
                    </div>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => startRemediation(t, 'teacher')}
                      disabled={busy === t.id || invalidFocus}
                      className="min-h-10 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E6FB0] disabled:opacity-50 disabled:cursor-not-allowed"
                      style={{ padding: '9px 14px', fontSize: 12.5, fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none', borderRadius: 9, cursor: 'pointer', boxShadow: `0 2px 0 ${navyDeep}` }}
                    >
                      {busy === t.id ? 'Creating…' : 'Create remediation'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* remediation plans — the edit/publish surface */}
      <RemediationPanel
        plans={data.remediation?.plans ?? []}
        legacy={data.remediation?.legacy ?? []}
        nameById={data.nameById ?? {}}
        attemptsByQuiz={data.attemptsByQuiz ?? {}}
        quizzes={data.quizzes ?? []}
        busy={busy}
        onEdit={setEditingPlan}
        onRecover={setRecoveringPlan}
        onPublish={(plan) =>
          runPlanAction(plan, 'publish', () => publishRemediation(plan))
        }
        onUnpublish={async (plan) => {
          if (!(await confirmDialog({
            title: `Withdraw "${plan.title}"?`,
            message: `${plan.assignments?.length ?? 0} student(s) lose access to it immediately. The plan itself is kept and can be published again.`,
            confirmLabel: 'Withdraw',
            tone: 'danger',
          }))) return
          runPlanAction(plan, 'unpublish', () => unpublishRemediation(plan))
        }}
        onDelete={async (plan) => {
          if (!(await confirmDialog({
            title: `Delete "${plan.title}"?`,
            message: 'It is removed from every student it was assigned to. This cannot be undone.',
            confirmLabel: 'Delete Plan',
            tone: 'danger',
            typeToConfirm: 'DELETE',
          }))) return
          runPlanAction(plan, 'delete', () => deleteRemediationPlan(plan))
        }}
      />

      {recoveringPlan && (
        <RecoverMarksModal
          plan={recoveringPlan}
          classId={classId}
          nameById={data.nameById ?? {}}
          teacherId={profile?.id}
          onClose={() => setRecoveringPlan(null)}
          onApplied={async (message) => {
            setRecoveringPlan(null)
            // Mastery on this page is computed from quiz attempts, not from
            // the record, so it will not move -- the refresh is for the plan
            // list and for anything else reading the class.
            await refresh()
            toast.success(message)
          }}
        />
      )}

      {activeEditingPlan && (
        <RemediationEditor
          plan={activeEditingPlan}
          quizzes={data.quizzes ?? []}
          attemptsByQuiz={data.attemptsByQuiz ?? {}}
          nameById={data.nameById ?? {}}
          rosterIds={data.rosterIds ?? []}
          busy={busy}
          onClose={closePlanEditor}
          onSave={async (patch) => {
            const ok = await runPlanAction(activeEditingPlan, 'save', () =>
              updateRemediationPlan(activeEditingPlan.id, patch),
            )
            if (ok) closePlanEditor()
          }}
          onSaveAndPublish={async (patch) => {
            const merged = { ...activeEditingPlan, ...patch }
            const ok = await runPlanAction(activeEditingPlan, 'publish', async () => {
              await updateRemediationPlan(activeEditingPlan.id, patch)
              await publishRemediation(merged)
            })
            if (ok) closePlanEditor()
          }}
          onGenerateQuiz={(stage, targetedEvidence, review) =>
            buildPack({ id: activeEditingPlan.topic_id, title: activeEditingPlan.topic }, activeEditingPlan, targetedEvidence, stage, review)
          }
          onApplyAssessment={async ({ id, stage, title, questions, allocation, settings }) => {
            return runSingleFlight(assessmentApplies, `${activeEditingPlan.id}:${stage}`, async () => {
              setBusy(`apply:${activeEditingPlan.id}:${stage}`)
              setError(null)
              try {
                const draft = await saveRemediationAssessmentDraft({
                  id,
                  plan: activeEditingPlan,
                  stage,
                  title,
                  questions,
                  allocation,
                  settings,
                })
                const field = stageQuizField(stage)
                const stagedUpdate = stage === 'legacy'
                  ? { [field]: draft.id }
                  : { [field]: draft.id, progression_version: 1 }
                await updateRemediationPlan(activeEditingPlan.id, stagedUpdate)
                setEditingPlan((current) => current?.id === activeEditingPlan.id ? { ...current, ...stagedUpdate } : current)
                await refresh()
              } catch (err) {
                setError(err.message || 'The reviewed assessment could not be saved. Try again.')
                throw err
              } finally {
                setBusy(null)
              }
            })
          }}
          syllabusTopics={data.topics ?? []}
          onGenerateMaterials={(targetedEvidence, objectives) => buildMaterials(activeEditingPlan, targetedEvidence, objectives)}
            onAutoSaveMaterials={async (materials) => {
              await updateRemediationPlan(activeEditingPlan.id, materials)
              setEditingPlan((current) => current?.id === activeEditingPlan.id ? { ...current, ...materials } : current)
            }}
          onViewQuiz={async (stage, patch) => {
            const quizId = activeEditingPlan[stageQuizField(stage)]
            if (!quizId) return
            setBusy(`save:${activeEditingPlan.id}`)
            setError(null)
            try {
              await updateRemediationPlan(activeEditingPlan.id, patch)
              await refresh()
              navigate(`/teacher/quizzes/${quizId}`, {
                state: { remediationReturn: { classId, planId: activeEditingPlan.id } },
              })
            } catch (err) {
              setError(err.message)
            } finally {
              setBusy(null)
            }
          }}
        />
      )}

      {/* mastered */}
      {mastered.length > 0 && (
        <div>
          <SectionHead dot={green} title="Mastered" note={`${mastered.length} topic${mastered.length === 1 ? '' : 's'} · on track`} />
          <div className="overflow-x-auto" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16 }}>
            {mastered.map((t) => (
              <div key={t.id} className="grid items-center gap-4 min-w-[720px]" style={{ gridTemplateColumns: '1fr 160px 240px 120px 90px', padding: '14px 22px', borderBottom: '1px solid rgba(14,42,92,0.05)' }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>{t.title}{curriculumLabel(t.curriculum) && <div style={{ fontSize: 11.5, color: muted, marginTop: 2, fontWeight: 400 }}>Curriculum: {curriculumLabel(t.curriculum)}</div>}</div>
                <div style={{ ...mono, fontSize: 12, color: blueText, fontWeight: 600 }}>{t.moduleTitle}</div>
                <div style={{ textAlign: 'right' }}><ClassMasteryFigure row={t} color={green} /></div>
                <div style={{ height: 6, background: 'rgba(14,42,92,0.07)', borderRadius: 999, overflow: 'hidden' }}>
                  <div style={{ width: `${shareOf(t)}%`, height: '100%', background: green, borderRadius: 999 }} />
                </div>
                <div style={{ textAlign: 'right' }}>
                  <button
                    type="button"
                    onClick={() => startRemediation(t, 'teacher')}
                    disabled={busy === t.id || invalidFocus}
                    className="transition hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{ padding: '6px 12px', fontSize: 11.5, fontWeight: 700, fontFamily: sans, color: navy, background: '#FFFFFF', border: `1px solid ${navy}`, borderRadius: 8, cursor: 'pointer' }}
                  >
                    Teacher-selected support
                  </button>
                </div>
                <div style={{ gridColumn: '1 / -1' }}><TopicStudents row={t} nameById={data.nameById ?? {}} threshold={threshold} /></div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 22 }}>
        <BloomsBreakdown performance={bloomPerformance} />
      </div>
    </div>
  )
}
