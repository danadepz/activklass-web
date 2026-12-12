import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { doc, getDoc, serverTimestamp } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { draftToQuestions, generateQuiz, QUIZ_TYPES } from '@/lib/ai'
import { classEducationalContext } from '@/lib/classForm'
import GenerationProgress from '@/components/ui/GenerationProgress'
import { deleteQuizWithKey, writeQuizWithKey } from '@/lib/quizAnswerKey'
import {
  deleteBankedQuestion,
  filterBankedQuestions,
  saveBankedQuestion,
  useBankedQuestions,
} from '@/hooks/useBankedQuestions'
import { withQuestionTopic } from '@/lib/questionBank'
import { newQuizState } from './quizLeaveGuard'
import { LIFECYCLE_TABS, classDeadline, hasClassDeadlines, lifecycleOf } from '@/lib/quizAttempts'
import { describeWindow, formatDay, formatTime, fromQuiz, parseWindowDate } from '@/lib/deliverables'
import { draftReadiness } from '@/lib/quizEditorChecks'
import { useAuth } from '@/context/useAuth'
import { ArrowRight, Plus, Trash, Edit, BookOpen, Lock } from '@/components/icons'
import { navy, navyDeep, ink, gold, goldDeep, green, red, line, serif, mono, sansFamily as sans } from '@/theme'
import { useTeacherClasses } from '@/hooks/useTeacherClasses'
import { useQuizzes } from '@/hooks/useQuizzes'
import { useQuizListAttempts } from '@/hooks/useQuizListAttempts'
import { quizListNotes, quizListSummary, quizProgress } from '@/lib/quizListStats'
import QuizClassPicker from './QuizClassPicker'
import { removeQuizFromAllRecords } from '@/hooks/useQuizRecordSync'
import { useSyllabi } from '@/hooks/useSyllabi'
import { publishedSyllabi } from '@/lib/syllabusStatus'
import { confirmDialog } from '@/components/ui/dialogs'
import { toast } from '@/components/ui/toast'
import { SkeletonList } from '@/components/ui/Skeleton'
import { useAsyncAction } from '@/components/ui/useAsyncAction'
import { useDialogBehavior } from '@/components/ui/useDialogBehavior'
import { useMySubscription } from '@/hooks/useMySubscription'
import { PaidPlanHint } from '@/components/SubscriptionBadge'
import { BLOOMS_LEVELS } from '@/components/BloomsBreakdown'
import {
  BALANCED_BLOOM_WEIGHTS, automaticBloomAllocation, BLOOMS_ORDER,
  questionTypeCompatibility, validateBloomAllocation,
} from '@/lib/bloomsAllocation'

/* T-260: the pill says where the quiz is in its life, not just its stored
   status -- closed by the teacher reads Closed, past its closing time reads
   Completed. Same lifecycleOf the tabs use. */
export function statusPillKey(quiz, now = Date.now()) {
  const phase = lifecycleOf(quiz, now)
  if (phase === 'past') return quiz.status === 'closed' ? 'closed' : 'completed'
  return phase
}
/* Lifecycle, not status. `status` alone put a quiz that opens next Monday and
   one that is open right now in the same bucket, which is the distinction a
   teacher on a Monday morning actually needs. LIFECYCLE_TABS derives it from
   opens_at / closes_at / status in lib/quizAttempts.js, so the student player
   and this list agree on what "open" means. */
const FILTERS = ['all', ...LIFECYCLE_TABS.map((t) => t.id)]
const FILTER_LABELS = {
  all: 'All',
  ...Object.fromEntries(LIFECYCLE_TABS.map((t) => [t.id, t.label])),
}
const FILTER_HINTS = Object.fromEntries(LIFECYCLE_TABS.map((t) => [t.id, t.hint]))
// T-143 (triplecookiemonster-198..201): one written sentence per tab, not a
// generated "Nothing <label> — <hint>." template.
export const FILTER_EMPTY_STATES = {
  ongoing: 'No quizzes are open for students right now.',
  scheduled: 'No scheduled quizzes yet.',
  draft: 'No draft quizzes yet.',
  past: 'No closed or completed quizzes yet.',
}

/* Bloom's Taxonomy, in canonical order. The teacher selects levels and the
   allocation is sent as structured counts; generated question tags remain
   editable in the quiz editor. */
export { BLOOMS_LEVELS }

/** "Level 1 – Remembering, Level 3 – Applying" in level order, or '' for none
 *  (an empty hint is dropped by buildQuizNotes, so the AI picks the level). */
export function bloomsHint(keys = []) {
  return BLOOMS_LEVELS.filter((b) => keys.includes(b.key))
    .map((b) => `Level ${b.level} – ${b.label}`)
    .join(', ')
}

const labelStyle = { display: 'block', fontSize: 13, fontWeight: 600, color: ink, marginBottom: 7 }
const fieldStyle = {
  width: '100%', padding: '12px 14px', fontSize: 14, fontFamily: sans, color: ink,
  background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10,
}
/* The question count the Generate dialog steps through. The same range as
   QUESTION_COUNT in lib/ai.js and the endpoint's clamp; generateQuiz
   clamps again, so the request can never leave it. */
const QUESTION_COUNT = { min: 1, max: 30 }

/* The Generate dialog's own label and field, as the prototype draws them. */
const PROTO_MUTED = '#4E5D78'
const protoLabel = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 700, color: ink }
const protoField = { height: 44, border: '1px solid #D5DAE5', borderRadius: 10, fontSize: 14, background: '#FFFFFF', color: ink, fontWeight: 500, width: '100%', boxSizing: 'border-box' }
const btnModalGhost = {
  padding: '12px 20px', fontSize: 14, fontWeight: 600, fontFamily: sans, color: '#3A4A6B',
  background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, cursor: 'pointer',
}
const btnModalPrimary = {
  display: 'inline-flex', alignItems: 'center', gap: 9, padding: '12px 20px', fontSize: 14,
  fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none',
  borderRadius: 10, cursor: 'pointer', boxShadow: `0 3px 0 ${navyDeep}`,
}

function GoldArrow() {
  return (
    <span style={{ display: 'inline-grid', placeItems: 'center', width: 20, height: 20, borderRadius: '50%', background: gold, color: navy }}>
      <ArrowRight className="h-3 w-3" />
    </span>
  )
}

function AlertBox({ children }) {
  return (
    <div role="alert" style={{ fontSize: 13, color: red, background: 'rgba(192,57,43,0.07)', border: '1px solid rgba(192,57,43,0.3)', borderRadius: 10, padding: '10px 12px' }}>
      {children}
    </div>
  )
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`

function totalPoints(questions) {
  return (questions ?? []).reduce((sum, q) => sum + (Number(q.points) || 0), 0)
}

function blankQuiz({ classIds, teacherId, title, generatedBy = 'manual', questions = [], extra = {} }) {
  return {
    class_ids: classIds,
    teacher_id: teacherId,
    title,
    status: 'draft',
    instructions: '',
    time_limit_minutes: null,
    attempts_allowed: 1,
    shuffle_questions: false,
    prevent_backtracking: false,
    opens_at: null,
    closes_at: null,
    assigned_to: 'all',
    generated_by: generatedBy,
    questions,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
    ...extra,
  }
}

export function GenerateQuizModal({ classes, onClose, initialClassId = '', initialTopicId = '' }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Generate a quiz with AI', closeOnBackdrop: false })
  const navigate = useNavigate()
  const { profile } = useAuth()
  const { locks } = useMySubscription()
  // No class is picked for the teacher (owner, 2026-09-13): the first class in
  // the list used to be, and a quiz landed on it by default. Only a class the
  // URL carried (the class page's "+ Add -> Quiz") arrives picked. Until one
  // is, every other field is greyed and inert -- the topics come from the
  // class, so nothing below it means anything before it.
  const openedWithClassId = initialClassId || ''
  const openedWithForm = {
    topic_id: initialTopicId,
    topic: '',
    count: 10,
    // Balanced weights are positive at all six levels, so all remain selected.
    blooms_levels: [...BLOOMS_ORDER],
    allocation_mode: 'automatic',
    bloom_allocation: { ...BALANCED_BLOOM_WEIGHTS },
    types: ['mcq', 'short_answer', 'essay'],
    // On by default: the bank exists to be reused, and a teacher who has to
    // opt in every time ends up with the empty bank we started with. It is
    // still a checkbox rather than automatic, because banking writes to a
    // list the teacher owns and a silent write is the wrong surprise.
    save_to_bank: true,
    // Free text the teacher types, forwarded to generateQuiz's own
    // `instructions` argument (T-96, andecobs-122). Not the quiz's
    // student-facing `instructions` field (that one lives on the quiz
    // document itself, in blankQuiz() below and the editor at
    // quizzes.$quizId.jsx) -- this shapes the draft only.
    extra_context: '',
  }
  const [selectedClassId, setSelectedClassId] = useState(openedWithClassId)
  const [form, setForm] = useState(openedWithForm)
  const [error, setError] = useState(null)
  const [generating, setGenerating] = useState(false)
  // Clear puts the dialog back to how it opened -- including a class or topic
  // Scaffold Topics pre-picked, which the teacher did not enter. Same control
  // as the Generate Syllabus dialog; disabled until something has changed.
  const needsClass = !selectedClassId
  const isUntouched =
    selectedClassId === openedWithClassId &&
    Object.keys(openedWithForm).every((k) => String(form[k]) === String(openedWithForm[k]))
  function clearForm() {
    setSelectedClassId(openedWithClassId)
    setForm(openedWithForm)
    setError(null)
  }
  const bloomsSelected = BLOOMS_LEVELS.filter((b) => (form.blooms_levels ?? []).includes(b.key))
  function toggleBloom(key) {
    setForm((f) => {
      const cur = f.blooms_levels ?? []
      const blooms_levels = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
      const manualAllocation = { ...f.bloom_allocation, [key]: cur.includes(key) ? 0 : Math.max(1, Number(f.bloom_allocation?.[key]) || 0) }
      return {
        ...f,
        blooms_levels,
        ...(f.allocation_mode === 'manual' ? { bloom_allocation: manualAllocation } : {}),
        ...(f.allocation_mode === 'automatic' ? {
          bloom_allocation: blooms_levels.length > 0 && blooms_levels.length <= Number(f.count)
            ? automaticBloomAllocation(Number(f.count), blooms_levels)
            : Object.fromEntries(BLOOMS_ORDER.map((level) => [level, 0])),
        } : {}),
      }
    })
  }
  // Labelled for teachers; the keys are what /api/quizzes/generate accepts.
  const TYPE_LABELS = {
    mcq: 'Multiple Choice',
    true_false: 'True / False',
    matching: 'Matching',
    short_answer: 'Short Answer',
    essay: 'Essay',
  }
  const TYPE_ORDER = Object.keys(TYPE_LABELS).filter((t) => QUIZ_TYPES.includes(t))
  // The count steps 1 to 30, the clamp generateQuiz and the endpoint share.
  // In Automatic the split follows it; in Manual the teacher's split stays.
  function setCount(next) {
    const count = Math.min(Math.max(next, QUESTION_COUNT.min), QUESTION_COUNT.max)
    setForm((f) => ({
      ...f,
      count,
      ...(f.allocation_mode === 'automatic' ? { bloom_allocation: f.blooms_levels.length > 0 && f.blooms_levels.length <= count ? automaticBloomAllocation(count, f.blooms_levels) : Object.fromEntries(BLOOMS_ORDER.map((level) => [level, 0])) } : {}),
    }))
  }
  const toggleType = (t) =>
    setForm((f) => {
      const next = f.types.includes(t) ? f.types.filter((x) => x !== t) : [...f.types, t]
      // generateQuiz throws on an empty list, and an empty list would make the
      // backend silently fall back to ['mcq', 'true_false'] anyway.
      return next.length ? { ...f, types: next } : f
    })
  const allocationError = validateBloomAllocation({
    count: Number(form.count), selectedLevels: form.blooms_levels,
    allocation: form.bloom_allocation,
  })
  const typeGuidance = questionTypeCompatibility(form.bloom_allocation, form.types)

  const { data: selectedClassMeta } = useQuery({
    queryKey: ['fs-class-meta-gen', selectedClassId],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'classes', selectedClassId))
      return snap.exists() ? snap.data() : null
    },
    enabled: !!selectedClassId,
  })

  // Load syllabus for the selected class to list topics. A syllabus lives in
  // two places (DATA-MODEL.md, rule 3): `syllabi/{syllabus_id}` first, then
  // the seed's `classes/{id}/syllabus/current` -- the same order the Scaffold
  // Topics page reads, so a quiz made here lands under a topic that page
  // shows. Reading only the first left a seeded class with an empty dropdown
  // and every quiz it generated unlinked from any topic.
  const { data: syllabus, isFetched: syllabusFetched } = useQuery({
    queryKey: ['fs-syllabus-gen', selectedClassId, selectedClassMeta?.syllabus_id],
    queryFn: async () => {
      if (selectedClassMeta?.syllabus_id) {
        const snap = await getDoc(doc(db, 'syllabi', selectedClassMeta.syllabus_id))
        if (snap.exists()) return snap.data()
      }
      const cur = await getDoc(doc(db, 'classes', selectedClassId, 'syllabus', 'current'))
      return cur.exists() ? cur.data() : null
    },
    enabled: !!selectedClassId && !!selectedClassMeta,
  })

  const topics = []
  if (syllabus?.modules) {
    syllabus.modules.forEach((m) => {
      if (m.topics) {
        m.topics.forEach((t) => {
          // Objectives travel with the request: they are the fence the model is
          // told to stay inside, and the reference the review screen flags
          // drifted questions against. The syllabus page writes
          // learning_objectives; older documents carry objectives.
          const objectives = (t.learning_objectives ?? t.objectives ?? [])
            .filter((o) => typeof o === 'string' && o.trim())
          topics.push({ id: t.id, label: `${m.title} · ${t.title}`, title: t.title, module_id: m.id, objectives })
        })
      }
    })
  }

  const pickedTopic = topics.find((t) => t.id === form.topic_id)
  // A topic that arrived on the URL (the class page's "+ Add -> Quiz") may
  // not be in the syllabus of the class picked here -- the same syllabus can
  // serve several classes, and a seeded class keeps its own copy. Say so
  // rather than silently showing the first option, and let the description
  // field back in so the teacher is not stuck.
  const topicMissing = !!form.topic_id && syllabusFetched && !pickedTopic

  async function generate(e) {
    e.preventDefault()
    if (needsClass) {
      setError('Pick a class first')
      return
    }
    if (allocationError || typeGuidance.some((issue) => issue.blocked)) {
      setError(allocationError || typeGuidance.find((issue) => issue.blocked)?.message)
      return
    }
    const picked = pickedTopic
    const educationalContext = classEducationalContext(selectedClassMeta)
    const topicText = (picked?.title || form.topic).trim()
    if (!topicText) {
      setError('Pick a syllabus topic or describe one')
      return
    }
    setGenerating(true)
    setError(null)
    try {
      const quiz = await generateQuiz({
        topic: topicText,
        topicId: picked?.id ?? null,
        objectives: picked?.objectives ?? [],
        ...educationalContext,
        numQuestions: form.count,
        types: form.types,
        instructions: form.extra_context,
        hints: {
          bloomsLevel: bloomsHint(form.blooms_levels ?? []),
          subject: selectedClassMeta?.subject,
          subjectCode: selectedClassMeta?.subject_code,
        },
        bloomAllocation: form.bloom_allocation,
        bloomsLevels: form.blooms_levels,
      })

      const quizId = newId()
      const questions = withQuestionTopic(draftToQuestions(quiz), {
        topicId: picked?.id ?? null,
        topicLabel: picked?.label ?? topicText,
      })
      const payload = blankQuiz({
        classIds: selectedClassId ? [selectedClassId] : [],
        teacherId: profile.id,
        title: quiz.title || `Quiz: ${topicText}`,
        generatedBy: 'ai_generated',
        questions,
        extra: {
          topic_id: picked?.id ?? null,
          topic_label: picked?.label ?? topicText,
          module_id: picked?.module_id || null,
          // Carried so the quiz editor can file its own 💾 saves under the
          // right syllabus folder; only this dialog knows which syllabus the
          // class is on.
          syllabus_id: selectedClassMeta?.syllabus_id || null,
          ai_source: quiz.source || null,
        },
      })

      // Group 7: the questions and their answer key go to two documents in
      // one batch -- `questions` is stripped on the way into `quizzes/{id}`
      // and the answers land in `quiz_keys/{id}` (lib/quizAnswerKey.js).
      const { questions: _q, ...quizFields } = payload
      await writeQuizWithKey(
        quizId,
        { ...quizFields, id: quizId },
        questions,
        { teacherId: profile.id, schoolId: profile.school_id ?? null },
      )

      // The Quiz Bank copy waits until the teacher keeps the quiz: the editor
      // opens it as a new quiz (quizLeaveGuard.js), and leaving it asks Save
      // as Draft or Discard. Banking here would leave a discarded quiz's
      // questions behind in the bank.
      const bank = form.save_to_bank && !locks.quizBank
        ? {
            topicId: picked?.id ?? null,
            topicLabel: picked?.label ?? topicText,
            syllabusId: selectedClassMeta?.syllabus_id || null,
          }
        : null
      navigate(`/teacher/quizzes/${quizId}`, { state: newQuizState(bank) })
    } catch (err) {
      setError(err.message)
      setGenerating(false)
    }
  }

  /* What each Bloom level asks of a student, in a line, under its tile. */
  const LEVEL_HINTS = {
    remember: 'Recall facts, terms and steps.',
    understand: 'Explain an idea in their own words.',
    apply: 'Use a method on a new problem.',
    analyze: 'Break a problem down and spot errors.',
    evaluate: 'Judge a choice and justify it.',
    create: 'Produce original work. Needs an essay question.',
  }
  /* Light to dark as the level rises; the same ramp the editor's Bloom panel uses. */
  const LEVEL_SHADES = { remember: '#C9D6EC', understand: '#9AB2DA', apply: '#6A8DC4', analyze: '#3F68A8', evaluate: '#1E4A8A', create: navy }
  const allocated = BLOOMS_ORDER.reduce((sum, level) => sum + Number(form.bloom_allocation[level] || 0), 0)
  function setAllocationMode(mode) {
    setForm((f) => ({
      ...f,
      allocation_mode: mode,
      ...(mode === 'automatic' ? { bloom_allocation: f.blooms_levels.length > 0 && f.blooms_levels.length <= Number(f.count) ? automaticBloomAllocation(Number(f.count), f.blooms_levels) : Object.fromEntries(BLOOMS_ORDER.map((level) => [level, 0])) } : {}),
    }))
  }
  function stepAllocation(key, delta) {
    setForm((f) => ({
      ...f,
      bloom_allocation: { ...f.bloom_allocation, [key]: Math.max(1, Math.min(Number(f.count), (Number(f.bloom_allocation[key]) || 0) + delta)) },
    }))
  }
  const pickedClass = classes.find((c) => c.id === selectedClassId)
  const stepHead = (n, title, hint) => (
    <div>
      <div className="flex items-baseline gap-2.5">
        <span style={{ fontSize: 12, fontWeight: 800, color: goldDeep }}>Step {n}</span>
        <span style={{ fontSize: 15, fontWeight: 800, color: ink }}>{title}</span>
      </div>
      {hint && <p style={{ fontSize: 12.5, color: PROTO_MUTED, margin: '4px 0 0', lineHeight: 1.5 }}>{hint}</p>}
    </div>
  )
  const segment = (on) => ({
    minHeight: 36, padding: '0 14px', border: 0, borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer',
    background: on ? navy : 'transparent', color: on ? '#FFFFFF' : '#3A4A6B',
  })
  const stepButton = { width: 44, height: 42, border: 0, background: '#FFFFFF', fontSize: 20, cursor: 'pointer', color: navy }
  const blocked = generating || needsClass || !!allocationError || typeGuidance.some((issue) => issue.blocked)
  const levelsLine = bloomsSelected.length === 0 ? 'None Selected' : `${bloomsSelected.length} ${bloomsSelected.length === 1 ? 'Level' : 'Levels'} Selected`

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <form {...panelProps} onSubmit={generate} style={{ margin: 'auto', width: '100%', maxWidth: 900, background: '#FFFFFF', borderRadius: 18, boxShadow: '0 24px 60px rgba(6,24,64,0.35)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '22px 26px', background: navy, color: '#FFFFFF', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexShrink: 0 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: gold }}>AI Draft · You Review Every Question</div>
            <h2 style={{ fontSize: 24, fontWeight: 800, margin: '6px 0 0', color: '#FFFFFF' }}>Generate Questions with AI</h2>
            <p style={{ fontSize: 13.5, color: '#DCE3F0', lineHeight: 1.55, margin: '6px 0 0' }}>
              With a syllabus topic picked, questions stay inside its learning objectives. Nothing
              reaches students until you review and publish it.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={generating}
            aria-label="Close"
            style={{ flex: 'none', width: 40, height: 40, borderRadius: 10, border: '1px solid rgba(255,255,255,0.35)', background: 'transparent', color: '#FFFFFF', fontSize: 18, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            ×
          </button>
        </div>
        <div style={{ padding: '24px 26px', overflowY: 'auto' }} className="flex flex-col gap-6">
          {error && <AlertBox>{error}</AlertBox>}

          <div>
            {stepHead(1, 'Class', 'Pick one class. The quiz is drafted for it, and its syllabus topics fill the list below.')}
            <div style={{ marginTop: 12, maxWidth: 580 }}>
              <QuizClassPicker
                classes={classes}
                value={selectedClassId}
                placeholder="Choose a Class"
                onChange={(id) => { setSelectedClassId(id); setForm(f => ({ ...f, topic_id: f.topic_id === initialTopicId ? f.topic_id : '' })) }}
              />
            </div>
            {needsClass && (
              <p role="status" style={{ fontSize: 12.5, fontWeight: 600, color: '#6B5200', margin: '10px 0 0' }}>
                Choose a class to unlock the rest of the form.
              </p>
            )}
          </div>

          {/* A native <fieldset disabled> greys and freezes every control
              inside it at once -- selects, inputs, the type chips and the
              bank checkbox -- with no per-field wiring to keep in step. */}
          <fieldset disabled={needsClass} className="flex flex-col gap-6" style={{ margin: 0, padding: 0, border: 0, minWidth: 0, opacity: needsClass ? 0.4 : 1, pointerEvents: needsClass ? 'none' : 'auto', transition: 'opacity 150ms' }}>
          {stepHead(2, 'What to Ask')}
          <div className="grid gap-4 sm:grid-cols-2" style={{ marginTop: -12 }}>
            <div className="flex flex-col gap-1.5">
              {needsClass ? null : topics.length > 0 ? (
                <>
                  <label style={protoLabel}>
                    Syllabus Topic
                    <select className="ak-input" value={form.topic_id} onChange={(e) => setForm((f) => ({ ...f, topic_id: e.target.value }))} style={{ ...protoField, padding: '0 10px', cursor: 'pointer' }}>
                      <option value="">— Describe a Topic Instead —</option>
                      {topics.map((t) => (
                        <option key={t.id} value={t.id}>{t.label}</option>
                      ))}
                    </select>
                  </label>
                  {pickedTopic && pickedTopic.objectives.length > 0 && (
                    <span style={{ fontSize: 12, fontWeight: 600, color: green }}>
                      {pickedTopic.objectives.length} learning {pickedTopic.objectives.length === 1 ? 'objective' : 'objectives'} found. Questions stay inside them.
                    </span>
                  )}
                  {/* The highest-drift case: with no objectives the model has only a
                      title to go on, and fills the gap with its own idea of the
                      subject -- which may not be what was taught. Said before
                      generating, because after it the flag has nothing to check. */}
                  {pickedTopic?.objectives.length === 0 && (
                    <span role="status" style={{ fontSize: 12, fontWeight: 600, color: goldDeep, lineHeight: 1.5 }}>
                      This topic has no learning objectives written, so the AI only has its title to go on
                      and may test things you did not teach. Add objectives on the Syllabus page first, or
                      review the draft closely.
                    </span>
                  )}
                  {topicMissing && (
                    <span role="status" style={{ fontSize: 12, fontWeight: 600, color: goldDeep, lineHeight: 1.5 }}>
                      The sub-module you came from is not in this class's syllabus. Pick the class it
                      belongs to, or describe the topic below.
                    </span>
                  )}
                  {!form.topic_id && (
                    <span style={{ fontSize: 12, fontWeight: 600, color: PROTO_MUTED }}>
                      Describe what was taught. Picking a syllabus topic keeps questions closer to the lesson.
                    </span>
                  )}
                </>
              ) : (
                <p style={{ fontSize: 12, color: PROTO_MUTED, margin: 0 }}>Tip: build a syllabus first and you can target its topics here.</p>
              )}
              {(!form.topic_id || topicMissing) && (
                <label style={{ ...protoLabel, marginTop: 6 }}>
                  Topic Description
                  <input className="ak-input" required={!form.topic_id} placeholder="e.g. Arithmetic sequences" value={form.topic} onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value }))} style={{ ...protoField, padding: '0 12px' }} />
                </label>
              )}
            </div>
            <div style={protoLabel}>
              Number of Questions
              <div className="inline-flex items-center overflow-hidden" style={{ border: '1px solid #D5DAE5', borderRadius: 10, width: 'max-content' }}>
                <button type="button" aria-label="Fewer Questions" disabled={Number(form.count) <= QUESTION_COUNT.min} onClick={() => setCount(Number(form.count) - 1)} style={stepButton}>−</button>
                <div role="status" style={{ minWidth: 70, textAlign: 'center', fontSize: 15, fontWeight: 800, color: ink }}>{form.count}</div>
                <button type="button" aria-label="More Questions" disabled={Number(form.count) >= QUESTION_COUNT.max} onClick={() => setCount(Number(form.count) + 1)} style={stepButton}>+</button>
              </div>
              <span style={{ fontSize: 12, fontWeight: 500, color: PROTO_MUTED }}>From {QUESTION_COUNT.min} to {QUESTION_COUNT.max}.</span>
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: ink }}>Question Types</div>
            <div className="flex flex-wrap gap-2" style={{ marginTop: 8 }}>
              {TYPE_ORDER.map((t) => {
                const on = form.types.includes(t)
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleType(t)}
                    aria-pressed={on}
                    className="transition hover:brightness-105"
                    style={{ fontSize: 13, fontWeight: 700, minHeight: 38, padding: '0 14px', borderRadius: 999, cursor: 'pointer', background: on ? navy : '#FFFFFF', color: on ? '#FFFFFF' : ink, border: `1px solid ${on ? navy : '#D5DAE5'}` }}
                  >
                    {TYPE_LABELS[t] ?? t}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Checkboxes, so a quiz can aim at more than one level. Native
              inputs keep keyboard and screen-reader behaviour for free; each
              tile is a label around its checkbox, so the whole tile toggles it. */}
          <fieldset style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <legend style={{ padding: 0, fontSize: 15, fontWeight: 800, color: ink, float: 'left' }}>Thinking Levels (Bloom's Taxonomy)</legend>
              <span role="status" style={{ fontSize: 12.5, fontWeight: 800, color: bloomsSelected.length ? navy : red }}>{levelsLine}</span>
            </div>
            <p style={{ clear: 'both', fontSize: 12.5, color: PROTO_MUTED, margin: '4px 0 0', lineHeight: 1.5 }}>
              Pick the levels the quiz should test. Lower levels check recall; higher levels ask students to reason and create.
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3" style={{ marginTop: 12 }}>
              {BLOOMS_LEVELS.map((b) => {
                const on = (form.blooms_levels ?? []).includes(b.key)
                return (
                  <label
                    key={b.key}
                    className="flex items-start gap-3 transition hover:brightness-[0.98]"
                    style={{ padding: '12px 14px', borderRadius: 12, cursor: 'pointer', background: on ? '#F3F6FC' : '#FFFFFF', border: `2px solid ${on ? navy : '#E3E6EE'}` }}
                  >
                    <input type="checkbox" checked={on} onChange={() => toggleBloom(b.key)} className="sr-only" />
                    <span aria-hidden style={{ flexShrink: 0, width: 34, height: 34, borderRadius: 9, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 14, background: on ? LEVEL_SHADES[b.key] : '#EEF1F7', color: on ? (b.level >= 3 ? '#FFFFFF' : navy) : '#5A6B82' }}>
                      {b.level}
                    </span>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 14, fontWeight: 800, color: ink }}>
                        <span className="sr-only">Level {b.level} – </span><span>{b.label}</span>
                      </span>
                      <span style={{ display: 'block', fontSize: 12, color: PROTO_MUTED, marginTop: 2, lineHeight: 1.4 }}>{LEVEL_HINTS[b.key]}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>

          <section aria-label="Question Split" style={{ border: '1px solid #E3E6EE', borderRadius: 14, padding: 18, background: '#FAFAF6' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div style={{ fontSize: 15, fontWeight: 800, color: ink }}>Question Split</div>
                <div style={{ fontSize: 12.5, color: PROTO_MUTED, marginTop: 2 }}>How many questions each level gets.</div>
              </div>
              <div role="group" aria-label="Split Mode" className="inline-flex gap-1" style={{ background: '#EEF1F7', borderRadius: 11, padding: 4 }}>
                <button type="button" aria-pressed={form.allocation_mode === 'automatic'} onClick={() => setAllocationMode('automatic')} style={segment(form.allocation_mode === 'automatic')}>Automatic</button>
                <button type="button" aria-pressed={form.allocation_mode === 'manual'} onClick={() => setAllocationMode('manual')} style={segment(form.allocation_mode === 'manual')}>Manual</button>
              </div>
            </div>
            <div aria-hidden className="flex overflow-hidden" style={{ height: 14, borderRadius: 999, background: '#EEF1F7', marginTop: 16 }}>
              {BLOOMS_ORDER.map((level) => {
                const value = Number(form.bloom_allocation[level] || 0)
                if (!value) return null
                return <div key={level} style={{ height: 14, width: `${(value / Math.max(allocated, Number(form.count))) * 100}%`, background: LEVEL_SHADES[level] }} />
              })}
            </div>
            <div className="flex flex-col" style={{ marginTop: 10 }}>
              {BLOOMS_LEVELS.map((level) => {
                const selected = form.blooms_levels.includes(level.key)
                const value = Number(form.bloom_allocation[level.key] ?? 0)
                const editable = form.allocation_mode === 'manual' && selected
                return (
                  <div key={level.key} className="grid items-center gap-3" style={{ gridTemplateColumns: '22px minmax(120px, 170px) minmax(0, 1fr) 130px', padding: '9px 0', borderBottom: '1px solid #EEF0F4', opacity: selected ? 1 : 0.4 }}>
                    <span aria-hidden style={{ width: 14, height: 14, borderRadius: 4, background: LEVEL_SHADES[level.key] }} />
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: ink }}>Level {level.level} · {level.label}</span>
                    <span aria-hidden style={{ height: 8, borderRadius: 999, background: '#EEF1F7', overflow: 'hidden' }}>
                      <span style={{ display: 'block', height: 8, borderRadius: 999, width: `${Math.min(100, (value / Math.max(1, Number(form.count))) * 100)}%`, background: LEVEL_SHADES[level.key] }} />
                    </span>
                    {editable ? (
                      <span className="inline-flex items-center overflow-hidden" style={{ justifySelf: 'end', border: '1px solid #D5DAE5', borderRadius: 9, background: '#FFFFFF' }}>
                        <button type="button" aria-label={`Fewer ${level.label} Questions`} onClick={() => stepAllocation(level.key, -1)} style={{ width: 34, height: 32, border: 0, background: '#FFFFFF', fontSize: 17, color: navy, cursor: 'pointer' }}>−</button>
                        <span style={{ minWidth: 36, textAlign: 'center', fontWeight: 800, fontSize: 14, color: ink }}>{value}</span>
                        <button type="button" aria-label={`More ${level.label} Questions`} onClick={() => stepAllocation(level.key, 1)} style={{ width: 34, height: 32, border: 0, background: '#FFFFFF', fontSize: 17, color: navy, cursor: 'pointer' }}>+</button>
                      </span>
                    ) : (
                      <span style={{ justifySelf: 'end', fontWeight: 800, fontSize: 15, color: navy }}>{value}</span>
                    )}
                  </div>
                )
              })}
            </div>
            <p role="status" style={{ margin: '12px 0 0', fontSize: 13, fontWeight: 700, color: allocationError ? red : green }}>
              {allocationError ?? `${allocated} of ${form.count} Questions Split`}
            </p>
          </section>

          {typeGuidance.length > 0 && (
            <div role="status" style={{ borderRadius: 12, padding: '14px 16px', background: '#FFF8DB', border: '1px solid #F1E2A6' }}>
              <div style={{ fontSize: 13.5, fontWeight: 800, color: '#6B5200' }}>Notes on Question Types</div>
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, listStyle: 'disc', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, lineHeight: 1.45 }}>
                {typeGuidance.map((issue) => <li key={issue.level} style={{ color: issue.blocked ? red : '#4A3A00' }}>{issue.message}</li>)}
              </ul>
            </div>
          )}

          <label style={protoLabel}>
            Extra Context for the AI (Optional)
            <textarea
              rows={2}
              placeholder="e.g. Emphasize word problems, avoid trick questions"
              value={form.extra_context}
              onChange={(e) => setForm((f) => ({ ...f, extra_context: e.target.value }))}
              style={{ ...protoField, height: 'auto', padding: '10px 12px', resize: 'vertical' }}
            />
            <span style={{ fontSize: 12, fontWeight: 500, color: PROTO_MUTED, lineHeight: 1.45 }}>
              Say what to focus on or leave out. This shapes the draft only and is not shown to students.
            </span>
          </label>

          {/* The bank is a paid-plan feature: a trial sees the option, greyed,
              and the generation itself goes ahead without banking. */}
          <label className="flex items-start gap-2.5" style={{ borderTop: '1px solid #E3E6EE', paddingTop: 16, cursor: locks.quizBank ? 'not-allowed' : 'pointer', opacity: locks.quizBank ? 0.55 : 1 }}>
            <input
              type="checkbox"
              checked={form.save_to_bank && !locks.quizBank}
              disabled={locks.quizBank}
              onChange={(e) => setForm((f) => ({ ...f, save_to_bank: e.target.checked }))}
              style={{ marginTop: 2, accentColor: navy, width: 15, height: 15, cursor: locks.quizBank ? 'not-allowed' : 'pointer' }}
            />
            <span>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: ink }}>
                Also Save These to My Quiz Bank
              </span>
              <span style={{ display: 'block', fontSize: 12, color: PROTO_MUTED, marginTop: 2 }}>
                Filed under this topic once you save the quiz. Questions already in your bank are skipped.
              </span>
            </span>
          </label>
          {locks.quizBank && <PaidPlanHint style={{ marginTop: 8 }} />}
          </fieldset>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5" style={{ padding: '16px 26px', borderTop: '1px solid #E3E6EE', background: '#FAFAF6', flexShrink: 0 }}>
          <span className="mr-auto" style={{ fontSize: 12.5, color: PROTO_MUTED }}>
            {pickedClass ? `Draft for ${pickedClass.subject ? `${pickedClass.section} · ${pickedClass.subject}` : pickedClass.section}${pickedTopic ? ` · ${pickedTopic.label}` : ''}` : 'No class chosen yet.'}
          </span>
          <button
            type="button"
            onClick={clearForm}
            disabled={generating || isUntouched}
            className="text-sm text-slate-500 underline-offset-2 hover:text-slate-700 hover:underline disabled:opacity-40 disabled:hover:no-underline"
          >
            Clear Form
          </button>
          <button type="button" onClick={onClose} disabled={generating} className="transition hover:brightness-105 disabled:opacity-50" style={{ minHeight: 44, padding: '0 18px', borderRadius: 10, border: '1px solid #D5DAE5', background: '#FFFFFF', fontWeight: 700, fontSize: 14, color: navy, cursor: 'pointer' }}>
            Cancel
          </button>
          <button type="submit" disabled={blocked} className="transition hover:brightness-105 disabled:cursor-not-allowed" style={{ minHeight: 44, padding: '0 22px', borderRadius: 10, border: 0, fontWeight: 800, fontSize: 14, cursor: 'pointer', background: blocked ? '#D5DAE5' : gold, color: blocked ? '#5A6B82' : ink }}>
            {generating ? 'Generating…' : needsClass ? 'Choose a Class First' : `Generate ${form.count} Questions`}
          </button>
        </div>
        {generating && (
          <GenerationProgress
            title="Creating Your Quiz"
            description="Preparing questions based on your topic and instructions."
          />
        )}
      </form>
    </div>
  )
}

export function CreateQuizModal({ classes, onClose }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Create a new quiz', closeOnBackdrop: false })
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [title, setTitle] = useState('')
  const [selectedClassIds, setSelectedClassIds] = useState([])
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const toggleClass = (id) => {
    setSelectedClassIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  async function create(e) {
    e.preventDefault()
    if (!title.trim()) {
      setError('Quiz title is required')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const quizId = newId()
      const payload = blankQuiz({
        classIds: selectedClassIds,
        teacherId: profile.id,
        title: title.trim(),
      })

      // No questions yet, but the key document is created anyway: it is what
      // carries the `teacher_id` the rules scope every later read and write
      // off, and an editor that had to create it on first save would have one
      // more failure mode than it needs.
      const { questions: _q, ...quizFields } = payload
      await writeQuizWithKey(
        quizId,
        { ...quizFields, id: quizId },
        [],
        { teacherId: profile.id, schoolId: profile.school_id ?? null },
      )

      navigate(`/teacher/quizzes/${quizId}`, { state: newQuizState() })
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <form {...panelProps} onSubmit={create} style={{ width: '100%', maxWidth: 460, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '24px 28px 20px', borderBottom: '1px solid rgba(14,42,92,0.07)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <h2 style={{ ...serif, fontSize: 22, margin: 0, color: ink }}>Create New Quiz</h2>
        </div>
        <div style={{ padding: '24px 28px', overflowY: 'auto' }} className="flex flex-col gap-4">
          {error && <AlertBox>{error}</AlertBox>}
          <div>
            <label style={labelStyle}>Quiz Title</label>
            <input className="ak-input" required placeholder="e.g. Chapter 1 Quiz" value={title} onChange={(e) => setTitle(e.target.value)} style={fieldStyle} />
          </div>
          <div>
            <label style={labelStyle}>Assign to Classes (Optional)</label>
            <div className="space-y-1.5 max-h-40 overflow-y-auto border border-slate-100 p-2 rounded-lg">
              {classes.map((clazz) => {
                const checked = selectedClassIds.includes(clazz.id)
                return (
                  <label key={clazz.id} className="flex items-center gap-2 p-1.5 hover:bg-slate-50 rounded cursor-pointer text-sm">
                    <input type="checkbox" checked={checked} onChange={() => toggleClass(clazz.id)} className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4" />
                    <span>{clazz.section} · {clazz.subject}</span>
                  </label>
                )
              })}
            </div>
            {/* T-151 (andecobs-216): this field hint used to restate the
                publish-time rule, which read as contradicting "(Optional)"
                above. Deleted on the owner's decision -- the rule still
                surfaces, clearly, from publish() below: an inline error and
                a toast naming both the rule and the control to use. */}
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, padding: '16px 28px', borderTop: '1px solid rgba(14,42,92,0.07)', background: 'rgba(14,42,92,0.02)', flexShrink: 0 }}>
          <button type="button" onClick={onClose} disabled={saving} className="transition hover:brightness-105" style={btnModalGhost}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className="transition hover:brightness-110" style={btnModalPrimary}>
            {saving ? 'Creating…' : 'Create Quiz'}
            <GoldArrow />
          </button>
        </div>
      </form>
    </div>
  )
}

/* The row as the prototype draws it: the coloured edge and the pill say where
   the quiz is in its life; the pill's own words are the prototype's (Open,
   Opens Soon), the key is still statusPillKey's. */
const CARD_STATUS = {
  draft: { label: 'Draft', accent: gold, bg: '#FFF6D1', fg: '#6B5200' },
  scheduled: { label: 'Opens Soon', accent: '#1E6FB0', bg: '#E6F0FA', fg: '#1E5A8F' },
  ongoing: { label: 'Open', accent: green, bg: '#E3F4EC', fg: '#166534' },
  closed: { label: 'Closed', accent: '#5A6B82', bg: '#EEF1F7', fg: '#3A4A6B' },
  completed: { label: 'Completed', accent: '#5A6B82', bg: '#EEF1F7', fg: '#3A4A6B' },
}
const CHIP = {
  navy: { background: '#EEF1F7', color: navy },
  gold: { background: '#FFF6D1', color: '#6B5200' },
  red: { background: '#FDECEA', color: '#9B2C20' },
}
const chipStyle = (tone) => ({ fontSize: 12, fontWeight: 600, padding: '4px 9px', borderRadius: 8, ...CHIP[tone] })
const cardButton = { minHeight: 40, padding: '0 14px', borderRadius: 10, fontWeight: 700, fontSize: 13, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }
const cardSecondary = { ...cardButton, border: '1px solid #D5DAE5', background: '#FFFFFF', color: navy }
const cardPrimary = { ...cardButton, border: 0, background: navy, color: '#FFFFFF' }

/** "2 days", "5 hours", "under an hour" until `ms`. */
function timeUntil(ms, now = Date.now()) {
  const hours = (ms - now) / 3600000
  if (hours >= 24) { const d = Math.round(hours / 24); return `${d} ${d === 1 ? 'day' : 'days'}` }
  if (hours >= 1) { const h = Math.round(hours); return `${h} ${h === 1 ? 'hour' : 'hours'}` }
  return 'under an hour'
}

/** A Firestore timestamp, a Date or an ISO string, as a Date; null otherwise. */
function asDate(value) {
  if (!value) return null
  const d = typeof value.toDate === 'function' ? value.toDate() : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

/* The block on the right of a row: one figure and its bar, by lifecycle.
   Submitted of expected while it is open, when it opens before then, the class
   average once it is over, and how ready a draft is to publish. `progress` is
   undefined while the attempts load, so the block says nothing it cannot
   vouch for yet. */
function QuizProgress({ quiz, progress }) {
  const phase = lifecycleOf(quiz)
  let label, text, pct = 0, bar = green, aria = null
  if (phase === 'draft') {
    const { done, total } = draftReadiness(quiz)
    label = 'Ready to Publish'; text = `${done} of ${total}`; pct = (done / total) * 100; bar = gold
  } else if (phase === 'scheduled') {
    const opens = parseWindowDate(quiz.opens_at)
    label = 'Opens In'; text = opens ? timeUntil(opens.getTime()) : '—'; bar = '#1E6FB0'
  } else if (!progress) {
    label = phase === 'past' ? 'Class Average' : 'Submitted'; text = 'Loading progress…'
  } else if (progress.expected === 0) {
    label = 'Submitted'; text = 'No students assigned yet'
  } else if (phase === 'past') {
    label = 'Class Average'; bar = navy
    text = progress.average === null ? 'No marks yet' : `${progress.average}%`
    pct = progress.average ?? 0
  } else {
    label = 'Submitted'; text = `${progress.submitted} of ${progress.expected}`
    pct = (progress.submitted / progress.expected) * 100
    aria = `${progress.submitted} of ${progress.expected} students submitted`
  }
  return (
    <>
      <div className="flex items-baseline justify-between gap-3" style={{ fontSize: 12.5 }}>
        <span style={{ color: '#4E5D78', fontWeight: 600 }}>{label}</span>
        <strong style={{ color: ink }}>{text}</strong>
      </div>
      <div role={aria ? 'img' : undefined} aria-label={aria ?? undefined} aria-hidden={aria ? undefined : true} style={{ height: 8, marginTop: 8, background: '#EEF1F7', borderRadius: 999, overflow: 'hidden' }}>
        <div style={{ width: `${Math.round(pct)}%`, height: 8, background: bar, borderRadius: 999 }} />
      </div>
    </>
  )
}

export function QuizCard({ quiz, classes, onDelete, progress }) {
  const [removeQuiz, removing] = useAsyncAction(() => onDelete(quiz.id))
  // Nothing in this client writes question_count / total_points -- only the Flask
  // model does, and quizzes are Firestore-direct here. Derive both from the
  // questions the list query already returned, and keep a stored value if one
  // exists (a quiz that came through the backend).
  const count = quiz.question_count ?? (quiz.questions?.length ?? 0)
  const points = quiz.total_points ?? totalPoints(quiz.questions)
  const pillKey = statusPillKey(quiz)
  const s = CARD_STATUS[pillKey] ?? CARD_STATUS.draft
  const phase = lifecycleOf(quiz)
  const isAi = quiz.generated_by === 'ai_generated'
  const isRemediation = typeof quiz.remediation_plan_id === 'string'
  const remediationLabel = quiz.remediation_stage === 'guided_practice' ? 'Remediation · Guided Practice'
    : quiz.remediation_stage === 'independent_practice' ? 'Remediation · Independent Practice'
      : quiz.remediation_stage === 'reassessment' ? 'Remediation · Reassessment' : 'Remediation · Practice Quiz'
  const remediationStatus = quiz.remediation_status === 'ready' ? 'Ready — awaiting remediation publication'
    : quiz.status === 'published' || quiz.status === 'closed' ? 'Published remediation' : 'Draft'
  const remediationClassId = quiz.class_ids?.[0] ?? quiz.class_id

  const assignedClasses = classes.filter((c) => (quiz.class_ids ?? []).includes(c.id))
  // The same sentence the student's dashboard and class page print for this
  // window (lib/deliverables.js), so "Due Fri 19 Sep, 11:59 PM" here is
  // exactly what they read. With a deadline per class there is no one
  // sentence true for every class: the line names the class that closes
  // first, a chip says the deadlines differ, and the tooltip lists each one.
  const perClassDeadlines = hasClassDeadlines(quiz)
  const firstToClose = perClassDeadlines
    ? [...assignedClasses].sort((a, b) => (classDeadline(quiz, a.id) ?? '\uffff').localeCompare(classDeadline(quiz, b.id) ?? '\uffff'))[0]
    : null
  const editedAt = phase === 'draft' ? asDate(quiz.updated_at) : null
  const when = editedAt
    ? `Edited ${formatDay(editedAt)}, ${formatTime(editedAt)}`
    : firstToClose
      ? `${firstToClose.section || firstToClose.id}: ${describeWindow(fromQuiz(quiz, { classId: firstToClose.id }))}`
      : describeWindow(fromQuiz(quiz, { classId: quiz.class_ids?.[0] ?? '' }))
  const windowTitle = perClassDeadlines
    ? assignedClasses.map((c) => `${c.section || c.id}: ${describeWindow(fromQuiz(quiz, { classId: c.id }))}`).join('\n')
    : "What students read for this quiz's window"
  // A quiz given to specific students says how many, so a five-student
  // make-up never reads like a whole-class quiz.
  const onlyFor = Array.isArray(quiz.assigned_to) ? quiz.assigned_to.length : null
  const subjects = [...new Set(assignedClasses.map((c) => c.subject).filter(Boolean))]
  const topicLine = [...subjects, quiz.topic_label].filter(Boolean).join(' · ')
  const published = quiz.status === 'published' || quiz.status === 'closed'
  const quizHref = `/teacher/quizzes/${quiz.id}`
  const remediationHref = isRemediation && !published
    ? `/teacher/classes/${remediationClassId}/scaffolds?editPlan=${encodeURIComponent(quiz.remediation_plan_id)}`
    : quizHref

  return (
    <article
      className="ak-card-hov relative flex flex-wrap items-center bg-white transition hover:shadow-md"
      style={{ gap: 18, padding: '18px 20px', borderRadius: 14, border: '1px solid #E3E6EE', borderLeft: `5px solid ${s.accent}` }}
    >
      <div style={{ flex: '999 1 380px', minWidth: 0 }}>
        <div className="flex flex-wrap items-center gap-2">
          <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', padding: '3px 9px', borderRadius: 999, background: s.bg, color: s.fg }}>
            {isRemediation ? remediationStatus : s.label}
          </span>
          {topicLine && <span style={{ fontSize: 12.5, color: '#4E5D78' }}>{topicLine}</span>}
        </div>
        <Link to={isRemediation ? remediationHref : quizHref} style={{ display: 'block', marginTop: 6, fontSize: 17, fontWeight: 800, color: ink, textDecoration: 'none', lineHeight: 1.3 }}>
          {quiz.title}
        </Link>
        <div className="flex flex-wrap gap-1.5" style={{ marginTop: 10 }}>
          {assignedClasses.length === 0 ? (
            <span data-chip="class" style={chipStyle('red')}>No Class Yet</span>
          ) : (
            assignedClasses.map((c) => (
              /* Section alone ("Newton") does not say what the quiz is for (T-36). */
              <span key={c.id} data-chip="class" style={chipStyle('navy')}>{c.subject ? `${c.section} · ${c.subject}` : c.section}</span>
            ))
          )}
          {perClassDeadlines && <span title={windowTitle} style={chipStyle('gold')}>Deadline Differs by Class</span>}
          {onlyFor !== null && <span style={chipStyle('gold')}>{onlyFor} {onlyFor === 1 ? 'Student' : 'Students'} Only</span>}
          <span data-chip="size" style={chipStyle('navy')}>{count} {count === 1 ? 'Question' : 'Questions'} · {points} pts</span>
          {quiz.attempts_unlimited && <span style={chipStyle('navy')}>Unlimited Attempts</span>}
          {progress?.toMark > 0 && <span style={chipStyle('red')}>{progress.toMark} to Mark</span>}
          {isAi && <span style={chipStyle('navy')}>AI-Generated</span>}
          {isRemediation && <span style={chipStyle('gold')}>{remediationLabel}</span>}
        </div>
      </div>

      <div style={{ flex: '1 1 220px', minWidth: 200 }}>
        <QuizProgress quiz={quiz} progress={progress} />
        <div title={perClassDeadlines ? windowTitle : undefined} style={{ fontSize: 12, color: '#4E5D78', marginTop: 8 }}>{when}</div>
      </div>

      <div className="flex items-center gap-2" style={{ flex: 'none' }}>
        {isRemediation ? (
          <Link to={remediationHref} style={cardPrimary}>{published ? 'View Results' : 'Open Remediation'}</Link>
        ) : phase === 'draft' ? (
          <>
            <button type="button" onClick={removeQuiz} disabled={removing} className="disabled:opacity-40" style={cardSecondary}>Delete</button>
            <Link to={quizHref} style={cardPrimary}>Continue</Link>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={removeQuiz}
              disabled={removing}
              title="Delete quiz"
              aria-label="Delete quiz"
              className="rounded p-1.5 text-red-500 transition hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
            >
              <Trash className="h-4 w-4" />
            </button>
            <Link to={quizHref} style={cardSecondary}>Edit Settings</Link>
            <Link to={`${quizHref}#results`} style={cardPrimary}>Results</Link>
          </>
        )}
      </div>
    </article>
  )
}

const TYPE_LABELS = {
  mcq: 'Multiple choice',
  true_false: 'True / False',
  matching: 'Matching',
  short_answer: 'Short answer',
  essay: 'Essay',
}

function BankedQuestionCard({ question, onEdit, onDelete }) {
  const [removeQuestion, removing] = useAsyncAction(() => onDelete(question.id))
  const s = question
  return (
    <div style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 14, padding: 18, marginBottom: 12 }}>
      <div className="flex items-center gap-2 mb-2">
        <span style={{ ...mono, background: navy, color: gold, fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6 }}>
          {TYPE_LABELS[s.qtype] || s.qtype}
        </span>
        <span className="text-xs text-slate-400">{s.points} pts</span>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => onEdit(s)} className="text-indigo-600 hover:text-indigo-800 p-1 rounded hover:bg-slate-50 transition" title="Edit">
            <Edit className="h-4 w-4" />
          </button>
          <button
            onClick={removeQuestion}
            disabled={removing}
            className="text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 transition disabled:opacity-40"
            title="Delete question"
            aria-label="Delete question"
          >
            <Trash className="h-4 w-4" />
          </button>
        </div>
      </div>

      <p className="break-words" style={{ fontSize: 14, fontWeight: 600, color: ink, margin: '0 0 10px' }}>{s.text}</p>

      {s.qtype === 'mcq' && s.options && (
        <div className="space-y-1 mb-3 pl-2">
          {s.options.map((o, idx) => (
            <div key={idx} className="flex items-start gap-2 text-xs">
              <span className={`h-2 w-2 rounded-full mt-1.5 flex-shrink-0 ${o.is_correct ? 'bg-green-500' : 'bg-slate-300'}`} />
              <span className={`break-words flex-1 ${o.is_correct ? 'font-bold text-slate-800' : 'text-slate-600'}`}>
                {o.text}
              </span>
            </div>
          ))}
        </div>
      )}

      {s.qtype === 'true_false' && s.answer_key && (
        <p className="text-xs text-slate-600 mb-3 pl-2">
          Correct: <span className="font-bold">{s.answer_key.value ? 'True' : 'False'}</span>
        </p>
      )}

      {s.qtype === 'short_answer' && s.answer_key && (
        <p className="text-xs text-slate-600 mb-3 pl-2 break-words">
          Correct Answers: <span className="font-bold">{(s.answer_key.answers || []).join(', ')}</span>
        </p>
      )}

      {s.qtype === 'matching' && s.answer_key && (
        <div className="space-y-1 mb-3 pl-2 text-xs text-slate-600">
          {(s.answer_key.pairs || []).map((p, idx) => (
            <div key={idx} className="break-words">
              <span className="font-semibold">{p.left}</span> &rarr; <span>{p.right}</span>
            </div>
          ))}
        </div>
      )}

      {s.qtype === 'essay' && s.rubric && (
        <p className="text-xs text-slate-600 mb-3 pl-2 italic">
          Rubric: {s.rubric}
        </p>
      )}

      {s.tags && (
        <div className="flex flex-wrap gap-1 mt-2">
          {s.tags.split(',').map(t => t.trim()).filter(Boolean).map((t, idx) => (
            <span key={idx} className="text-[10px] font-semibold bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200">
              #{t}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function BankedQuestionModal({ question, syllabi, onClose, onSave }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Edit a banked question', closeOnBackdrop: false })
  const [qtype, setQtype] = useState(question.qtype || 'mcq')
  const [text, setText] = useState(question.text || '')
  const [points, setPoints] = useState(String(question.points ?? 1))
  const [tags, setTags] = useState(question.tags || '')
  const [objective, setObjective] = useState(question.objective || '')
  const [options, setOptions] = useState(question.options || [
    { text: '', is_correct: true },
    { text: '', is_correct: false }
  ])
  const [tfValue, setTfValue] = useState(question.answer_key?.value !== undefined ? question.answer_key.value : true)
  const [answersText, setAnswersText] = useState((question.answer_key?.answers || []).join('\n'))
  const [pairs, setPairs] = useState(question.answer_key?.pairs || [
    { left: '', right: '' },
    { left: '', right: '' }
  ])
  const [rubric, setRubric] = useState(question.rubric || '')
  const [syllabusId, setSyllabusId] = useState(question.syllabus_id || '')
  const [topicId, setTopicId] = useState(question.topic_id || '')
  const [bloomsLevel, setBloomsLevel] = useState(question.blooms_level || '')
  /* Validation used to fire five alert()s. An OS box takes the reader out of
     the form to dismiss news about a field they can no longer see; this keeps
     the message in the footer, beside the Save button they just pressed, and
     clears the moment they change the question type. */
  const [formError, setFormError] = useState('')
  const [runSave, saving] = useAsyncAction(onSave)

  const selectedSyllabus = syllabi.find(s => s.id === syllabusId)
  const topicsList = []
  if (selectedSyllabus?.modules) {
    selectedSyllabus.modules.forEach(m => {
      if (m.topics) {
        m.topics.forEach(t => {
          topicsList.push({ id: t.id, label: `${m.title} · ${t.title}` })
        })
      }
    })
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!text.trim()) {
      setFormError('Question text is required.')
      return
    }

    const payload = {
      qtype,
      text: text.trim(),
      points: Number(points) || 1,
      tags: tags.trim() || null,
      syllabus_id: syllabusId || null,
      topic_id: topicId || null,
      topic_label: topicsList.find((topic) => topic.id === topicId)?.label
        || (topicId === question.topic_id ? question.topic_label || null : null),
      objective: objective.trim() || null,
    }
    payload.blooms_level = bloomsLevel || null

    if (qtype === 'mcq') {
      const cleanedOptions = options.map(o => ({ ...o, text: o.text.trim() })).filter(o => o.text)
      if (cleanedOptions.length < 2) {
        setFormError('Give the question at least 2 options with text in them.')
        return
      }
      if (!cleanedOptions.some(o => o.is_correct)) {
        setFormError('Mark one option as the correct answer.')
        return
      }
      payload.options = cleanedOptions
    } else if (qtype === 'true_false') {
      payload.answer_key = { value: tfValue }
    } else if (qtype === 'short_answer') {
      const answers = answersText.split('\n').map(s => s.trim()).filter(Boolean)
      if (answers.length === 0) {
        setFormError('Provide at least one accepted answer, one per line.')
        return
      }
      payload.answer_key = { answers }
    } else if (qtype === 'matching') {
      const cleanedPairs = pairs.map(p => ({ left: p.left.trim(), right: p.right.trim() })).filter(p => p.left && p.right)
      if (cleanedPairs.length < 2) {
        setFormError('Provide at least 2 matching pairs with both sides filled in.')
        return
      }
      payload.answer_key = { pairs: cleanedPairs }
    } else if (qtype === 'essay') {
      payload.rubric = rubric.trim() || null
    }

    setFormError('')
    runSave(payload)
  }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <form {...panelProps} onSubmit={handleSubmit} style={{ width: '100%', maxWidth: 520, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '24px 28px 20px', borderBottom: '1px solid rgba(14,42,92,0.07)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <h2 style={{ ...serif, fontSize: 22, margin: 0, color: ink }}>
            {question.id ? 'Edit Banked Question' : 'Add Question to Bank'}
          </h2>
        </div>

        <div style={{ padding: '24px 28px', overflowY: 'auto' }} className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label style={labelStyle}>Bloom Level (Optional)</label>
              <select value={bloomsLevel} onChange={(e) => setBloomsLevel(e.target.value)} className="ak-input" style={fieldStyle}>
                <option value="">Unknown / untagged</option>
                {BLOOMS_LEVELS.map((level) => <option key={level.key} value={level.key}>{level.label}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Question Type</label>
              <select value={qtype} onChange={(e) => setQtype(e.target.value)} className="ak-input" style={fieldStyle}>
                {Object.entries(TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label style={labelStyle}>Points</label>
              <input type="number" min="0.5" step="0.5" value={points} onChange={(e) => setPoints(e.target.value)} className="ak-input" style={fieldStyle} />
            </div>
          </div>

          <div>
            <label style={labelStyle}>Question Text</label>
            <textarea rows={2} required placeholder="Question text" value={text} onChange={(e) => setText(e.target.value)} className="ak-input" style={{ ...fieldStyle, resize: 'vertical' }} />
          </div>

          <div>
            <label style={labelStyle}>Learning Objective (Optional)</label>
            <input value={objective} onChange={(e) => setObjective(e.target.value)} className="ak-input" style={fieldStyle} />
          </div>

          {/* Type-specific inputs */}
          {qtype === 'mcq' && (
            <div>
              <label style={labelStyle}>Options</label>
              <div className="space-y-2">
                {options.map((o, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input type="radio" checked={o.is_correct} onChange={() => setOptions(options.map((x, j) => ({ ...x, is_correct: j === i })))} style={{ accentColor: navy }} />
                    <input placeholder={`Option ${i + 1}`} value={o.text} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className="ak-input" style={{ ...fieldStyle, flex: 1 }} />
                    <button type="button" onClick={() => setOptions(options.filter((_, j) => j !== i))} disabled={options.length <= 2} title={`Remove option ${i + 1}`} aria-label={`Remove option ${i + 1}`} className="text-red-500 disabled:opacity-30">×</button>
                  </div>
                ))}
                <button type="button" onClick={() => setOptions([...options, { text: '', is_correct: false }])} className="text-xs font-semibold text-indigo-600 hover:underline">
                  + Add option
                </button>
              </div>
            </div>
          )}

          {qtype === 'true_false' && (
            <div>
              <label style={labelStyle}>Correct Answer</label>
              <div className="flex gap-4">
                {[true, false].map((v) => (
                  <label key={String(v)} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                    <input type="radio" checked={tfValue === v} onChange={() => setTfValue(v)} style={{ accentColor: navy }} />
                    {v ? 'True' : 'False'}
                  </label>
                ))}
              </div>
            </div>
          )}

          {qtype === 'short_answer' && (
            <div>
              <label style={labelStyle}>Accepted Answers (One per line)</label>
              <textarea rows={2} placeholder="Answer options" value={answersText} onChange={(e) => setAnswersText(e.target.value)} className="ak-input" style={{ ...fieldStyle, resize: 'vertical' }} />
            </div>
          )}

          {qtype === 'matching' && (
            <div>
              <label style={labelStyle}>Matching Pairs</label>
              <div className="space-y-2">
                {pairs.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input placeholder="Left" value={p.left} onChange={(e) => setPairs(pairs.map((x, j) => j === i ? { ...x, left: e.target.value } : x))} className="ak-input" style={{ ...fieldStyle, flex: 1 }} />
                    <span className="text-slate-400">&rarr;</span>
                    <input placeholder="Right" value={p.right} onChange={(e) => setPairs(pairs.map((x, j) => j === i ? { ...x, right: e.target.value } : x))} className="ak-input" style={{ ...fieldStyle, flex: 1 }} />
                    <button type="button" onClick={() => setPairs(pairs.filter((_, j) => j !== i))} title={`Remove pair ${i + 1}`} aria-label={`Remove pair ${i + 1}`} className="text-red-500">×</button>
                  </div>
                ))}
                <button type="button" onClick={() => setPairs([...pairs, { left: '', right: '' }])} className="text-xs font-semibold text-indigo-600 hover:underline">
                  + Add pair
                </button>
              </div>
            </div>
          )}

          {qtype === 'essay' && (
            <div>
              <label style={labelStyle}>Grading Rubric</label>
              <textarea rows={2} placeholder="Essay criteria" value={rubric} onChange={(e) => setRubric(e.target.value)} className="ak-input" style={{ ...fieldStyle, resize: 'vertical' }} />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label style={labelStyle}>Syllabus (Subject)</label>
              <select value={syllabusId} onChange={(e) => { setSyllabusId(e.target.value); setTopicId('') }} className="ak-input" style={fieldStyle}>
                <option value="">— Uncategorized —</option>
                {syllabi.map((s) => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Topic</label>
              <select value={topicId} onChange={(e) => setTopicId(e.target.value)} className="ak-input" disabled={!syllabusId} style={fieldStyle}>
                <option value="">— General subject level —</option>
                {topicsList.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label style={labelStyle}>Tags (Comma-separated)</label>
            <input placeholder="e.g. midterm, difficult" value={tags} onChange={(e) => setTags(e.target.value)} className="ak-input" style={fieldStyle} />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12, padding: '16px 28px', borderTop: '1px solid rgba(14,42,92,0.07)', background: 'rgba(14,42,92,0.02)', flexShrink: 0 }}>
          {formError && (
            <p role="alert" style={{ flex: 1, margin: 0, fontSize: 12.5, lineHeight: 1.4, color: red, textAlign: 'left' }}>
              {formError}
            </p>
          )}
          <button type="button" onClick={onClose} className="transition hover:brightness-105" style={btnModalGhost}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="transition hover:brightness-110 disabled:opacity-50"
            style={btnModalPrimary}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  )
}

function QuizBankBrowser({ syllabi }) {
  const { profile } = useAuth()
  const [selectedNode, setSelectedNode] = useState({ type: 'uncategorized' })
  const [expandedSyllabi, setExpandedSyllabi] = useState({})
  const [expandedModules, setExpandedModules] = useState({})
  const [search, setSearch] = useState('')
  const [showQuestionModal, setShowQuestionModal] = useState(false)
  const [editingQuestion, setEditingQuestion] = useState(null)

  const toggleSyllabus = (id) => {
    setExpandedSyllabi(prev => ({ ...prev, [id]: !prev[id] }))
  }
  const toggleModule = (id) => {
    setExpandedModules(prev => ({ ...prev, [id]: !prev[id] }))
  }

  // One fetch of the teacher's whole bank; the folder filter is applied in
  // memory, so switching folders does not refetch.
  const { data: allBankedQuestions = [], isLoading: isLoadingBank, refetch: refetchBank } =
    useBankedQuestions()
  const bankedQuestions = filterBankedQuestions(allBankedQuestions, selectedNode)

  const handleSaveQuestion = async (payload) => {
    try {
      await saveBankedQuestion({
        teacherId: profile.id,
        id: editingQuestion?.id,
        payload,
      })
      setShowQuestionModal(false)
      setEditingQuestion(null)
      refetchBank()
      toast.success('Question saved to your bank.')
    } catch (err) {
      toast.error(`Could not save the question: ${err.message}`)
    }
  }

  const handleDeleteQuestion = async (id) => {
    if (!(await confirmDialog({
      title: 'Delete This Question from the Bank?',
      message: 'Quizzes that already contain a copy of it are not affected - only the banked original goes.',
      confirmLabel: 'Delete Question',
      tone: 'danger',
    }))) return
    try {
      await deleteBankedQuestion(id)
      refetchBank()
      toast.success('Question removed from your bank.')
    } catch (err) {
      toast.error(`Could not delete the question: ${err.message}`)
    }
  }

  const filteredQuestions = bankedQuestions.filter(q => {
    const term = search.toLowerCase().trim()
    if (!term) return true
    const textMatch = q.text.toLowerCase().includes(term)
    const tagMatch = q.tags?.toLowerCase().includes(term)
    return textMatch || tagMatch
  })

  return (
    <div className="flex gap-4 min-h-[500px]">
      {/* Left sidebar directory tree */}
      <div className="w-64 flex-shrink-0 border-r border-slate-200 pr-4">
        <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Folders</h4>
        <div className="space-y-1">
          <button
            onClick={() => setSelectedNode({ type: 'uncategorized' })}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-sm font-medium transition ${
              selectedNode.type === 'uncategorized'
                ? 'bg-indigo-50 text-indigo-700'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>📦</span>
            <span>General / Uncategorized</span>
          </button>

          {syllabi.map(s => {
            const isExpanded = !!expandedSyllabi[s.id]
            const isSelected = selectedNode.type === 'syllabus' && selectedNode.syllabusId === s.id
            return (
              <div key={s.id} className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <button
                    onClick={() => setSelectedNode({ type: 'syllabus', syllabusId: s.id })}
                    className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-lg text-left text-sm font-medium transition min-w-0 ${
                      isSelected
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <BookOpen className="h-3.5 w-3.5 flex-shrink-0" />
                    <span className="truncate">{s.title}</span>
                  </button>
                  {s.modules?.length > 0 && (
                    <button
                      onClick={() => toggleSyllabus(s.id)}
                      aria-expanded={!!expandedSyllabi[s.id]}
                      title={expandedSyllabi[s.id] ? `Collapse ${s.title}` : `Expand ${s.title}`}
                      aria-label={expandedSyllabi[s.id] ? `Collapse ${s.title}` : `Expand ${s.title}`}
                      className="p-1 hover:bg-slate-100 rounded text-slate-400 flex-shrink-0"
                    >
                      <span className={`block text-[10px] transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}>
                        ▶
                      </span>
                    </button>
                  )}
                </div>

                {isExpanded && s.modules?.map(m => {
                  const isModExpanded = !!expandedModules[m.id]
                  return (
                    <div key={m.id} className="pl-4 space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <span className="text-xs font-semibold text-slate-400 truncate py-1 flex-1 min-w-0">
                          📂 {m.title}
                        </span>
                        {m.topics?.length > 0 && (
                          <button
                            onClick={() => toggleModule(m.id)}
                            aria-expanded={!!expandedModules[m.id]}
                            title={expandedModules[m.id] ? `Collapse ${m.title}` : `Expand ${m.title}`}
                            aria-label={expandedModules[m.id] ? `Collapse ${m.title}` : `Expand ${m.title}`}
                            className="p-0.5 hover:bg-slate-100 rounded text-slate-400 flex-shrink-0"
                          >
                            <span className={`block text-[8px] transition-transform duration-200 ${isModExpanded ? 'rotate-90' : ''}`}>
                              ▶
                            </span>
                          </button>
                        )}
                      </div>

                      {isModExpanded && m.topics?.map(t => {
                        const isTopicSelected = selectedNode.type === 'topic' && selectedNode.topicId === t.id
                        return (
                          <button
                            key={t.id}
                            onClick={() => setSelectedNode({ type: 'topic', topicId: t.id, syllabusId: s.id })}
                            className={`w-full pl-6 pr-2 py-1.5 rounded text-left text-xs font-medium transition truncate block min-w-0 ${
                              isTopicSelected
                                ? 'text-indigo-600 bg-indigo-50/50 font-semibold'
                                : 'text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            📄 {t.title}
                          </button>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>

      {/* Right pane: questions list */}
      <div className="flex-1 pl-4 min-w-0">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-bold text-slate-800 break-words leading-snug">
              {selectedNode.type === 'uncategorized' && 'General / Uncategorized Questions'}
              {selectedNode.type === 'syllabus' && `Questions under "${syllabi.find(s => s.id === selectedNode.syllabusId)?.title || ''}"`}
              {selectedNode.type === 'topic' && 'Questions under topic'}
            </h3>
            {selectedNode.type === 'topic' && (
              <p className="text-xs text-slate-400 mt-0.5 break-words">
                Syllabus: {syllabi.find(s => s.id === selectedNode.syllabusId)?.title}
              </p>
            )}
          </div>
          <button
            onClick={() => {
              setEditingQuestion({
                qtype: 'mcq',
                text: '',
                points: 1,
                options: [
                  { text: '', is_correct: true },
                  { text: '', is_correct: false }
                ],
                tags: '',
                syllabus_id: selectedNode.syllabusId || '',
                topic_id: selectedNode.topicId || '',
              })
              setShowQuestionModal(true)
            }}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium bg-[#0E2A5C] text-[#FAFAF6] hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" /> Add Question
          </button>
        </div>

        <div className="mb-4">
          <input
            placeholder="Search questions by text or tag..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ak-input w-full"
            style={{ ...fieldStyle, padding: '8px 12px' }}
          />
        </div>

        {isLoadingBank ? (
          <div className="p-8 text-center text-slate-500">Loading banked questions...</div>
        ) : filteredQuestions.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
            <p className="text-slate-500">No questions found in this folder matching search criteria.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredQuestions.map(q => (
              <BankedQuestionCard
                key={q.id}
                question={q}
                onEdit={(q) => {
                  setEditingQuestion(q)
                  setShowQuestionModal(true)
                }}
                onDelete={handleDeleteQuestion}
              />
            ))}
          </div>
        )}
      </div>

      {showQuestionModal && editingQuestion && (
        <BankedQuestionModal
          question={editingQuestion}
          syllabi={syllabi}
          onClose={() => {
            setShowQuestionModal(false)
            setEditingQuestion(null)
          }}
          onSave={handleSaveQuestion}
        />
      )}
    </div>
  )
}

export default function QuizzesIndexPage() {
  const queryClient = useQueryClient()
  const { profile } = useAuth()
  // Ongoing first: it is the only tab that can need attention today.
  const [filter, setFilter] = useState('ongoing')
  const [search, setSearch] = useState('')
  const [classFilter, setClassFilter] = useState('')
  const [activeTab, setActiveTab] = useState('quizzes') // 'quizzes' or 'bank'
  const { locks } = useMySubscription()
  const [showCreate, setShowCreate] = useState(false)
  // ?topic={topicId} -- the class page's Modules tab sends "+ Add -> Quiz"
  // here with the sub-module it was under, so the Generate dialog opens on it.
  const [searchParams, setSearchParams] = useSearchParams()
  const topicParam = searchParams.get('topic') ?? ''
  const [showGenerate, setShowGenerate] = useState(!!topicParam)

  // Fetch classes
  const { data: classes } = useTeacherClasses()

  // Fetch quizzes
  const { data: sqliteQuizzes, isLoading, refetch } = useQuizzes()
  // Every attempt in the teacher's classes, for each card's progress and the
  // To Mark count. Loads after the list; until then the cards say so.
  const { data: classAttempts } = useQuizListAttempts(classes)

  // Fetch syllabi for the Quiz Bank structure. A draft syllabus is not offered
  // here (owner decision 2026-12-07): it is unfinished and applied to no class.
  // Left undefined while loading -- presetsReady below waits on it.
  const { data: syllabiData } = useSyllabi()
  const syllabi = syllabiData && publishedSyllabi(syllabiData)

  // Which class the URL's topic belongs to: the syllabus that lists it, then
  // the class that points at that syllabus -- the first of them when several
  // share one, so the topic shows preselected and the teacher only changes
  // the class if that guess was wrong. ?class= settles it outright. A topic
  // held only in a seeded class's own copy resolves to nothing, and the
  // dialog then says the topic is not in the picked class's syllabus.
  const classParam = searchParams.get('class') ?? ''
  const presetClassId = (() => {
    if (!topicParam || !classes) return ''
    if (classParam && classes.some((c) => c.id === classParam)) return classParam
    const holder = (syllabi ?? []).find((s) =>
      (s.modules ?? []).some((m) => (m.topics ?? []).some((t) => t.id === topicParam)),
    )
    return holder ? (classes.find((c) => c.syllabus_id === holder.id)?.id ?? '') : ''
  })()
  // The dialog reads its presets once, on mount, so it waits for the data
  // they come from when a topic is on the URL.
  const presetsReady = !topicParam || (!!classes && !!syllabi)

  function closeGenerate() {
    setShowGenerate(false)
    // Drop the preset so a refresh or a second visit does not reopen the dialog.
    if (topicParam) setSearchParams({}, { replace: true })
  }

  async function handleDelete(quizId) {
    const quiz = sqliteQuizzes?.find((q) => q.id === quizId)
    if (!(await confirmDialog({
      title: 'Delete This Quiz?',
      message: "Its column comes off the class record in every class it was assigned to, and the grades are recomputed without it. Students' answers are kept, but no longer count. This cannot be undone.",
      confirmLabel: 'Delete Quiz',
      tone: 'danger',
      typeToConfirm: 'DELETE',
    }))) return
    try {
      if (quiz?.class_mappings && Object.keys(quiz.class_mappings).length) {
        const { locked } = await removeQuizFromAllRecords({ quiz, classMappings: quiz.class_mappings })
        if (locked.length) {
          const names = locked
            .map(({ classId, periodName }) => `${periodName} is locked on ${classes?.find((c) => c.id === classId)?.section ?? 'a class'}`)
            .join('; ')
          toast.error(`Could not delete the quiz — ${names}. Unlock it on the class record first.`)
          return
        }
      }
      await deleteQuizWithKey(quizId)
      refetch()
      toast.success('Quiz deleted.')
    } catch {
      toast.error('Could not delete the quiz. Check your connection and try again.')
    }
  }

  if (isLoading) {
    return <SkeletonList count={5} height={92} label="Loading quizzes" />
  }

  const counts = {}
  for (const q of sqliteQuizzes) {
    const phase = lifecycleOf(q)
    counts[phase] = (counts[phase] ?? 0) + 1
  }
  counts.all = sqliteQuizzes.length

  const progressById = classAttempts
    ? Object.fromEntries(sqliteQuizzes.map((q) => [q.id, quizProgress({ quiz: q, classes: classes ?? [], attempts: classAttempts })]))
    : null
  const summary = quizListSummary({ quizzes: sqliteQuizzes, progressById })

  const needle = search.trim().toLowerCase()
  const filteredQuizzes = sqliteQuizzes.filter(
    (q) => (filter === 'all' || lifecycleOf(q) === filter)
      && (!needle || (q.title ?? '').toLowerCase().includes(needle))
      && (!classFilter || (q.class_ids ?? []).includes(classFilter)),
  )
  const narrowed = !!needle || !!classFilter

  const notes = quizListNotes({ quizzes: sqliteQuizzes, progressById })
  const nextClosing = notes.nextClosingMs === null ? null : new Date(notes.nextClosingMs)
  const stat = (label, value, note, color = ink) => (
    <div style={{ background: '#FFFFFF', border: '1px solid #E3E6EE', borderRadius: 14, padding: '16px 18px', boxShadow: '0 6px 20px rgba(14,42,92,0.08)' }}>
      <div style={{ fontSize: 12.5, fontWeight: 600, color: '#4E5D78' }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color, marginTop: 4, lineHeight: 1.2 }}>{value}</div>
      <div style={{ fontSize: 12, color: '#4E5D78' }}>{note}</div>
    </div>
  )

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-[clamp(28px,4vw,36px)]" style={{ ...serif, color: ink }}>Quiz Manager</h2>
          <p className="text-slate-500 mt-1">
            Build, generate, and manage all your quizzes globally.
          </p>
        </div>
        {activeTab === 'quizzes' && (
          <div className="flex gap-2">
            <button
              onClick={() => setShowCreate(true)}
              className="flex items-center gap-1.5 rounded-lg border border-indigo-200 text-indigo-700 bg-white px-4 py-2 text-sm font-medium hover:bg-indigo-50"
            >
              <Plus className="h-4 w-4" /> Add Manually
            </button>
            <button
              onClick={() => setShowGenerate(true)}
              className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition hover:brightness-110"
              style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
            >
              ✨ Generate with AI
            </button>
          </div>
        )}
      </div>

      {/* Tab Switcher */}
      <div className="inline-flex rounded-xl bg-white p-1" style={{ border: `1px solid ${line}` }}>
        <button
          onClick={() => setActiveTab('quizzes')}
          className={`rounded-lg px-4 py-2 text-sm font-bold transition ${
            activeTab === 'quizzes' ? 'bg-[#0E2A5C] text-white' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          Quizzes
        </button>
        <button
          onClick={() => setActiveTab('bank')}
          className={`rounded-lg px-4 py-2 text-sm font-bold transition ${
            activeTab === 'bank' ? 'bg-[#0E2A5C] text-white' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          Quiz Bank{locks.quizBank && <Lock aria-hidden className="h-3 w-3 inline-block ml-1 -mb-0.5" />}
        </button>
      </div>

      {activeTab === 'quizzes' ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {stat('Open Now', summary.openNow, summary.openNow ? `across ${notes.openClasses} ${notes.openClasses === 1 ? 'class' : 'classes'}` : 'none open right now')}
            {stat('Closing in 48 Hours', summary.closingSoon, nextClosing ? `next ${formatDay(nextClosing)}, ${formatTime(nextClosing)}` : 'nothing due soon', summary.closingSoon ? goldDeep : ink)}
            {/* Attempts waiting on essay marking, the same count each row's "to Mark" chip adds up. */}
            {stat('Essays to Mark', summary.toMark ?? '—', notes.toMarkQuizzes === null ? 'loading…' : notes.toMarkQuizzes ? `attempts, in ${notes.toMarkQuizzes} ${notes.toMarkQuizzes === 1 ? 'quiz' : 'quizzes'}` : 'nothing waiting', summary.toMark ? red : ink)}
            {stat('Drafts', summary.drafts, 'not yet published')}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap gap-1 rounded-xl bg-white p-1" style={{ border: `1px solid ${line}` }}>
              {FILTERS.map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  title={FILTER_HINTS[f]}
                  aria-pressed={filter === f}
                  className={`flex items-center gap-1.5 rounded-[9px] px-3.5 text-[13.5px] font-bold transition ${
                    filter === f ? 'bg-[#0E2A5C] text-white' : 'text-[#3A4A6B] hover:bg-slate-50'
                  }`}
                  style={{ minHeight: 40 }}
                >
                  {FILTER_LABELS[f]}
                  {/* The count is the reason to click, or the reason not to. */}
                  <span
                    className="rounded-full"
                    style={{ fontSize: 12, padding: '1px 7px', background: filter === f ? gold : '#EEF1F7', color: filter === f ? ink : '#3A4A6B' }}
                  >{counts[f] ?? 0}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                aria-label="Search quizzes"
                placeholder="Search Quizzes"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="ak-input rounded-lg bg-white px-3 text-sm"
                style={{ height: 42, width: 240, border: '1px solid #D5DAE5', borderRadius: 10 }}
              />
              <select
                aria-label="Filter by class"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="ak-input rounded-lg bg-white px-2 text-sm"
                style={{ height: 42, border: '1px solid #D5DAE5', borderRadius: 10, cursor: 'pointer' }}
              >
                <option value="">All Classes</option>
                {(classes ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.subject ? `${c.section} · ${c.subject}` : c.section}</option>
                ))}
              </select>
            </div>
          </div>

          {filteredQuizzes.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
              <p className="text-slate-500">
                {narrowed ? 'No quiz here matches your search or class.' : filter === 'all' ? 'No quizzes yet.' : FILTER_EMPTY_STATES[filter]}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filteredQuizzes.map((quiz) => (
                <QuizCard
                  key={quiz.id}
                  quiz={quiz}
                  classes={classes ?? []}
                  onDelete={handleDelete}
                  progress={progressById?.[quiz.id]}
                />
              ))}
            </div>
          )}
        </>
      ) : (
        locks.quizBank ? (
          /* Greyed, not hidden: the trial should see what the bank is. The
             browser is read-only under the overlay; saving is blocked above. */
          <div style={{ position: 'relative' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 16px', marginBottom: 12, background: 'rgba(245,197,24,0.12)', border: '1px solid rgba(245,197,24,0.4)', borderRadius: 12 }}>
              <span style={{ fontSize: 13.5, color: ink }}>
                <strong>The Quiz Bank is not included in the free trial.</strong> Your questions are still generated and saved to each quiz — the bank is where they become reusable across quizzes.
              </span>
              <PaidPlanHint />
            </div>
            <div style={{ opacity: 0.45, pointerEvents: 'none', userSelect: 'none' }} aria-disabled="true">
              <QuizBankBrowser syllabi={syllabi ?? []} />
            </div>
          </div>
        ) : (
          <QuizBankBrowser syllabi={syllabi ?? []} />
        )
      )}

      {showCreate && (
        <CreateQuizModal
          classes={classes ?? []}
          onClose={() => setShowCreate(false)}
        />
      )}

      {showGenerate && presetsReady && (
        <GenerateQuizModal
          classes={classes ?? []}
          initialClassId={presetClassId}
          initialTopicId={topicParam}
          onClose={closeGenerate}
        />
      )}
    </div>
  )
}

