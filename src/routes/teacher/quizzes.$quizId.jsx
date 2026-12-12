import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { collection, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where } from 'firebase/firestore'
import { deleteQuizWithKey, loadQuizWithKey, quizCollectionForId, writeQuizWithKey } from '@/lib/quizAnswerKey'
import { db } from '@/lib/firebase'
import { useAuth } from '@/context/useAuth'
import { remediationReturnPath } from '@/lib/remediationNavigation'
import { fetchUsersByIds, STATUS_LABELS } from '@/lib/roster'
import { ArrowRight, Sparkles, BookOpen, Lock, Eye, EyeOff, Plus } from '@/components/icons'
import { navy, navyDeep, ink, gold, goldDeep, muted, faint, green, blueText, red, line, serif, mono, sansFamily as sans } from '@/theme'
import { useTeacherClasses } from '@/hooks/useTeacherClasses'
import { useSyllabi } from '@/hooks/useSyllabi'
import { publishedSyllabi } from '@/lib/syllabusStatus'
import { bankQuestions, filterBankedQuestions, useBankedQuestions } from '@/hooks/useBankedQuestions'
import { describeBankResult } from '@/lib/questionBank'
import { SCORING_POLICIES, describePostScoresLine, describeSyncResult, quizzesToAutoPost } from '@/lib/quizToRecord'
import { describeWindow, formatDay, formatTime, fromQuiz, parseWindowDate } from '@/lib/deliverables'
import { topicOptions, topicPatch } from '@/lib/quizTopics'
import { curriculumForAny, curriculumLabel } from '@/lib/topicCurriculum'
import { LAB, componentTrack, hasLab } from '@/lib/grading'
import {
  DETAIL_OPTIONS,
  DETAIL_RATIONALE,
  RELEASE_AFTER_ATTEMPTS,
  RELEASE_IMMEDIATE,
  RELEASE_OPTIONS,
  describeFeedback,
  feedbackProblem,
} from '@/lib/quizFeedback'
import { drawTotalPoints, poolProblem } from '@/lib/quizPool'
import { applyEssayMarks, correctAnswerText, studentAnswerText } from '@/lib/quizGrading'
import { attemptQuestionStatus, filterAttemptReviewQuestions, matchingAnswerRows } from '@/lib/attemptReviewDisplay'
import {
  attemptsAllowedFor,
  attemptsLabel,
  unlimitedAttempts,
  describeAttemptActivity,
  describeFocus,
  finishedAttempts,
  formatAway,
  hasExpired,
  openAttempt,
  openForMs,
  studentAccessStatus,
  hasIndividualAccessOverride,
  latestDeadline,
} from '@/lib/quizAttempts'
import {
  classDeadlinesForForm,
  classDeadlinesProblem,
  deadlineFields,
  startPerClass,
  usesPerClassDeadlines,
  setClassDeadline,
  withoutPassedDeadlines,
} from '@/lib/classDeadlines'
import {
  ASSIGN_ALL,
  ASSIGN_STUDENTS,
  assignedStudentIds,
  assignmentMode,
  assignmentPayload,
  assignmentProblem,
  describeAssignedTo,
  rosterIds,
  toggleStudent,
} from '@/lib/quizAssignment'
import { discardAttempt, grantExtraAttempt, setStudentQuizAccess, unlockAttempt } from '@/hooks/useAttemptSession'
import { removeQuizFromAllRecords, syncQuizToAllRecords, syncQuizToClassRecord, useAutoPostScores } from '@/hooks/useQuizRecordSync'
import { applyScoringEdits, applyWordingEdits, backToDraftRefusal, describeRegrade, wordingEditError } from './quizWording'
import { deferredBank, isUnconfirmedNewQuiz, leaveGuardMode, leaveTarget, withoutNewQuiz } from './quizLeaveGuard'
import SaveOrDiscardQuizDialog from './SaveOrDiscardQuizDialog'
import {
  AtAGlance, BloomMix, ClassCard, EditorHeader, EditorNav, EditorSection, HeaderStats, OptionTile,
  PublishChecklist, QuestionRow, Segmented, Stepper, StudentView, SwitchRow,
} from './QuizEditorParts'
import { bloomSummary, matchesBloomFilter, publishChecklist } from '@/lib/quizEditorChecks'
import { BLOOMS_LEVELS } from '@/components/BloomsBreakdown'
import { api } from '@/lib/api'
import { confirmDialog, promptDialog } from '@/components/ui/dialogs'
import { fetchClassExcusals, fetchExcusalEvents, setQuizExcusal } from '@/lib/quizExcusals'
import { toast } from '@/components/ui/toast'
import { useAsyncAction } from '@/components/ui/useAsyncAction'
import { useDialogBehavior } from '@/components/ui/useDialogBehavior'
import { quizPublishError } from '@/lib/validation'
import { notifyQuizPublished } from '@/lib/classNotifications'
import { QuestionView } from '@/routes/student/quiz-player'

const labelStyle = { display: 'block', fontSize: 12.5, fontWeight: 600, color: ink, marginBottom: 6 }
const fieldStyle = {
  width: '100%', padding: '9px 12px', fontSize: 13, fontFamily: sans, color: ink,
  background: '#FFFFFF', border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 9,
  transition: 'border-color 0.15s, box-shadow 0.15s',
}
const btnGhost = {
  display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 16px', fontSize: 13, whiteSpace: 'nowrap',
  fontWeight: 700, fontFamily: sans, color: navy, background: '#FFFFFF',
  border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 10, cursor: 'pointer',
}
const btnDanger = {
  padding: '10px 16px', fontSize: 13, fontWeight: 600, fontFamily: sans, color: red,
  background: '#FFFFFF', border: '1.5px solid rgba(192,57,43,0.3)', borderRadius: 10, cursor: 'pointer',
}
const btnPrimary = {
  display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 18px', fontSize: 14,
  fontWeight: 700, fontFamily: sans, color: '#FAFAF6', background: navy, border: 'none',
  borderRadius: 11, cursor: 'pointer', boxShadow: `0 3px 0 ${navyDeep}`,
}
const linkBtn = { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, fontFamily: sans, color: navy, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }
/* Compact outlined button for actions that sit in a card header or beside a row. A bare
   bold word (linkBtn) reads as a label; the border and white fill say "click me". */
const btnOutlineSm = {
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', fontSize: 12.5,
  fontWeight: 700, fontFamily: sans, color: navy, background: '#FFFFFF', whiteSpace: 'nowrap',
  border: '1.5px solid rgba(14,42,92,0.14)', borderRadius: 9, cursor: 'pointer',
}
/* The prototype's field look (2026-12-12 redesign): labels sit above their
   control, 44px tall controls with a light border. */
const pLabel = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 700, color: ink }
const pLabelText = { fontSize: 12.5, fontWeight: 700, color: ink }
const pField = { height: 44, width: '100%', boxSizing: 'border-box', border: '1px solid #D5DAE5', borderRadius: 10, padding: '0 12px', fontSize: 14, fontWeight: 400, fontFamily: sans, color: ink, background: '#FFFFFF' }
const pHint = { fontSize: 12, fontWeight: 500, color: muted, margin: 0, lineHeight: 1.5 }
const headerButtonStyle = { minHeight: 44, padding: '0 18px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.35)', background: 'transparent', color: '#FFFFFF', fontWeight: 700, fontSize: 14, fontFamily: sans, cursor: 'pointer', whiteSpace: 'nowrap' }
const headerGoldStyle = { ...headerButtonStyle, padding: '0 22px', border: 0, background: gold, color: ink, fontWeight: 800 }
const sectionButtonStyle = { minHeight: 40, padding: '0 14px', borderRadius: 10, border: '1px solid #D5DAE5', background: '#FFFFFF', fontWeight: 700, fontSize: 13, fontFamily: sans, color: navy, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }
/* How many questions the folded list shows before "Show All". */
const QUESTION_PREVIEW = 4
/* The editor's wording for the stored choices. The lib labels stay as they
   are: lib/quizFeedback.js is shared with the mobile app (portParity). */
const RELEASE_TEXT = {
  immediate: { label: 'As Soon as They Submit', hint: 'Score right away.' },
  after_close: { label: 'When the Quiz Closes', hint: 'Each class on its own deadline.' },
  after_attempts: { label: 'After Their Last Attempt', hint: 'Stops answer-sharing on retakes.' },
  never: { label: 'Never', hint: 'You go through it in class.' },
}
const DETAIL_TEXT = {
  score: 'Score Only',
  wrong_items: 'Score and Wrong Items',
  answers: 'Score, Wrong Items and Correct Answers',
  rationale: 'Score, Answers and Explanations',
}
const SCORING_TEXT = { best: 'Best Attempt', last: 'Last Attempt', first: 'First Attempt', average: 'Average of Attempts' }
const iconBtn = { color: faint, background: 'none', border: 'none', cursor: 'pointer', padding: '2px 6px', fontSize: 14, lineHeight: 1 }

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

function AlertBox({ tone = 'error', children }) {
  const t =
    tone === 'warn'
      ? { color: goldDeep, bg: 'rgba(245,197,24,0.12)', border: 'rgba(245,197,24,0.45)' }
      : { color: red, bg: 'rgba(192,57,43,0.07)', border: 'rgba(192,57,43,0.3)' }
  return (
    <div role="alert" style={{ fontSize: 13, color: t.color, background: t.bg, border: `1px solid ${t.border}`, borderRadius: 10, padding: '10px 12px' }}>
      {children}
    </div>
  )
}

let keyCounter = 0
const newKey = () => `qk${++keyCounter}`
const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`

const TYPE_LABELS = {
  mcq: 'Multiple choice',
  true_false: 'True / False',
  matching: 'Matching',
  short_answer: 'Short answer',
  essay: 'Essay',
}

/**
 * The durations a quiz may be given, in minutes.
 *
 * A free-text number box was wrong here in a way that reached students. It was
 * `min="1"`, but `min` on a bare input is only checked by form validation and
 * this field is not in a validated form -- so `0` and `-30` were accepted and
 * `0` is the dangerous one: `persist()` reads the raw string, and the string
 * `'0'` is truthy, so it stored `time_limit_minutes: 0`. The mobile player
 * coalesces with `??`, which passes 0 straight through to a 0-second
 * countdown -- a quiz that auto-submits the instant a student opens it.
 *
 * The range is bounded by the sitting a quiz has to fit inside. Below 5
 * minutes a student cannot read and answer even one question, and 180 minutes
 * is the longest block any of these schools timetable -- Philippine K-12
 * periods run 40-60 minutes, college lectures 60-90, a final exam block 3
 * hours. A "limit" outside those is not limiting anything.
 */
const TIME_LIMIT_CHOICES = [5, 10, 15, 20, 25, 30, 40, 45, 50, 60, 75, 90, 120, 150, 180]

/**
 * The options to offer for a quiz whose stored limit may predate this list.
 *
 * An existing value that is not a choice is kept and shown rather than snapped
 * to the nearest one: opening an old quiz and saving it must not quietly
 * change how long students get. A teacher who set 37 minutes meant 37.
 *
 * Zero and negatives are the exception and are deliberately not offered back.
 * They are the free-text bug above rather than a decision anyone made, so they
 * fall through to "No time limit" -- which is what an unsittable 0-minute quiz
 * should have been all along. It is the only stored value this can change, and
 * only on a save the teacher chooses to make.
 */
function timeLimitOptions(current) {
  const value = Number(current)
  if (!Number.isFinite(value) || value <= 0 || TIME_LIMIT_CHOICES.includes(value)) {
    return TIME_LIMIT_CHOICES
  }
  return [...TIME_LIMIT_CHOICES, value].sort((a, b) => a - b)
}

/**
 * A comparable image of everything the builder would write.
 *
 * Used to answer one question: would leaving this page cost the teacher work?
 * A boolean flipped by every onChange cannot answer it -- typing a character
 * and deleting it would leave the page "dirty" forever, and teachers would
 * learn to click through the warning, which is the same as not having one.
 *
 * Question `id` and `_key` are excluded deliberately. `toPayload` mints an id
 * for any question that lacks one, so a payload-shaped snapshot would differ
 * from itself on every call and report a brand-new draft as unsaved.
 */
function builderSnapshot(settings, classIds, questions) {
  return JSON.stringify({
    settings,
    classIds: [...classIds].sort(),
    questions: questions.map((q) => ({
      qtype: q.qtype,
      text: q.text,
      points: q.points,
      ai_generated: q.ai_generated,
      blooms_level: q.blooms_level,
      topic_id: q.topic_id,
      topic_label: q.topic_label,
      objective: q.objective,
      // Clearing the objective flag is a decision worth saving on its own.
      off_objective: q.off_objective,
      options: (q.options ?? []).map((o) => ({ text: o.text, is_correct: o.is_correct })),
      tfValue: q.tfValue,
      answersText: q.answersText,
      pairs: (q.pairs ?? []).map((p) => ({ left: p.left, right: p.right })),
      rubric: q.rubric,
    })),
  })
}

function sumPoints(questions) {
  return (questions ?? []).reduce((sum, q) => sum + (Number(q.points) || 0), 0)
}

export function toEditable(question) {
  return {
    _key: newKey(),
    id: question.id ?? null,
    qtype: question.qtype,
    text: question.text ?? '',
    points: String(question.points ?? 1),
    ai_generated: question.ai_generated ?? false,
    blooms_level: question.blooms_level ?? '',
    topic_id: question.topic_id ?? null,
    topic_label: question.topic_label ?? null,
    objective: question.objective ?? '',
    off_objective: question.off_objective === true,
    options: (question.options ?? []).map((o) => ({
      _key: newKey(), id: o.id ?? null, text: o.text ?? '', is_correct: !!o.is_correct,
    })),
    tfValue: question.answer_key?.value ?? true,
    answersText: (question.answer_key?.answers ?? []).join('\n'),
    pairs: (question.answer_key?.pairs ?? []).map((p) => ({
      _key: newKey(), left: p.left ?? '', right: p.right ?? '',
    })),
    rubric: question.rubric ?? '',
  }
}

function blankQuestion(metadata = {}) {
  return toEditable({
    qtype: 'mcq', text: '', points: 1,
    ...metadata,
    options: [
      { text: '', is_correct: true },
      { text: '', is_correct: false },
      { text: '', is_correct: false },
    ],
  })
}

export function toPayload(q) {
  const base = { id: q.id || newId(), qtype: q.qtype, text: q.text, points: Number(q.points), ai_generated: q.ai_generated }
  // Missing is meaningful for legacy/manual questions; never infer a tag.
  if (q.blooms_level) base.blooms_level = q.blooms_level
  if (q.topic_id) base.topic_id = q.topic_id
  if (q.topic_label) base.topic_label = q.topic_label
  // Kept on the saved question so the flag survives a reload and a re-open;
  // only AI drafts ever carry them.
  if (q.objective) base.objective = q.objective
  if (q.off_objective) base.off_objective = true
  if (q.qtype === 'mcq') {
    base.options = q.options.map((o) => ({ id: o.id || newId(), text: o.text, is_correct: o.is_correct }))
  } else if (q.qtype === 'true_false') {
    base.answer_key = { value: q.tfValue }
  } else if (q.qtype === 'short_answer') {
    base.answer_key = { answers: q.answersText.split('\n').map((s) => s.trim()).filter(Boolean) }
  } else if (q.qtype === 'matching') {
    base.answer_key = { pairs: q.pairs.map((p) => ({ left: p.left, right: p.right })) }
  } else if (q.qtype === 'essay') {
    base.rubric = q.rubric
  }
  return base
}

export function QuestionCard({ q, index, update, remove, moveUp, moveDown, saveToBank, showBankAction = true, showStructureActions = true, curriculumRefs = [] }) {
  // The teacher-confirmed curriculum match for the objective this question names.
  const objectiveCurriculum = q.objective ? curriculumLabel(curriculumRefs.filter((row) => row.objective === q.objective.trim())) : ''
  const [bankIt, banking] = useAsyncAction(saveToBank)
  const setOptions = (options) => update({ options })
  return (
    <div className="mt-3" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 14, padding: 18 }}>
      <div className="flex items-center gap-2">
        <span style={{ ...mono, background: navy, color: gold, fontSize: 11, fontWeight: 700, padding: '5px 9px', borderRadius: 7 }}>Q{index + 1}</span>
        <select value={q.qtype} onChange={(e) => update({ qtype: e.target.value })} className="ak-input" style={{ ...fieldStyle, width: 'auto', cursor: 'pointer' }}>
          {Object.entries(TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        <div className="relative ml-auto">
          <input type="number" min="0.5" step="0.5" value={q.points} onChange={(e) => update({ points: e.target.value })} className="ak-input" style={{ ...fieldStyle, width: 80, paddingRight: 30, textAlign: 'right' }} />
          <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: faint }}>pts</span>
        </div>
        {showBankAction && <button type="button" onClick={bankIt} disabled={banking} title="Save to Quiz Bank" style={{ ...iconBtn, fontSize: 14 }} className="transition hover:text-indigo-600 flex items-center gap-0.5 disabled:opacity-40">
          💾 <span className="text-[10px] font-bold">{banking ? 'Saving…' : 'Save'}</span>
        </button>}
        {showStructureActions && <>
          <button onClick={moveUp} title="Move up" style={iconBtn} className="transition hover:text-[#0A1733]">↑</button>
          <button onClick={moveDown} title="Move down" style={iconBtn} className="transition hover:text-[#0A1733]">↓</button>
          <button onClick={remove} title="Remove question" style={{ ...iconBtn, fontSize: 18 }} className="transition hover:text-[#C0392B]">×</button>
        </>}
      </div>

      {/* Which objective an AI draft says this assesses. A question that names
          none of the topic's objectives is the one most likely to test what
          was never taught, so it is flagged for a look -- not removed. The
          teacher clears it by deciding: keep, edit, or delete. */}
      {q.ai_generated && q.off_objective && (
        <div role="status" className="flex items-start gap-2" style={{ marginTop: 10, padding: '8px 11px', fontSize: 12, lineHeight: 1.5, color: goldDeep, background: 'rgba(245,197,24,0.12)', border: '1px solid rgba(245,197,24,0.45)', borderRadius: 9 }}>
          <span aria-hidden="true">⚠</span>
          <span>
            <strong>Not tied to a listed objective</strong> — check this was taught before keeping it.
            {q.objective ? <> The AI says it assesses: <em>{q.objective}</em></> : null}
          </span>
          <button type="button" onClick={() => update({ off_objective: false })} title="I checked — this was taught" className="ml-auto transition hover:opacity-70" style={{ ...linkBtn, fontSize: 12, whiteSpace: 'nowrap' }}>
            It was taught
          </button>
        </div>
      )}
      {q.ai_generated && !q.off_objective && q.objective && (
        <p style={{ margin: '8px 0 0', fontSize: 11.5, color: faint, lineHeight: 1.5 }}>
          Assesses: {q.objective}
        </p>
      )}
      {objectiveCurriculum && (
        <p style={{ margin: '4px 0 0', fontSize: 11.5, color: faint, lineHeight: 1.5 }}>
          Curriculum (teacher-confirmed): {objectiveCurriculum}
        </p>
      )}

      <label style={{ display: 'block', marginTop: 8, fontSize: 12, color: muted }}>
        Suggested thinking level
        <select aria-label="Question Bloom level" value={q.blooms_level ?? ''} onChange={(e) => update({ blooms_level: e.target.value })} className="ak-input" style={{ ...fieldStyle, display: 'block', marginTop: 4 }}>
          <option value="">Untagged</option>
          <option value="remember">Remembering</option><option value="understand">Understanding</option>
          <option value="apply">Applying</option><option value="analyze">Analyzing</option>
          <option value="evaluate">Evaluating</option><option value="create">Creating</option>
        </select>
      </label>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label style={{ fontSize: 11.5, color: muted }}>
          Topic label
          <input value={q.topic_label ?? ''} onChange={(e) => update({ topic_label: e.target.value })} className="ak-input" style={{ ...fieldStyle, display: 'block', marginTop: 4 }} />
        </label>
        <label style={{ fontSize: 11.5, color: muted }}>
          Learning objective
          <input value={q.objective ?? ''} onChange={(e) => update({ objective: e.target.value })} className="ak-input" style={{ ...fieldStyle, display: 'block', marginTop: 4 }} />
        </label>
      </div>

      <textarea rows={2} placeholder="Question text" value={q.text} onChange={(e) => update({ text: e.target.value })} className="ak-input" style={{ ...fieldStyle, marginTop: 10, resize: 'vertical' }} />

      {q.qtype === 'mcq' && (
        <div className="mt-2 flex flex-col gap-1.5">
          {q.options.map((o, i) => (
            <div key={o._key} className="flex items-center gap-2">
              <input type="radio" name={`correct-${q._key}`} checked={o.is_correct} onChange={() => setOptions(q.options.map((x, j) => ({ ...x, is_correct: j === i })))} title="Correct answer" style={{ accentColor: navy, width: 16, height: 16 }} />
              <input placeholder={`Option ${i + 1}`} value={o.text} onChange={(e) => setOptions(q.options.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className="ak-input" style={{ ...fieldStyle, flex: 1 }} />
              <button onClick={() => setOptions(q.options.filter((_, j) => j !== i))} disabled={q.options.length <= 2} title={`Remove option ${i + 1}`} aria-label={`Remove option ${i + 1}`} style={{ ...iconBtn, opacity: q.options.length <= 2 ? 0.3 : 1 }} className="transition hover:text-[#C0392B] disabled:cursor-not-allowed">×</button>
            </div>
          ))}
          <button onClick={() => setOptions([...q.options, { _key: newKey(), id: null, text: '', is_correct: false }])} className="transition hover:opacity-70" style={{ ...linkBtn, fontSize: 12.5, alignSelf: 'flex-start', marginTop: 2 }}>
            <Plus className="h-3.5 w-3.5" style={{ color: gold }} strokeWidth={2.25} /> Add Option
          </button>
        </div>
      )}

      {/* Reads as the two choices the student is shown, with the radio marking
          the key -- the same shape as the MCQ editor above. Labelling them
          "True is correct" / "False is correct" made the answer key look like
          the question's choices, so an AI-drafted item appeared to be asking
          the student to pick between two statements about correctness. */}
      {q.qtype === 'true_false' && (
        <div className="mt-2 flex flex-col gap-1.5">
          <span style={{ fontSize: 11, color: faint }}>Select the Correct Answer</span>
          <div className="flex gap-4" style={{ fontSize: 13, color: '#3A4A6B' }}>
            {[true, false].map((v) => (
              <label key={String(v)} className="flex items-center gap-1.5" style={{ cursor: 'pointer' }}>
                <input type="radio" name={`tf-${q._key}`} checked={q.tfValue === v} onChange={() => update({ tfValue: v })} title="Correct answer" style={{ accentColor: navy, width: 16, height: 16 }} />
                {v ? 'True' : 'False'}
              </label>
            ))}
          </div>
        </div>
      )}

      {q.qtype === 'short_answer' && (
        <textarea rows={2} placeholder={'Accepted answers — one per line (case-insensitive)'} value={q.answersText} onChange={(e) => update({ answersText: e.target.value })} className="ak-input" style={{ ...fieldStyle, marginTop: 8, resize: 'vertical' }} />
      )}

      {q.qtype === 'matching' && (
        <div className="mt-2 flex flex-col gap-1.5">
          {q.pairs.map((p, i) => (
            <div key={p._key} className="flex items-center gap-2">
              <input placeholder="Left item" value={p.left} onChange={(e) => update({ pairs: q.pairs.map((x, j) => (j === i ? { ...x, left: e.target.value } : x)) })} className="ak-input" style={{ ...fieldStyle, flex: 1 }} />
              <span style={{ color: faint }}>→</span>
              <input placeholder="Matches with" value={p.right} onChange={(e) => update({ pairs: q.pairs.map((x, j) => (j === i ? { ...x, right: e.target.value } : x)) })} className="ak-input" style={{ ...fieldStyle, flex: 1 }} />
              <button onClick={() => update({ pairs: q.pairs.filter((_, j) => j !== i) })} title={`Remove pair ${i + 1}`} aria-label={`Remove pair ${i + 1}`} style={iconBtn} className="transition hover:text-[#C0392B]">×</button>
            </div>
          ))}
          <button onClick={() => update({ pairs: [...q.pairs, { _key: newKey(), left: '', right: '' }] })} className="transition hover:opacity-70" style={{ ...linkBtn, fontSize: 12.5, alignSelf: 'flex-start', marginTop: 2 }}>
            <Plus className="h-3.5 w-3.5" style={{ color: gold }} strokeWidth={2.25} /> Add Pair
          </button>
        </div>
      )}

      {q.qtype === 'essay' && (
        <textarea rows={2} placeholder="Grading rubric (what a full-credit answer includes)" value={q.rubric} onChange={(e) => update({ rubric: e.target.value })} className="ak-input" style={{ ...fieldStyle, marginTop: 8, resize: 'vertical' }} />
      )}
    </div>
  )
}

/**
 * Who the quiz is for: everyone in its classes, or students the teacher picks
 * from those classes' rosters (stored as `assigned_to`, lib/quizAssignment.js).
 * Names are read only once "Specific students" is chosen.
 */
function AssignToField({ classes, mode, selected, onModeChange, onToggle }) {
  const ids = [...rosterIds(classes)].sort()
  const [search, setSearch] = useState('')
  const { data: users, isLoading, isError } = useQuery({
    queryKey: ['fs-quiz-assign-roster', ids.join(',')],
    queryFn: () => fetchUsersByIds(ids),
    enabled: mode === ASSIGN_STUDENTS && ids.length > 0,
    staleTime: 60 * 1000,
  })
  const byId = Object.fromEntries((users ?? []).map((u) => [u.id, u]))
  const needle = search.trim().toLowerCase()
  const nameOf = (u) => [u?.last_name, u?.first_name].filter(Boolean).join(', ') || 'Unnamed student'
  const matches = (u) => !needle
    || nameOf(u).toLowerCase().includes(needle)
    || String(u?.student_number ?? '').toLowerCase().includes(needle)
  const chosen = new Set(selected ?? [])
  const total = ids.length

  return (
    <div>
      <div style={pLabelText}>Assign To</div>
      <div style={{ marginTop: 8 }}>
        <Segmented
          label="Assign To"
          value={mode}
          onChange={onModeChange}
          options={[
            { value: ASSIGN_ALL, label: 'Everyone in These Classes' },
            { value: ASSIGN_STUDENTS, label: 'Specific Students Only' },
          ]}
        />
      </div>
      {mode === ASSIGN_STUDENTS && (
        <div style={{ marginTop: 14, border: '1px solid #E3E6EE', borderRadius: 12, padding: 14, background: '#FAFAF6' }}>
          {classes.length === 0 ? (
            <p style={{ fontSize: 12.5, color: muted, margin: 0 }}>Pick a class above first — students are picked from its roster.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <input
                  className="ak-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by Name or Student Number"
                  aria-label="Search students"
                  style={{ height: 40, flex: '1 1 260px', border: '1px solid #D5DAE5', borderRadius: 10, padding: '0 12px', fontSize: 13.5, fontFamily: sans, background: '#FFFFFF' }}
                />
                <span style={{ fontSize: 13, fontWeight: 800, color: navy }}>{chosen.size} of {total} Chosen</span>
              </div>
              {isLoading && <p style={{ fontSize: 12.5, color: muted, margin: '10px 0 0' }}>Loading students…</p>}
              {isError && <p style={{ fontSize: 12.5, color: red, margin: '10px 0 0' }}>Could not load the students. Check your connection and try again.</p>}
              {users && (
                <div className="flex flex-wrap gap-2 overflow-y-auto" style={{ marginTop: 12, maxHeight: 260 }}>
                  {classes.flatMap((c) => {
                    const dropped = new Set(c.dropped_student_ids ?? [])
                    return (c.student_ids ?? [])
                      .filter((id) => !dropped.has(id) && byId[id] && matches(byId[id]))
                      .sort((x, y) => nameOf(byId[x]).localeCompare(nameOf(byId[y])))
                      .map((id) => {
                        const on = chosen.has(id)
                        return (
                          <button
                            key={`${c.id}-${id}`}
                            type="button"
                            aria-pressed={on}
                            onClick={() => onToggle(id)}
                            title={byId[id]?.student_number || undefined}
                            style={{ minHeight: 36, padding: '0 12px', borderRadius: 999, fontSize: 13, fontWeight: 600, fontFamily: sans, cursor: 'pointer', border: `1px solid ${on ? navy : '#D5DAE5'}`, background: on ? navy : '#FFFFFF', color: on ? '#FFFFFF' : ink }}
                          >
                            {nameOf(byId[id])} <span style={{ opacity: 0.7, fontWeight: 500 }}>· {c.section || c.subject}</span>
                          </button>
                        )
                      })
                  })}
                </div>
              )}
              <p style={{ margin: '10px 0 0', fontSize: 12.5, color: '#4E5D78' }}>Only these students see the quiz. The rest of the class doesn&apos;t.</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * "Different deadline per class": the one switch between a single Closes date
 * and a date per class, offered only when the quiz is shared by two or more
 * classes. Never both at once -- a shared date behind per-class rows was one
 * date too many to reason about.
 */
function PerClassToggle({ checked, onChange, variant = 'inline' }) {
  if (variant === 'row') {
    return (
      <SwitchRow boxed label="Different Deadline per Class" hint="Changing one class never moves the others." on={checked} onChange={onChange} />
    )
  }
  return (
    <label className="flex items-center gap-2" style={{ fontSize: 12, color: '#3A4A6B', cursor: 'pointer', marginTop: 6 }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: navy, width: 15, height: 15 }} />
      Different Deadline per Class
    </label>
  )
}

/**
 * One deadline per class (`class_deadlines`, lib/classDeadlines.js). Each row
 * edits only its own class; a blank row means that class has no deadline.
 */
function ClassDeadlines({ classes, value, onChange }) {
  const cols = 'sm:grid-cols-[170px_minmax(0,260px)]'
  return (
    <div className="flex flex-col gap-2.5">
      <div className={`hidden gap-3.5 sm:grid ${cols}`} style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#4E5D78' }}>
        <span>Class</span><span>Closes</span>
      </div>
      {classes.map((c) => {
        const own = value?.[c.id] ?? ''
        const name = c.subject ? `${c.section} · ${c.subject}` : c.section || c.id
        return (
          <div key={c.id} className={`grid items-center gap-3.5 ${cols}`} data-testid={`class-deadline-${c.id}`}>
            <span style={{ minWidth: 0 }}>
              <strong style={{ display: 'block', fontSize: 14, color: ink }}>{c.section || c.id}</strong>
              {c.subject && <span style={{ display: 'block', fontSize: 12, color: muted }}>{c.subject}</span>}
            </span>
            <span>
              <input
                className="ak-input"
                type="datetime-local"
                aria-label={`Deadline for ${name}`}
                value={own}
                onChange={(e) => onChange(c.id, e.target.value)}
                style={{ height: 42, width: '100%', border: '1px solid #D5DAE5', borderRadius: 10, padding: '0 10px', fontSize: 13.5, fontFamily: sans, color: ink, background: '#FFFFFF' }}
              />
              {!own && <span style={{ display: 'block', fontSize: 12, color: faint, marginTop: 4 }}>No deadline</span>}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/**
 * The settings a teacher can still change once students are sitting the quiz.
 *
 * The whole builder is hidden after publishing, which is right for questions
 * and answer keys — editing those under someone mid-attempt would change the
 * paper they are being marked on. It is wrong for these two. Extending a
 * deadline and granting another attempt are exactly the things a teacher needs
 * during an exam, and unpublishing the quiz to reach them would throw every
 * student out of it.
 */
function LiveSettings({ quiz, classes = [], refetch }) {
  const wasUnlimited = unlimitedAttempts(quiz)
  const [unlimited, setUnlimited] = useState(wasUnlimited)
  const [attemptsAllowed, setAttemptsAllowed] = useState(
    String(wasUnlimited ? 1 : quiz.attempts_allowed ?? 1),
  )
  const classIds = quiz.class_ids ?? []
  const [sharedClosesAt, setSharedClosesAt] = useState(quiz.closes_at?.slice(0, 16) ?? '')
  const [perClass, setPerClass] = useState(() => usesPerClassDeadlines(quiz))
  const [classDeadlines, setClassDeadlines] = useState(() =>
    usesPerClassDeadlines(quiz)
      ? startPerClass(classDeadlinesForForm(quiz), classIds, quiz.closes_at?.slice(0, 16))
      : classDeadlinesForForm(quiz),
  )
  const perClassActive = perClass && classIds.length > 1
  const nextDeadlines = deadlineFields({ perClass, closesAt: sharedClosesAt, map: classDeadlines, classIds })
  // The date that ends the quiz for every class: the shared one, or with a
  // date per class, the last of them (none if any class has no deadline).
  const closesAt = perClassActive ? latestDeadline({ class_ids: classIds, ...nextDeadlines }) : sharedClosesAt
  const [assignMode, setAssignMode] = useState(() => assignmentMode(quiz.assigned_to))
  const [assignedStudents, setAssignedStudents] = useState(() => assignedStudentIds(quiz.assigned_to))
  const liveClasses = classes.filter((c) => classIds.includes(c.id))
  const liveRoster = rosterIds(liveClasses)
  const nextAssignedTo = assignmentPayload(assignMode, assignedStudents, liveRoster)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  const dirty =
    wasUnlimited !== unlimited ||
    (!unlimited && String(quiz.attempts_allowed ?? 1) !== attemptsAllowed) ||
    JSON.stringify(nextDeadlines) !== JSON.stringify(deadlineFields({
      perClass: usesPerClassDeadlines(quiz),
      closesAt: quiz.closes_at?.slice(0, 16) ?? '',
      map: classDeadlinesForForm(quiz),
      classIds,
    })) ||
    JSON.stringify(assignmentPayload(assignmentMode(quiz.assigned_to), assignedStudentIds(quiz.assigned_to))) !==
      JSON.stringify(assignmentPayload(assignMode, assignedStudents))

  const [save, saving] = useAsyncAction(async () => {
    const parsed = Number(attemptsAllowed)
    if (!unlimited && (!Number.isFinite(parsed) || parsed < 1)) {
      setError('Attempts must be at least 1.')
      return
    }
    // Unlimited is bounded by the closing date and nothing else, so without
    // one the quiz never stops -- which is not what unlimited was asked for.
    if (unlimited && !closesAt) {
      setError('Unlimited attempts needs a closing date — that date is the only thing that ends the quiz.')
      return
    }
    const assignError = assignmentProblem(assignMode, assignedStudents, liveRoster)
    if (assignError) {
      setError(assignError)
      return
    }
    const deadlinesError = perClassActive
      ? classDeadlinesProblem({ opensAt: quiz.opens_at, map: classDeadlines, classIds })
      : null
    if (deadlinesError) {
      setError(deadlinesError)
      return
    }
    setError(null)
    try {
      const quizCollection = await quizCollectionForId(quiz.id)
      await updateDoc(doc(db, quizCollection, quiz.id), {
        attempts_allowed: unlimited ? null : parsed,
        ...nextDeadlines,
        assigned_to: nextAssignedTo,
        updated_at: serverTimestamp(),
      })
      // Students newly added to a published quiz are told, the way everyone
      // was at publish. The server skips anyone already notified for it, so
      // this only reaches the new names; best-effort, it never throws.
      if (JSON.stringify(nextAssignedTo) !== JSON.stringify(quiz.assigned_to ?? ASSIGN_ALL)) {
        await notifyQuizPublished(quiz.id)
      }
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
      refetch()
    } catch (err) {
      setError(err.message)
    }
  })

  return (
    <div className="mt-6" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: 26 }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 style={{ ...serif, fontSize: 18, color: ink, margin: 0 }}>Quiz Settings</h3>
        <span style={{ fontSize: 12, color: faint }}>
          Questions and answer keys stay locked — students are sitting them.
        </span>
      </div>

      {error && <div className="mt-3"><AlertBox>{error}</AlertBox></div>}

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div style={{ width: 130 }}>
          <label style={labelStyle}>Allowed Attempts</label>
          <input
            className="ak-input"
            type="number"
            min="1"
            max="10"
            value={unlimited ? '' : attemptsAllowed}
            placeholder={unlimited ? '∞' : undefined}
            disabled={unlimited}
            onChange={(e) => setAttemptsAllowed(e.target.value)}
            style={{ ...fieldStyle, ...mono, ...(unlimited ? { opacity: 0.45 } : null) }}
          />
        </div>
        <label className="flex items-center gap-2" style={{ fontSize: 13, color: '#3A4A6B', cursor: 'pointer', marginBottom: 12 }}>
          <input
            type="checkbox"
            checked={unlimited}
            onChange={(e) => setUnlimited(e.target.checked)}
            style={{ accentColor: navy, width: 16, height: 16 }}
          />
          Unlimited Attempts Until It Closes
        </label>
        <div style={{ minWidth: 230, flex: '0 1 260px' }}>
          <label style={labelStyle}>Closing Date and Time</label>
          {perClassActive ? (
            <p style={{ fontSize: 13, color: muted, margin: '10px 0' }}>Set per class below.</p>
          ) : (
            <input
              className="ak-input"
              type="datetime-local"
              value={sharedClosesAt}
              onChange={(e) => setSharedClosesAt(e.target.value)}
              style={fieldStyle}
            />
          )}
          {classIds.length > 1 && (
            <PerClassToggle
              checked={perClass}
              onChange={(on) => {
                setPerClass(on)
                if (on) setClassDeadlines((m) => startPerClass(m, classIds, sharedClosesAt))
              }}
            />
          )}
        </div>
        <button
          onClick={save}
          disabled={saving || !dirty}
          className="transition hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ ...btnPrimary, padding: '12px 20px', marginBottom: 1 }}
        >
          {saving ? 'Saving…' : 'Save Settings'}
        </button>
        {saved && <span style={{ fontSize: 13, fontWeight: 700, color: green, marginBottom: 12 }}>Saved.</span>}
      </div>

      <div className="mt-4">
        <AssignToField
          classes={liveClasses}
          mode={assignMode}
          selected={assignedStudents}
          onModeChange={setAssignMode}
          onToggle={(id) => setAssignedStudents((ids) => toggleStudent(ids, id))}
        />
      </div>

      {perClassActive && (
        <div className="mt-4">
          <ClassDeadlines
            classes={liveClasses}
            value={classDeadlines}
            onChange={(classId, due) => setClassDeadlines((m) => setClassDeadline(m, classId, due))}
          />
        </div>
      )}

      <p style={{ fontSize: 12.5, color: muted, margin: '12px 0 0', lineHeight: 1.5 }}>
        Raising the class-wide allowance never removes an individual grant — the two add up. To give
        one student another try, use <strong>+1 Attempt</strong> on their row below.
      </p>
    </div>
  )
}

const thHead = { padding: '13px 18px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: muted, letterSpacing: '0.06em', textTransform: 'uppercase' }

/**
 * Posts the class on screen into its gradebook column.
 *
 * Since 2026-09-13 the same sync also runs on its own when this view or the
 * class record opens (useAutoPostScores) -- the owner wanted quiz marks in
 * the record without a button. The button stays for the case in between: a
 * teacher who has just marked an essay and wants the record updated now,
 * without leaving. Pressing it twice is harmless -- the assessment row has
 * a derived id and merges.
 *
 * T-200 (maykel_64440-306 item 5): the sentence below used to render only
 * once `auto` reached its `done` state, so on first paint -- before that
 * effect resolves -- a teacher saw only the button and nothing explaining
 * it, which is what read as "pressing this is required". The sentence now
 * always renders, above the button, so it leads regardless of where `auto`
 * is in its own cycle; the button is titled, and labelled, as the optional
 * one. The label deliberately stops short of "to Class Record" -- per
 * T-199, a pending essay makes this button skip that student, so a label
 * promising the class record would not always be true.
 */
function PostScoresButton({ quiz, classId, auto }) {
  const mapping = quiz.class_mappings?.[classId]
  const [post, posting] = useAsyncAction(async () => {
    if (!mapping) {
      toast.error('This quiz has no grading component mapped for this class. Add the scores on the class record, or republish to map it.')
      return
    }
    try {
      const result = await syncQuizToClassRecord({ quiz, classId, mapping })
      // "Quarter 1 is locked — unlock it to post these scores" asks for an action: keep it.
      if (result.skipped) toast.warning(result.skipped, { duration: 0 })
      else toast.success(describeSyncResult(result))
    } catch (err) {
      toast.error(`Could not post to the class record: ${err.message}`)
    }
  })
  const leadLine = describePostScoresLine({ mapped: !!mapping, auto })
  return (
    <div style={{ flex: '1 0 100%', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
      <p role="status" style={{ fontSize: 11.5, color: auto?.skipped?.length ? goldDeep : faint, margin: 0, lineHeight: 1.45 }}>
        {leadLine}
      </p>
      <button
        type="button"
        onClick={post}
        disabled={posting}
        title="Scores already post on their own — this writes them in right now instead of waiting for the next page open"
        className="transition hover:brightness-105 disabled:opacity-50"
        style={{ ...btnGhost, padding: '10px 16px', fontSize: 13, fontWeight: 700, color: navy, whiteSpace: 'nowrap', flexShrink: 0 }}
      >
        {posting ? 'Posting…' : 'Release Scores'}
      </button>
    </div>
  )
}

/**
 * End a sitting the student walked away from.
 *
 * The case this exists for: a student presses Start on an *untimed* quiz and
 * never submits. That attempt stays open forever, and because Start resumes an
 * open attempt rather than beginning a new one, it blocks them permanently. A
 * timed quiz recovers by itself -- reopening it past its deadline submits it --
 * so this is the manual equivalent for the case that cannot.
 *
 * The confirmation states how long it has been open and whether the clock has
 * run out, because that is the whole judgement: four minutes is someone still
 * working, yesterday is not. Discarding someone mid-sitting is the mistake this
 * dialog exists to prevent.
 */
function DiscardAttemptButton({ attempt, studentName, refetch }) {
  const { profile } = useAuth()
  const [discard, discarding] = useAsyncAction(async () => {
    const openFor = openForMs(attempt)
    const age = openFor == null ? 'an unknown length of time' : formatAway(openFor)
    const expired = hasExpired(attempt)
    if (!(await confirmDialog({
      title: `Discard ${studentName}'s attempt?`,
      message:
        `It has been open for ${age}${expired ? ', and its time has already run out' : ''}. ` +
        'Nothing they typed was ever saved to the server, so there is no work to lose — but if they ' +
        'are sitting it right now, they will lose the sitting. ' +
        'The attempt is kept on record as discarded, and their attempt is given back.',
      confirmLabel: 'Discard Attempt',
      tone: 'danger',
    }))) return
    try {
      await discardAttempt(attempt.id, { teacherId: profile.id })
      toast.success(`${studentName}'s attempt was discarded. They can start again.`)
      refetch?.()
    } catch (err) {
      toast.error(`Could not discard the attempt: ${err.message}`)
    }
  })
  return (
    <button
      type="button"
      onClick={discard}
      disabled={discarding}
      title="End this open attempt and give the student their attempt back"
      className="transition hover:brightness-105 disabled:opacity-40"
      style={{ ...mono, fontSize: 11, fontWeight: 700, color: red, background: '#FFFFFF', border: '1.5px solid rgba(192,57,43,0.3)', borderRadius: 8, padding: '5px 9px', cursor: 'pointer', whiteSpace: 'nowrap' }}
    >
      {discarding ? '…' : 'Discard'}
    </button>
  )
}

/**
 * Give one student one more try.
 *
 * The answer to "they lost connection halfway through" and to a student asking
 * to retake. Additive and per-student, so it neither disturbs the rest of the
 * class nor gets wiped by a later change to the class-wide allowance.
 */
function UnlockAttemptButton({ attempt, studentName, refetch, refetchResults }) {
  /* T-236 revision 2: the server decides who may reopen (the owner of a class
     this quiz is assigned to, with the student on its roster, or an admin of
     the student's school), restores a timed attempt's paused minutes on its
     own clock, and bounds an untimed one's resume. It no longer opens the quiz
     for the student: that override never expired. */
  const timed = typeof attempt.remaining_ms_at_lock === 'number'
  const [extension, setExtension] = useState(15)
  const [unlock, unlocking] = useAsyncAction(async () => {
    const strikes = Number(attempt.locked_violation_count ?? attempt.violation_count) || 3
    if (!(await confirmDialog({
      title: `Reopen ${studentName}'s attempt?`,
      message:
        `It was locked after ${strikes} tab switches. Their answers are kept. ` +
        (timed
          ? `They get back the ${formatAway(attempt.remaining_ms_at_lock)} that was left on the timer. `
          : `They will have ${extension} minutes to finish if the quiz has closed. `) +
        'They get three fresh warnings; every earlier tab switch stays on record.',
      confirmLabel: 'Reopen Attempt',
    }))) return
    try {
      await unlockAttempt(attempt.id, { extensionMinutes: extension })
      toast.success(`Attempt reopened for ${studentName}.`)
      refetch?.()
      refetchResults?.()
    } catch (err) {
      toast.error(
        err?.status === 403
          ? "Only this student's teacher can reopen this attempt."
          : `Could not reopen the attempt: ${err.message}`,
      )
    }
  })
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {!timed && (
        <select
          aria-label={`Time to finish for ${studentName} if the quiz has closed`}
          value={extension}
          onChange={(e) => setExtension(Number(e.target.value))}
          disabled={unlocking}
          style={{ ...mono, fontSize: 11, padding: '4px 4px', borderRadius: 8, border: '1.5px solid rgba(217,119,6,0.3)', background: '#FFFFFF', color: goldDeep }}
        >
          <option value={15}>15 min</option>
          <option value={30}>30 min</option>
          <option value={60}>60 min</option>
        </select>
      )}
      <button
        type="button"
        onClick={unlock}
        disabled={unlocking}
        title="Reopen this locked attempt so the student can finish it"
        className="transition hover:brightness-105 disabled:opacity-40"
        style={{
          ...mono,
          fontSize: 11,
          fontWeight: 700,
          color: goldDeep,
          background: '#FFFFFF',
          border: '1.5px solid rgba(217,119,6,0.3)',
          borderRadius: 8,
          padding: '5px 9px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        {unlocking ? '…' : 'Reopen attempt'}
      </button>
    </span>
  )
}

/** "Locked after 3 tab switches" -- an observation, in the activity column's voice. */
function describeLock(attempt) {
  const n = Number(attempt?.locked_violation_count ?? attempt?.violation_count) || null
  return n ? `Locked after ${n} tab switches` : 'Locked'
}

function ToggleStudentAccessButton({ quizId, studentId, studentName, access, hasOverride, refetch, refetchResults }) {
  const isOpen = access === 'open'
  const targetAction = isOpen ? 'closed' : 'open'

  const [toggle, toggling] = useAsyncAction(async () => {
    try {
      await setStudentQuizAccess(quizId, studentId, targetAction)
      toast.success(targetAction === 'open' ? `Quiz opened for ${studentName}.` : `Quiz closed for ${studentName}.`)
      refetch?.()
      refetchResults?.()
    } catch (err) {
      toast.error(`Could not update access: ${err.message}`)
    }
  })

  const [reset, resetting] = useAsyncAction(async () => {
    try {
      await setStudentQuizAccess(quizId, studentId, 'default')
      toast.success(`Access for ${studentName} reset to class schedule.`)
      refetch?.()
      refetchResults?.()
    } catch (err) {
      toast.error(`Could not reset access: ${err.message}`)
    }
  })

  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={toggle}
        disabled={toggling || resetting}
        title={isOpen ? `Close quiz for ${studentName}` : `Open quiz for ${studentName}`}
        className="transition hover:brightness-105 disabled:opacity-40"
        style={{
          ...mono,
          fontSize: 11,
          fontWeight: 700,
          color: isOpen ? red : navy,
          background: '#FFFFFF',
          border: `1.5px solid ${isOpen ? 'rgba(192,57,43,0.3)' : 'rgba(14,42,92,0.2)'}`,
          borderRadius: 8,
          padding: '5px 9px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        {toggling ? '…' : isOpen ? 'Close Quiz' : 'Open Quiz'}
      </button>
      {hasOverride && (
        <button
          type="button"
          onClick={reset}
          disabled={toggling || resetting}
          title="Reset to class schedule"
          className="transition hover:opacity-80 disabled:opacity-40"
          style={{
            ...mono,
            fontSize: 10,
            color: faint,
            background: 'none',
            border: 'none',
            padding: '2px 4px',
            cursor: 'pointer',
            textDecoration: 'underline',
          }}
        >
          {resetting ? '…' : 'Reset'}
        </button>
      )}
    </div>
  )
}

function GrantAttemptButton({ quizId, studentId, refetch }) {
  const [grant, granting] = useAsyncAction(async () => {
    try {
      await grantExtraAttempt(quizId, studentId)
      toast.success('One more attempt granted.')
      refetch?.()
    } catch (err) {
      toast.error(`Could not grant the attempt: ${err.message}`)
    }
  })
  return (
    <button
      type="button"
      onClick={grant}
      disabled={granting}
      title="Give this student one more attempt at this quiz"
      className="transition hover:brightness-105 disabled:opacity-40"
      style={{ ...mono, fontSize: 11, fontWeight: 700, color: navy, background: '#FFFFFF', border: `1.5px solid rgba(14,42,92,0.2)`, borderRadius: 8, padding: '5px 9px', cursor: 'pointer', whiteSpace: 'nowrap' }}
    >
      {granting ? '…' : '+1 Attempt'}
    </button>
  )
}

/* Official excusal from this quiz (2026-11-22, policy A4 / B5 / C6). Leaves
   the student's attempts, scores and assignment exactly as they are; only the
   missing-work count stops counting this quiz for them. Each grant and revoke
   is kept, with its reason, in the history below the table. */
export function ExcuseButton({ classId, quizId, studentId, studentName, excused, onChanged }) {
  const { profile } = useAuth()
  const [run, busy] = useAsyncAction(async () => {
    const reason = await promptDialog({
      title: excused ? 'Revoke Excusal' : 'Excuse From This Quiz',
      message: excused
        ? `${studentName} will count as missing this quiz again if they have not taken it.`
        : `${studentName}'s missing-work count will leave this quiz out. Their attempts and scores are not changed.`,
      label: 'Reason (optional)',
      placeholder: excused ? 'e.g. Excused in error.' : 'e.g. Medical certificate on file.',
      confirmLabel: excused ? 'Revoke' : 'Excuse',
    })
    if (reason == null) return
    try {
      await setQuizExcusal(db, classId, profile.id, { quizId, studentId, excused: !excused, reason })
      toast.success(excused ? `Excusal revoked for ${studentName}.` : `${studentName} is excused from this quiz.`)
      onChanged?.()
    } catch (err) {
      console.error('quiz excusal failed:', err)
      toast.error('That change could not be saved. Reload the page and try again.')
    }
  })
  return (
    <button
      type="button"
      onClick={run}
      disabled={busy}
      title={excused ? `Revoke ${studentName}'s excusal` : `Excuse ${studentName} from this quiz`}
      className="transition hover:brightness-105 disabled:opacity-40"
      style={{ ...mono, fontSize: 11, fontWeight: 700, color: excused ? goldDeep : navy, background: '#FFFFFF', border: `1.5px solid rgba(14,42,92,0.2)`, borderRadius: 8, padding: '5px 9px', cursor: 'pointer', whiteSpace: 'nowrap' }}
    >
      {busy ? '…' : excused ? 'Revoke Excusal' : 'Excuse'}
    </button>
  )
}

/* Grant/revoke history for this quiz in this class, newest first. Teacher-only:
   the rules refuse it to an admin and a student (C6). */
function ExcusalHistory({ classId, quizId, names }) {
  const { data, isError } = useQuery({
    queryKey: ['fs-quiz-excusals', classId, quizId, 'events'],
    queryFn: () => fetchExcusalEvents(db, classId, quizId),
  })
  const events = Array.isArray(data) ? data : []
  const when = (t) => (t?.toDate ? t.toDate().toLocaleString() : '')
  return (
    <details style={{ marginTop: 12, fontSize: 12.5, color: muted }}>
      <summary style={{ cursor: 'pointer' }}>Excusal history ({events.length})</summary>
      {isError && <p style={{ margin: '6px 0 0', color: red }}>The history could not be loaded. Try again in a moment.</p>}
      {!isError && events.length === 0 && <p style={{ margin: '6px 0 0' }}>No student has been excused from this quiz.</p>}
      <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
        {events.map((e) => (
          <li key={e.id} style={{ ...mono, fontSize: 11.5, lineHeight: 1.6 }}>
            {when(e.at)} · {e.action === 'grant' ? 'Excused' : 'Excusal revoked'} · {names[e.student_id] ?? 'a former student'}
            {e.reason ? ` — ${e.reason}` : ''}
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * The Attempt Notes cell's lines, in the order the column has always shown
 * them: lock, then the attempt's own state, then time away from the page.
 * Tone is read off the attempt's fields, not the sentence, so a wording
 * change in lib/quizAttempts.js cannot silently recolour a line.
 */
export function attemptNotes({ lockedAttempt, notable }) {
  const notes = []
  if (lockedAttempt) notes.push({ key: 'lock', text: describeLock(lockedAttempt), tone: 'warn' })
  const state = describeAttemptActivity(notable)
  if (state) notes.push({ key: 'state', text: state, tone: notable?.expired_at_submit ? 'warn' : 'info' })
  const focus = describeFocus(notable)
  if (focus) notes.push({ key: 'focus', text: focus, tone: 'warn' })
  return notes
}

export function ResultsView({ classId, quizId, quiz, totalPoints, assignedTo, refetch }) {
  const [detailsFor, setDetailsFor] = useState(null)
  const queryClient = useQueryClient()
  const { data: excusals } = useQuery({
    queryKey: ['fs-quiz-excusals', classId],
    queryFn: () => fetchClassExcusals(db, classId),
  })
  const refetchExcusals = () => queryClient.invalidateQueries({ queryKey: ['fs-quiz-excusals', classId] })
  const { data, isLoading, refetch: refetchResults } = useQuery({
    queryKey: ['fs-quiz-results', classId, quizId, Array.isArray(assignedTo) ? assignedTo.join(',') : 'all'],
    queryFn: async () => {
      const classSnap = await getDoc(doc(db, 'classes', classId))
      const ids = classSnap.data()?.student_ids ?? []
      const users = ids.length ? await fetchUsersByIds(ids) : []
      const students = users
        .filter((u) => !Array.isArray(assignedTo) || assignedTo.includes(u.id))
        .map((u) => ({
          student_id: u.id,
          first_name: u.first_name,
          last_name: u.last_name,
          // Kept for the read-only details panel (T-76) -- fetchUsersByIds
          // already returns the whole profile, this is what a teacher
          // already sees on the roster, minus anything a password touches.
          login_id: u.login_id,
          student_number: u.student_number,
          lrn: u.lrn,
          email: u.email,
          course: u.course,
          year_level: u.year_level,
          status: u.status,
        }))
        .sort((a, b) =>
          `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`),
        )
      const attemptsSnap = await getDocs(
        query(collection(db, 'quiz_attempts'), where('quiz_id', '==', quizId), where('class_id', '==', classId)),
      )
      const attempts = {}
      attemptsSnap.forEach((d) => {
        // `id` is kept on the object -- it is not part of `d.data()` -- so a
        // teacher marking an essay has a document to write the mark onto.
        const a = { id: d.id, ...d.data() }
        // filter attempts for this specific class
        if (a.class_id === classId) {
          ;(attempts[a.student_id] ??= []).push(a)
        }
      })
      return { students, attempts }
    },
    enabled: !!classId,
  })
  if (isLoading) return <p className="mt-4" style={{ color: faint }}>Loading results…</p>

  return (
    <div className="mt-4 overflow-x-auto" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16 }}>
      <table className="w-full" style={{ borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ background: 'rgba(14,42,92,0.03)', borderBottom: '1px solid rgba(14,42,92,0.07)' }}>
            <th style={thHead}>Student</th>
            <th style={{ ...thHead, textAlign: 'center' }}>Attempts</th>
            <th style={{ ...thHead, textAlign: 'center' }}>Best Score</th>
            <th style={thHead}>Status</th>
            <th style={thHead}>Access</th>
            <th style={thHead}>Attempt Notes</th>
            <th style={{ ...thHead, textAlign: 'center' }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {data.students.map((s) => {
            const studentAttempts = data.attempts[s.student_id] ?? []
            const finished = finishedAttempts(studentAttempts)
            const scores = finished.filter((a) => a.total_score != null).map((a) => a.total_score)
            const best = scores.length ? Math.max(...scores) : null
            const pendingAttempt = finished.find((a) => a.status === 'submitted')
            const pendingEssay = !!pendingAttempt
            const live = openAttempt(studentAttempts)
            /* The attempt worth reporting on: the one still open if there is
               one, otherwise the most recent finished one. */
            const notable = live ?? finished[finished.length - 1] ?? null
            const lockedAttempt = studentAttempts.find((a) => a?.status === 'locked')
            /* One note per line, toned by what it means rather than all amber:
               'warn' for what a teacher may act on (the lock, leaving the page,
               the clock running out), 'info' for plain facts (in progress, a
               reopen, an attempt the teacher discarded). The wording is the
               helpers' own (lib/quizAttempts.js, mirrored in mobile) -- only
               the presentation lives here. */
            const notes = attemptNotes({ lockedAttempt, notable })
            const allowed = attemptsAllowedFor(quiz, s.student_id)
            const granted = Number(quiz?.extra_attempts?.[s.student_id]) || 0
            const access = studentAccessStatus({ quiz, studentId: s.student_id, attempts: studentAttempts, classId })
            const hasOverride = hasIndividualAccessOverride(quiz, s.student_id)
            return (
              <tr key={s.student_id} style={{ borderBottom: '1px solid rgba(14,42,92,0.05)' }}>
                <td style={{ padding: '12px 18px', fontWeight: 700 }}>
                  <button
                    type="button"
                    onClick={() => setDetailsFor({ student: s, allowed, best, attempts: finished })}
                    className="transition hover:opacity-70"
                    style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: ink, cursor: 'pointer', textDecoration: 'underline', textDecorationColor: 'rgba(14,42,92,0.25)' }}
                  >
                    {s.last_name}, {s.first_name}
                  </button>
                </td>
                <td style={{ ...mono, padding: '12px 18px', textAlign: 'center', color: '#3A4A6B', whiteSpace: 'nowrap' }}>
                  {finished.length || '—'}
                  <span
                    style={{ color: faint }}
                    title={Number.isFinite(allowed) ? undefined : 'Unlimited attempts until the quiz closes'}
                  >
                    {' '}/ {attemptsLabel(allowed)}
                  </span>
                  {granted > 0 && (
                    <span title={`You granted ${granted} extra attempt(s)`} style={{ color: green, fontSize: 11 }}> +{granted}</span>
                  )}
                </td>
                {/* nowrap: a score is one figure. In a squeezed column the
                    browser broke "6 / 14" at its spaces into two lines. */}
                <td style={{ ...mono, padding: '12px 18px', textAlign: 'center', fontWeight: 700, color: best !== null ? ink : faint, whiteSpace: 'nowrap' }}>
                  {best !== null ? `${best} / ${totalPoints}` : '—'}
                </td>
                <td style={{ padding: '12px 18px', color: muted }}>
                  {live ? (
                    <>
                      Taking it now
                      {/* The number the discard decision turns on. */}
                      {openForMs(live) != null && (
                        <span style={{ ...mono, fontSize: 11, color: faint, display: 'block' }}>
                          open {formatAway(openForMs(live))}
                        </span>
                      )}
                    </>
                  ) : finished.length === 0 ? (
                    'Not taken'
                  ) : pendingEssay ? (
                    <button
                      type="button"
                      onClick={() => setDetailsFor({ student: s, allowed, best, attempts: finished, initialAttemptId: pendingAttempt?.id })}
                      className="transition hover:opacity-80"
                      title="Review and grade submitted essay"
                      style={{
                        background: 'rgba(217,119,6,0.1)',
                        border: '1px solid rgba(217,119,6,0.3)',
                        color: goldDeep,
                        borderRadius: 6,
                        padding: '3px 8px',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <span>Essay pending review</span>
                      <span aria-hidden="true">→</span>
                    </button>
                  ) : (
                    <span style={{ color: green, fontWeight: 600 }}>Graded</span>
                  )}
                </td>
                <td style={{ padding: '12px 18px', fontSize: 12 }}>
                  {access === 'locked' ? (
                    <span style={{ color: red, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Lock aria-hidden className="h-3.5 w-3.5 inline-block" /> Locked
                    </span>
                  ) : access === 'closed' ? (
                    <span style={{ color: '#6B7280', fontWeight: 600 }}>
                      Closed{hasOverride ? ' · override' : ''}
                    </span>
                  ) : access === 'open' ? (
                    <span style={{ color: green, fontWeight: 600 }}>
                      Open{hasOverride ? ' · override' : ''}
                    </span>
                  ) : access === 'scheduled' ? (
                    <span style={{ color: goldDeep, fontWeight: 600 }}>Scheduled</span>
                  ) : (
                    <span style={{ color: faint, fontWeight: 600 }}>Draft</span>
                  )}
                </td>
                {/* Reopens and away-events, stated as observations. A dropped
                    connection and a deliberate walk-away look identical from
                    here, so the wording describes rather than accuses. */}
                <td style={{ padding: '12px 18px', fontSize: 12, minWidth: 180 }}>
                  {notes.length === 0 ? (
                    <span style={{ color: faint }}>—</span>
                  ) : (
                    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 3, lineHeight: 1.4 }}>
                      {notes.map((n) => (
                        <li
                          key={n.key}
                          data-tone={n.tone}
                          style={{ color: n.tone === 'warn' ? goldDeep : muted, fontWeight: n.tone === 'warn' ? 600 : 500 }}
                        >
                          {n.text}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td style={{ padding: '12px 18px', textAlign: 'center' }}>
                  <div className="flex items-center justify-center gap-1.5">
                    {pendingEssay && (
                      <button
                        type="button"
                        onClick={() => setDetailsFor({ student: s, allowed, best, attempts: finished, initialAttemptId: pendingAttempt?.id })}
                        className="transition hover:brightness-95"
                        title="Review and score essay"
                        style={{
                          background: 'rgba(14,42,92,0.06)',
                          border: `1px solid ${line}`,
                          color: ink,
                          borderRadius: 8,
                          padding: '5px 10px',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Review Essay
                      </button>
                    )}
                    {/* Only for an attempt that is actually open — there is
                        nothing to discard otherwise, and the button would read
                        as "delete this result". */}
                    {live && (
                      <DiscardAttemptButton
                        attempt={live}
                        studentName={`${s.first_name} ${s.last_name}`}
                        refetch={refetch}
                      />
                    )}
                    {lockedAttempt && (
                      <UnlockAttemptButton
                        attempt={lockedAttempt}
                        studentName={`${s.first_name} ${s.last_name}`}
                        refetch={refetch}
                        refetchResults={refetchResults}
                      />
                    )}
                    <ToggleStudentAccessButton
                      quizId={quizId}
                      studentId={s.student_id}
                      studentName={`${s.first_name} ${s.last_name}`}
                      access={access}
                      hasOverride={hasOverride}
                      refetch={refetch}
                      refetchResults={refetchResults}
                    />
                    <GrantAttemptButton quizId={quizId} studentId={s.student_id} refetch={refetch} />
                    <ExcuseButton
                      classId={classId}
                      quizId={quizId}
                      studentId={s.student_id}
                      studentName={`${s.first_name} ${s.last_name}`}
                      excused={!!excusals?.[s.student_id]?.has?.(quizId)}
                      onChanged={refetchExcusals}
                    />
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <ExcusalHistory
        classId={classId}
        quizId={quizId}
        names={Object.fromEntries((data?.students ?? []).map((s) => [s.student_id, `${s.last_name}, ${s.first_name}`]))}
      />
      {detailsFor && (
        <StudentDetailsModal
          detailsFor={detailsFor}
          classId={classId}
          quiz={quiz}
          totalPoints={totalPoints}
          onClose={() => setDetailsFor(null)}
          refetchResults={() => {
            refetchResults?.()
            queryClient.invalidateQueries({ queryKey: ['fs-quiz-results', classId, quizId] })
            refetch?.()
          }}
        />
      )}
    </div>
  )
}

/**
 * Write a teacher's essay scores onto one attempt (T-199, maykel_64440-305).
 *
 * Pure recomputation lives in lib/quizGrading.js (`applyEssayMarks`) so the
 * arithmetic is unit-tested without a project attached; this is only the
 * Firestore half, following the same direct-updateDoc pattern the rest of
 * this page uses for quiz_attempts (DiscardAttemptButton, GrantAttemptButton).
 */
async function saveEssayMarks(attempt, marks) {
  const result = applyEssayMarks(attempt.per_question ?? [], marks)
  await updateDoc(doc(db, 'quiz_attempts', attempt.id), {
    per_question: result.per_question,
    total_score: result.total_score,
    score: result.total_score,
    total_possible: result.total_possible,
    score_ratio: result.score_ratio,
    has_essays_pending: result.has_essays_pending,
    status: result.status,
  })
  return result
}

/**
 * One attempt's answers, read-only, with essay marking where one is still
 * pending (T-199, maykel_64440-305 / -306 items 8-10).
 *
 * Before this there was no way to read what a student submitted anywhere in
 * the app's teacher side, and an essay question stayed "Essay pending
 * review" forever -- nothing cleared `pending`, so `quizToRecord`'s skip
 * (deliberately kept, see quizToRecord.js:187-190) meant the student never
 * reached the class record. Marking here clears it honestly instead of
 * loosening that skip.
 *
 * Deliberately not built (per the card, a bigger feature than this pass):
 * selecting among several *simultaneously* pending attempts for the same
 * student -- each attempt row already opens its own answers independently,
 * which covers the ordinary case of one open attempt at a time.
 */
export function AttemptAnswers({ attempt, quiz, onMarked }) {
  const [drafts, setDrafts] = useState({})
  const [error, setError] = useState(null)
  const [statusFilter, setStatusFilter] = useState('All questions')
  const questions = quiz?.questions ?? []
  const perQById = Object.fromEntries((attempt.per_question ?? []).map((pq) => [pq.id, pq]))
  const answers = attempt.answers ?? {}
  const dirty = Object.values(drafts).some((d) => d?.touched)
  const anyPending = questions.some((q) => perQById[q.id]?.pending)
  const questionStatuses = questions.map((question, index) => ({
    question,
    index,
    status: attemptQuestionStatus(question, perQById[question.id], answers[question.id]),
  }))
  const visibleQuestions = filterAttemptReviewQuestions(questionStatuses, statusFilter)

  const [save, savingAction] = useAsyncAction(async () => {
    const marks = {}
    for (const [qid, d] of Object.entries(drafts)) {
      if (d?.touched) {
        if (d.earned === '' || d.earned === null || isNaN(Number(d.earned))) {
          setError('Please enter a valid numeric score.')
          return
        }
        const val = Number(d.earned)
        const pq = perQById[qid]
        if (val < 0) {
          setError('Score cannot be negative.')
          return
        }
        if (pq && val > pq.possible) {
          setError(`Score cannot exceed maximum of ${pq.possible}.`)
          return
        }
        marks[qid] = { earned: val, feedback: d.feedback }
      }
    }
    if (!Object.keys(marks).length) {
      setError('Please enter a score before saving.')
      return
    }
    setError(null)
    try {
      const result = await saveEssayMarks(attempt, marks)
      toast.success(
        result.has_essays_pending
          ? 'Marks saved. Another essay on this attempt is still pending.'
          : 'Marks saved. This attempt is fully graded.',
      )
      setDrafts({})
      onMarked?.(result)
    } catch (err) {
      setError(err.message)
    }
  })

  return (
    <div className="mt-2 flex flex-col gap-2.5" style={{ background: 'rgba(14,42,92,0.025)', border: `1px solid ${line}`, borderRadius: 10, padding: 12 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label style={{ fontSize: 12, fontWeight: 700, color: ink }}>
          Filter questions{' '}
          <select aria-label="Filter questions by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} style={{ ...fieldStyle, width: 'auto', minWidth: 180, padding: '6px 9px', marginLeft: 5 }}>
            <option>All questions</option>
            {[...new Set(questionStatuses.map((entry) => entry.status))].map((status) => <option key={status}>{status}</option>)}
          </select>
        </label>
        <nav aria-label="Question navigation" className="flex flex-wrap gap-1.5">
          {questionStatuses.map(({ question, index }) => <a key={question.id} href={`#attempt-question-${question.id}`} className="underline" style={{ fontSize: 11.5, color: blueText, padding: '4px 6px' }}>Q{index + 1}</a>)}
        </nav>
      </div>
      {visibleQuestions.map(({ question: q, index: i, status }) => {
        const pq = perQById[q.id]
        const given = answers[q.id]
        return (
          <div id={`attempt-question-${q.id}`} key={q.id} data-question-status={status} style={{ scrollMarginTop: 16, ...(i > 0 ? { borderTop: '1px solid rgba(14,42,92,0.07)', paddingTop: 8 } : {}) }}>
            <p style={{ fontSize: 12.5, fontWeight: 700, color: ink, margin: 0 }}>
              Q{i + 1}. <span style={{ fontWeight: 400, color: '#3A4A6B', overflowWrap: 'anywhere' }}>{q.text}</span>
              <span style={{ color: faint, fontWeight: 400 }}> · {TYPE_LABELS[q.qtype] || q.qtype} · {q.points} pts</span>
            </p>
            <div style={{ fontSize: 12.5, color: '#3A4A6B', margin: '4px 0 0' }}>
              <strong>Answer: </strong>
              {q.qtype === 'matching' ? <span>Pair responses are listed below.</span> : q.qtype === 'essay' ? (
                <div style={{ marginTop: 4, padding: '8px 10px', background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 6, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                  {studentAnswerText(q, given)}
                </div>
              ) : (
                <span>{studentAnswerText(q, given)}</span>
              )}
            </div>
            <p style={{ fontSize: 11.5, margin: '3px 0 0', color: status === 'Correct' ? green : status === 'Pending Manual Grading' ? goldDeep : status === 'No Answer' ? muted : status === 'Partially Correct' ? goldDeep : red }}>
              {status}
              {q.qtype !== 'essay' && q.qtype !== 'matching' && <span style={{ color: faint }}> · Key: {correctAnswerText(q)}</span>}
            </p>
            {q.qtype === 'matching' && <div style={{ display: 'grid', gap: 4, marginTop: 6, fontSize: 12 }}>
              {matchingAnswerRows(q, given, q.answer_key?.pairs ?? []).map((pair, pairIndex) => <div key={`${q.id}-pair-${pairIndex}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, .7fr) minmax(0, 1fr)', gap: 8 }}><strong>{pair.left}</strong><span>{pair.given || 'No answer'} <span style={{ color: muted }}>· key: {pair.correct || 'Not recorded'}</span></span></div>)}
            </div>}
            {q.qtype === 'essay' && pq && !pq.pending && (
              <p style={{ fontSize: 11.5, color: muted, margin: '2px 0 0' }}>
                Marked {pq.earned} / {pq.possible}
                {pq.feedback && <span style={{ color: faint }}> · "{pq.feedback}"</span>}
              </p>
            )}
            {q.qtype === 'essay' && pq?.pending && (
              <div className="mt-1.5 flex flex-col gap-1.5" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 8, padding: 9 }}>
                {q.rubric && <p style={{ fontSize: 11, color: faint, margin: 0 }}>Rubric: {q.rubric}</p>}
                <div className="flex items-center gap-2">
                  <label style={{ fontSize: 11.5, color: ink, fontWeight: 600 }}>Score</label>
                  <input
                    type="number"
                    min="0"
                    max={pq.possible}
                    step="0.5"
                    value={drafts[q.id]?.earned ?? ''}
                    onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: { ...d[q.id], touched: true, earned: e.target.value } }))}
                    style={{ ...fieldStyle, ...mono, width: 64, padding: '6px 9px' }}
                  />
                  <span style={{ fontSize: 12, color: faint }}>/ {pq.possible}</span>
                </div>
                <textarea
                  rows={2}
                  placeholder="Feedback (optional)"
                  value={drafts[q.id]?.feedback ?? ''}
                  onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: { ...d[q.id], touched: true, feedback: e.target.value } }))}
                  style={{ ...fieldStyle, resize: 'vertical', fontSize: 12.5 }}
                />
              </div>
            )}
          </div>
        )
      })}
      {visibleQuestions.length === 0 && <p role="status" style={{ color: muted, fontSize: 12.5, margin: 0 }}>No questions match this status.</p>}
      {error && <AlertBox>{error}</AlertBox>}
      {anyPending && (
        <button
          type="button"
          onClick={save}
          disabled={savingAction || !dirty}
          className="transition hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ ...btnPrimary, alignSelf: 'flex-start', padding: '8px 16px', fontSize: 12.5 }}
        >
          {savingAction ? 'Saving…' : 'Save marks'}
        </button>
      )}
    </div>
  )
}

/**
 * Who a student is, read-only (T-76, maykel_64440-91) -- maykel wanted to
 * click a name on the results list and see the student behind it. There is
 * no teacher-side student profile page to link to, so this is the smallest
 * build: a dialog over the fields a teacher already sees on the roster,
 * plus this quiz's attempts for that student. Never a password -- the
 * fields kept on the row (see ResultsView above) do not include one.
 */
export function StudentDetailsModal({ detailsFor, classId, quiz, totalPoints, onClose, refetchResults }) {
  const { student: s, allowed, initialAttemptId } = detailsFor
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: `${s.last_name}, ${s.first_name}` })
  // A local copy so marking an essay updates this dialog immediately, without
  // waiting on the results table's own refetch (still triggered, for when
  // this closes) -- detailsFor is a snapshot taken at the moment "View
  // details" was clicked and does not update on its own.
  const [attempts, setAttempts] = useState(detailsFor.attempts ?? [])
  const modalAccess = studentAccessStatus({ quiz, studentId: s.student_id, attempts, classId })
  const modalHasOverride = hasIndividualAccessOverride(quiz, s.student_id)
  const [openAttemptId, setOpenAttemptId] = useState(() => {
    if (initialAttemptId) return initialAttemptId
    const pending = (detailsFor.attempts ?? []).find((a) => a.status === 'submitted')
    return pending?.id ?? null
  })
  const scores = attempts.filter((a) => a.total_score != null).map((a) => a.total_score)
  const best = scores.length ? Math.max(...scores) : null

  const fields = [
    ['ID / login', s.login_id],
    ['Student number', s.student_number],
    ['LRN', s.lrn],
    ['Email', s.email],
    ['Program', s.course],
    ['Year level', s.year_level],
    ['Status', STATUS_LABELS[s.status] ?? s.status],
  ].filter(([, value]) => value)

  function onMarked(attemptId, result) {
    setAttempts((prev) => prev.map((a) => (a.id === attemptId ? { ...a, ...result } : a)))
    refetchResults?.()
  }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <div {...panelProps} style={{ width: '100%', maxWidth: 540, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div className="flex items-start justify-between gap-3" style={{ padding: '22px 26px 16px', borderBottom: '1px solid rgba(14,42,92,0.07)', flexShrink: 0 }}>
          <h2 style={{ ...serif, fontSize: 20, margin: 0, color: ink }}>{s.last_name}, {s.first_name}</h2>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', color: faint, cursor: 'pointer', fontSize: 20, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ padding: '18px 26px', overflowY: 'auto' }} className="flex flex-col gap-4">
          {fields.length > 0 && (
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              {fields.map(([label, value]) => (
                <div key={label}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: faint, letterSpacing: '0.05em', textTransform: 'uppercase' }}>{label}</div>
                  <div style={{ fontSize: 13.5, color: ink, marginTop: 2 }}>{value}</div>
                </div>
              ))}
            </div>
          )}

          <div>
            <div style={{ fontSize: 10.5, fontWeight: 700, color: faint, letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 6 }}>This Quiz</div>
            <p style={{ fontSize: 13, color: muted, margin: 0 }}>
              {attempts.length} of {attemptsLabel(allowed)} attempt{attempts.length === 1 ? '' : 's'} used
              {best !== null && <> · Best {best} / {totalPoints}</>}
              {modalAccess && (
                <>
                  {' · Access: '}
                  <span style={{
                    fontWeight: 700,
                    color: modalAccess === 'locked' ? red : modalAccess === 'open' ? green : muted,
                  }}>
                    {modalAccess === 'locked' ? 'Locked' : modalAccess === 'open' ? 'Open' : 'Closed'}
                    {modalHasOverride ? ' (override)' : ''}
                  </span>
                </>
              )}
            </p>
            {attempts.length > 0 && (
              <div className="mt-2 flex flex-col gap-2">
                {attempts.map((a, i) => {
                  const pending = a.status === 'submitted'
                  const isOpen = openAttemptId === a.id
                  return (
                    <div key={a.id ?? i}>
                      <div style={{ ...mono, fontSize: 12, color: '#3A4A6B', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span>{a.submitted_at ? new Date(a.submitted_at.seconds ? a.submitted_at.seconds * 1000 : a.submitted_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : `Attempt ${i + 1}`}</span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ color: pending ? goldDeep : undefined, whiteSpace: 'nowrap' }}>
                            {a.total_score != null ? `${a.total_score} / ${a.total_possible ?? totalPoints}` : a.status}
                            {pending ? ' · pending' : ''}
                          </span>
                          {/* Read-only even when graded -- a teacher checking a
                              contested mark needs the submission, not just the
                              number (T-199). */}
                          {a.id && (
                            <button
                              type="button"
                              onClick={() => setOpenAttemptId(isOpen ? null : a.id)}
                              className="transition hover:opacity-70"
                              style={{ fontFamily: sans, fontSize: 11, fontWeight: 700, color: blueText, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}
                            >
                              {isOpen ? 'Hide answers' : 'View answers'}
                            </button>
                          )}
                        </span>
                      </div>
                      {isOpen && (
                        <AttemptAnswers
                          attempt={a}
                          quiz={quiz}
                          onMarked={(result) => onMarked(a.id, result)}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <Link
            to={`/teacher/classes/${classId}`}
            onClick={onClose}
            style={{ fontSize: 13, fontWeight: 600, color: blueText, textDecoration: 'underline' }}
          >
            Open in class roster →
          </Link>
        </div>
      </div>
    </div>
  )
}

/* One class's gradebook is ready to take scores. The publish notice and the hint
   beside the class checkbox have to agree about that, so they read it here
   instead of each spelling the condition out. */
function hasGradeConfig(gb) {
  return Boolean(gb?.configured && gb.components?.length && gb.periods?.length)
}

/* The component options for one class, split by track so a laboratory
   component can never be picked out of a list that looks like lecture. A
   lecture-only class gets one flat list, exactly as before. */
function ComponentOptions({ gb }) {
  const opt = (c) => (
    <option key={c.id} value={c.id}>
      {c.name} ({c.weight_percent}%)
    </option>
  )
  if (!hasLab(gb)) return <>{gb?.components?.map(opt)}</>
  const lecture = (gb.components ?? []).filter((c) => componentTrack(c) !== LAB)
  const lab = (gb.components ?? []).filter((c) => componentTrack(c) === LAB)
  return (
    <>
      <optgroup label="Lecture">{lecture.map(opt)}</optgroup>
      {/* Only offered because this class is configured with a laboratory --
          a Lecture only class never sees this group at all. */}
      <optgroup label="Laboratory">{lab.map(opt)}</optgroup>
    </>
  )
}

function PublishModal({ isOpen, onClose, assignedClasses, gradebooksMap, existingMappings, onConfirm, isPublishing }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { open: isOpen, label: 'Publish quiz', closeOnBackdrop: false })
  const [mappings, setMappings] = useState({})
  const [error, setError] = useState(null)
  // A missing pick is fixed on this same screen, so it shows above the dropdowns
  // and leaves them in place. `error` is for what blocks the dialog outright.
  const [pickError, setPickError] = useState(null)
  /* The class whose Grade Config is missing, not just its name in a sentence.
     "Please go to Grade Config" was the whole instruction, and the teacher had
     to find the page, then find this class inside it, then come back -- which
     is how a publish that refuses for a real reason still reads as "I press
     Publish and nothing happens". Holding the id lets the notice carry a link
     to the one page that fixes it. */
  const [unconfigured, setUnconfigured] = useState(null)

  useEffect(() => {
    if (!isOpen) return
    const initial = {}
    let err = null
    let blocked = null
    for (const c of assignedClasses) {
      const gb = gradebooksMap?.[c.id]
      if (!hasGradeConfig(gb)) {
        err = `Class "${c.section} · ${c.subject}" has no Grade Config yet, so there is nowhere to record the scores. Set its components and grading periods, then publish.`
        blocked = blocked ?? c
        continue
      }
      /* No guess. The mapping decides which half of a Lecture with
         Laboratory course a quiz counts toward, and a name-matched guess sent
         a laboratory quiz into a lecture component whenever the teacher did
         not look -- the exact failure §7 asks to remove. The only thing
         inherited is a mapping this quiz ALREADY has for this class, and only
         after checking both halves still exist in the class's current
         configuration: a republish should not make the teacher retype a
         choice they already made, but a stale id must not ride along either. */
      const prior = existingMappings?.[c.id]
      const componentOk = gb.components.some((comp) => comp.id === prior?.component_id)
      const periodOk = gb.periods.some((per) => per.id === prior?.grading_period_id)
      initial[c.id] = componentOk && periodOk
        ? { component_id: prior.component_id, grading_period_id: prior.grading_period_id, inherited: true }
        : { component_id: '', grading_period_id: '' }
    }
    setMappings(initial)
    setError(err)
    setPickError(null)
    setUnconfigured(blocked)
  }, [isOpen, assignedClasses, gradebooksMap, existingMappings])

  if (!isOpen) return null

  const handleConfirm = () => {
    const clean = {}
    for (const c of assignedClasses) {
      const m = mappings[c.id] ?? {}
      if (!m.component_id || !m.grading_period_id) {
        setPickError(`Choose the grading component and period for "${c.section}" — nothing is preselected.`)
        return
      }
      /* Each class is validated against its OWN gradebook. Classes are mapped
         independently, so a component id that is valid for one of them says
         nothing about another -- and a gradebook edited in another tab since
         this dialog opened can make a shown option stale. */
      const gb = gradebooksMap?.[c.id]
      if (!gb?.components?.some((comp) => comp.id === m.component_id)
        || !gb?.periods?.some((per) => per.id === m.grading_period_id)) {
        setPickError(
          `The grading component or period chosen for "${c.section}" is no longer part of that `
          + "class's grading setup. Reopen this dialog and choose again.",
        )
        return
      }
      // `inherited` is a flag for this dialog, not part of the stored mapping.
      clean[c.id] = { component_id: m.component_id, grading_period_id: m.grading_period_id }
    }
    onConfirm(clean)
  }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <div {...panelProps} style={{ width: '100%', maxWidth: 500, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '24px 28px 20px', borderBottom: '1px solid rgba(14,42,92,0.07)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <h2 style={{ ...serif, fontSize: 22, margin: 0, color: ink }}>Publish Quiz</h2>
        </div>
        <div style={{ padding: '24px 28px', overflowY: 'auto' }} className="flex flex-col gap-4">
          <p style={{ fontSize: 13.5, color: muted, lineHeight: 1.55, margin: 0 }}>
            Map this quiz to a grading component and grading period for each assigned class to create score records in their gradebooks.
          </p>
          {pickError && !error && <AlertBox>{pickError}</AlertBox>}
          {error && (
            <AlertBox>
              {error}
              {unconfigured && (
                <div style={{ marginTop: 8 }}>
                  <Link
                    to={`/teacher/classes/${unconfigured.id}/grading`}
                    style={{ color: blueText, fontWeight: 600, textDecoration: 'underline' }}
                  >
                    Open Grade Config for {unconfigured.section} →
                  </Link>
                </div>
              )}
            </AlertBox>
          )}

          {!error && assignedClasses.map((c) => {
            const gb = gradebooksMap?.[c.id]
            const current = mappings[c.id] || {}
            return (
              <div key={c.id} style={{ border: `1px solid ${line}`, borderRadius: 12, padding: 14 }} className="space-y-3">
                <div style={{ fontWeight: 700, color: ink, fontSize: 14 }}>{c.section} · {c.subject}</div>
                {hasLab(gb) && (
                  <div style={{ fontSize: 11.5, color: muted, lineHeight: 1.45 }}>
                    This class is graded as <strong style={{ color: ink }}>Lecture with Laboratory</strong> —
                    pick the half this quiz belongs to. A laboratory quiz placed in a lecture component
                    counts toward the wrong result.
                  </div>
                )}
                {current.inherited && (
                  <div style={{ fontSize: 11.5, color: goldDeep, lineHeight: 1.45 }}>
                    Carried over from the last time this quiz was published to this class — check it still
                    fits before publishing.
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: muted, marginBottom: 4 }}>Grading Component</label>
                    <select
                      className="ak-input w-full"
                      aria-label={`Grading component for ${c.section}`}
                      value={current.component_id || ''}
                      onChange={(e) => { setPickError(null); setMappings({ ...mappings, [c.id]: { ...current, component_id: e.target.value, inherited: false } }) }}
                      style={{ ...fieldStyle, fontSize: 13, padding: '8px 10px' }}
                    >
                      <option value="">Choose a Component…</option>
                      <ComponentOptions gb={gb} />
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: muted, marginBottom: 4 }}>Grading Period</label>
                    <select
                      className="ak-input w-full"
                      aria-label={`Grading period for ${c.section}`}
                      value={current.grading_period_id || ''}
                      onChange={(e) => { setPickError(null); setMappings({ ...mappings, [c.id]: { ...current, grading_period_id: e.target.value, inherited: false } }) }}
                      style={{ ...fieldStyle, fontSize: 13, padding: '8px 10px' }}
                    >
                      <option value="">Choose a Period…</option>
                      {gb?.periods?.map((per) => (
                        <option key={per.id} value={per.id}>{per.name} ({per.weight_percent}%)</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, padding: '16px 28px', borderTop: '1px solid rgba(14,42,92,0.07)', background: 'rgba(14,42,92,0.02)', flexShrink: 0 }}>
          <button type="button" onClick={onClose} disabled={isPublishing} className="transition hover:brightness-105" style={btnModalGhost}>
            Cancel
          </button>
          <button type="button" onClick={handleConfirm} disabled={isPublishing || !!error || assignedClasses.length === 0} className="transition hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed" style={btnModalPrimary}>
            {isPublishing ? 'Publishing…' : 'Publish Quiz'}
            <GoldArrow />
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Why an unlimited quiz cannot be published as configured, or null.
 *
 * Unlimited attempts is bounded by the closing date and nothing else, so
 * without one the quiz never stops -- which is not what unlimited was asked
 * for. And an unlimited quiz has no last attempt, so results set to open
 * "after all attempts" would never open; `renderFeedback` would release them
 * after the first sitting instead, silently. Both block publishing rather
 * than saving, like the pool and feedback checks: a draft may be
 * half-configured, a quiz students can sit may not.
 */
function attemptsProblem(settings) {
  if (!settings?.attempts_unlimited) return null
  if (!settings.closes_at) {
    return 'Unlimited attempts needs a closing date — that date is the only thing that ends this quiz.'
  }
  if (settings.feedback_release === RELEASE_AFTER_ATTEMPTS) {
    return 'Unlimited attempts has no last attempt, so results set to open after all attempts would never open. Release them as soon as they submit, or when the quiz closes.'
  }
  return null
}

/**
 * Who a quiz is assigned to, named rather than counted.
 *
 * The header used to read "assigned to 1 class" while holding the class
 * objects it was counting -- the tester asked for the name and the subject
 * instead, the way the LMS his school uses says it. One class gets both, in
 * the ` · ` form this file already uses for a class. Several get the count
 * first, so it is never lost, then as many sections as read cleanly: subjects
 * differ across classes and repeating them turns the line into a paragraph.
 */
function describeAssignment(assignedClasses) {
  const names = assignedClasses.map((c) => c.section).filter(Boolean)
  if (names.length === 0) return { lead: 'not assigned', names: null }
  if (names.length === 1) {
    const one = assignedClasses[0]
    return { lead: 'assigned to', names: one.subject ? `${one.section} · ${one.subject}` : one.section }
  }
  const lead = `assigned to ${names.length} classes:`
  if (names.length <= 3) {
    return { lead, names: `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` }
  }
  return { lead, names: `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` }
}

function BuilderForm({ quiz, classes, gradebooksMap, refetch, syllabi }) {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [returnNotice, setReturnNotice] = useState(false)
  const remediationPath = remediationReturnPath(location.state?.remediationReturn)

  useEffect(() => {
    if (!returnNotice || !remediationPath) return undefined
    const timer = window.setTimeout(() => navigate(remediationPath, { replace: true }), 3000)
    return () => window.clearTimeout(timer)
  }, [returnNotice, remediationPath, navigate])
  const initialSettings = {
    title: quiz.title,
    // The sub-module the quiz is filed under. Kept in settings so a change
    // counts as unsaved like any other; module_id and syllabus_id are derived
    // from it at save time (lib/quizTopics.js), never edited on their own.
    topic_id: quiz.topic_id ?? '',
    instructions: quiz.instructions ?? '',
    time_limit_minutes: quiz.time_limit_minutes ?? '',
    attempts_allowed: unlimitedAttempts(quiz) ? 1 : quiz.attempts_allowed ?? 1,
    // Derived from attempts_allowed on load and folded back into it on save;
    // never stored as a field of its own.
    attempts_unlimited: unlimitedAttempts(quiz),
    shuffle_questions: quiz.shuffle_questions ?? false,
    shuffle_options: quiz.shuffle_options ?? false,
    prevent_backtracking: quiz.prevent_backtracking ?? false,
    opens_at: quiz.opens_at?.slice(0, 16) ?? '',
    closes_at: quiz.closes_at?.slice(0, 16) ?? '',
    // "Different deadline per class", and the dates when it is on
    // (lib/classDeadlines.js). Folded into closes_at / class_deadlines on save.
    per_class_deadlines: usesPerClassDeadlines(quiz),
    class_deadlines: usesPerClassDeadlines(quiz)
      ? startPerClass(classDeadlinesForForm(quiz), quiz.class_ids, quiz.closes_at?.slice(0, 16))
      : classDeadlinesForForm(quiz),
    // Who it is for (lib/quizAssignment.js); folded into assigned_to on save.
    assign_mode: assignmentMode(quiz.assigned_to),
    assigned_students: assignedStudentIds(quiz.assigned_to),
    // Defaults match what the product did before these settings existed, so
    // opening and re-saving an old quiz cannot change what it reveals or how
    // it is marked.
    feedback_release: quiz.feedback_release ?? RELEASE_IMMEDIATE,
    feedback_detail: quiz.feedback_detail ?? DETAIL_RATIONALE,
    scoring_attempt: quiz.scoring_attempt ?? 'best',
    pool_enabled: quiz.pool_enabled ?? false,
    pool_draw_count: quiz.pool_draw_count ?? '',
  }
  const initialClassIds = quiz.class_ids ?? []
  const initialQuestions = (quiz.questions ?? []).map(toEditable)

  const [settings, setSettings] = useState(initialSettings)
  const [assignedClassIds, setAssignedClassIds] = useState(initialClassIds)
  const [questions, setQuestions] = useState(initialQuestions)
  /* What was last written to Firestore. Compared against the live form to
     decide whether leaving costs the teacher anything -- see builderSnapshot
     for why this is a snapshot rather than a flag flipped by every onChange.
     State rather than a ref because `dirty` is read during render, and it has
     to re-render the Save row the moment a save lands. BuilderForm is keyed on
     quiz.id, so this resets per quiz. */
  const [savedSnapshot, setSavedSnapshot] = useState(
    () => builderSnapshot(initialSettings, initialClassIds, initialQuestions),
  )
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [isImportModalOpen, setIsImportModalOpen] = useState(false)

  const dirty = builderSnapshot(settings, assignedClassIds, questions) !== savedSnapshot
  /* A quiz that was just generated or created is already in Firestore, so
     `dirty` is false the moment it opens. Until the teacher keeps it, leaving
     asks Save as Draft or Discard instead (quizLeaveGuard.js). */
  const unconfirmed = isUnconfirmedNewQuiz(location.state)
  const guardMode = leaveGuardMode({ dirty, unconfirmed })
  const [leaveTo, setLeaveTo] = useState(null)
  const [leaving, setLeaving] = useState(null)
  // T-260: what stops this quiz being published, shown beside Publish.
  const publishBlocker = quizPublishError({ title: settings.title, questions, classIds: assignedClassIds })

  /* The Syllabus topic options come from the assigned classes' syllabi, read
     the same way every other teacher-side screen reads them (DATA-MODEL.md
     rule 3): `syllabi/{class.syllabus_id}` when the class has one -- already
     in the `syllabi` list, so resolved synchronously here, no read -- else
     the seed's `classes/{id}/syllabus/current`, one read per such class
     through a query keyed on exactly those ids. The split matters: a query
     that closed over `syllabi` cached its first, empty run and BSIT-C's
     topics never appeared. */
  const sortedClassIds = [...assignedClassIds].sort()
  const ownSyllabusByClass = {}
  const fallbackIds = []
  for (const cid of sortedClassIds) {
    const clazz = classes.find((c) => c.id === cid)
    const own = clazz?.syllabus_id ? syllabi.find((sy) => sy.id === clazz.syllabus_id) : null
    if (own) ownSyllabusByClass[cid] = { id: own.id, data: own }
    else fallbackIds.push(cid)
  }
  const { data: fallbackByClass = {} } = useQuery({
    queryKey: ['fs-quiz-editor-class-syllabus', fallbackIds],
    queryFn: async () => {
      const out = {}
      await Promise.all(fallbackIds.map(async (cid) => {
        try {
          const cur = await getDoc(doc(db, 'classes', cid, 'syllabus', 'current'))
          out[cid] = { id: null, data: cur.exists() ? cur.data() : null }
        } catch {
          out[cid] = { id: null, data: null }
        }
      }))
      return out
    },
    enabled: fallbackIds.length > 0,
  })
  const syllabusByClass = { ...fallbackByClass, ...ownSyllabusByClass }
  const topicChoices = topicOptions(assignedClassIds, classes, syllabusByClass)
  // A topic the quiz carries that is not among the options: the class it came
  // from is not ticked. Shown as its own row, kept on save, so unticking a
  // class does not silently unfile the quiz.
  const topicOrphaned = !!settings.topic_id && !topicChoices.some((t) => t.id === settings.topic_id)
  // Confirmed curriculum matches of the picked sub-module (lib/topicCurriculum.js).
  const topicCurriculum = curriculumForAny(Object.values(syllabusByClass).map((s) => s?.data), settings.topic_id)

  /* Everything below exists because the most expensive thing this screen can
     do is lose questions a teacher typed by hand. Authoring a quiz is twenty
     minutes of work that lives only in React state until Save draft is
     pressed, and there was nothing between that state and a stray click. */

  // Reload, tab close, and navigation out of the SPA. The browser shows its
  // own wording; assigning returnValue is what still arms it in Chrome. For a
  // new quiz it is the only warning a closing tab gets: the quiz then stays in
  // Drafts, as every quiz did before the Save-or-Discard popup.
  useEffect(() => {
    if (!guardMode) return
    const warn = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [guardMode])

  /* In-app navigation -- the sidebar, the breadcrumb, Back to Quizzes, any
     <Link> on the page. React Router's own useBlocker needs a data router and
     main.jsx mounts <BrowserRouter>, so this intercepts the click instead:
     capture phase, so it runs before Link's handler and can stop the
     navigation rather than undo it. Only armed while there is something to
     lose. Which clicks count as leaving is leaveTarget (quizLeaveGuard.js). */
  useEffect(() => {
    if (!guardMode) return
    const intercept = (e) => {
      const href = leaveTarget(e, window.location.pathname)
      if (!href) return
      e.preventDefault()
      e.stopPropagation()
      if (guardMode === 'save-or-discard') {
        setLeaveTo(href)
        return
      }
      confirmDialog({
        title: 'Leave Without Saving?',
        message: 'This quiz has changes that have not been saved. Leaving now discards them.',
        confirmLabel: 'Discard Changes',
        tone: 'danger',
      }).then((leave) => {
        if (leave) navigate(href)
      })
    }
    document.addEventListener('click', intercept, true)
    return () => document.removeEventListener('click', intercept, true)
  }, [guardMode, navigate])

  // Goes through the same path as auto-banking, so one 💾 click and a whole
  // generated quiz obey the same duplicate rule. It used to file the question
  // under topic_id alone, which left it in the bank browser's Uncategorized
  // folder even when the quiz belonged to a syllabus.
  const handleSaveToBank = async (q) => {
    try {
      const result = await bankQuestions({
        teacherId: profile.id,
        questions: [toPayload(q)],
        topicId: quiz.topic_id || null,
        topicLabel: quiz.topic_label || quiz.topic || null,
        syllabusId: quiz.syllabus_id || null,
        origin: q.ai_generated ? 'ai_generated' : 'manual',
        sourceQuizId: quiz.id ?? null,
      })
      const message = describeBankResult(result)
      if (result.saved) toast.success(message)
      else toast.info(message)
    } catch (err) {
      toast.error(`Could not save to the bank: ${err.message}`)
    }
  }

  const [bankingAll, setBankingAll] = useState(false)
  const handleSaveAllToBank = async () => {
    if (!questions.length) return
    setBankingAll(true)
    try {
      const result = await bankQuestions({
        teacherId: profile.id,
        questions: questions.map(toPayload),
        topicId: quiz.topic_id || null,
        topicLabel: quiz.topic_label || quiz.topic || null,
        syllabusId: quiz.syllabus_id || null,
        origin: quiz.origin || 'manual',
        sourceQuizId: quiz.id ?? null,
      })
      const message = describeBankResult(result)
      if (result.saved) toast.success(message)
      else toast.info(message)
    } catch (err) {
      toast.error(`Could not save to the Quiz Bank: ${err.message}`)
    } finally {
      setBankingAll(false)
    }
  }

  const set = (key) => (e) =>
    setSettings((s) => ({ ...s, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const totalPoints = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0)

  /* Shown while editing rather than only on publish: a pool whose points do
     not match is fixed by editing the questions right below this panel, and
     finding that out only when the Publish button refuses is a worse loop. */
  const poolWarning = poolProblem({ ...settings, questions: questions.map(toPayload) })
  // What will be written for the deadline: one Closes date, or one per class.
  const perClassActive = settings.per_class_deadlines && assignedClassIds.length > 1
  const deadlineWrite = deadlineFields({
    perClass: settings.per_class_deadlines,
    closesAt: settings.closes_at,
    map: settings.class_deadlines,
    classIds: assignedClassIds,
  })
  const windowSettings = { ...settings, class_ids: assignedClassIds, ...deadlineWrite }
  const feedbackWarning = feedbackProblem(windowSettings)
  // Unlimited needs a date that ends it for every class.
  const attemptsWarning = attemptsProblem({ ...windowSettings, closes_at: latestDeadline(windowSettings) })
  const assignedRoster = rosterIds(classes.filter((c) => assignedClassIds.includes(c.id)))
  const assignWarning = assignmentProblem(settings.assign_mode, settings.assigned_students, assignedRoster)
  const deadlinesWarning = perClassActive && classDeadlinesProblem({
    opensAt: settings.opens_at,
    map: settings.class_deadlines,
    classIds: assignedClassIds,
  })

  const toggleClass = (id) => {
    setAssignedClassIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  async function persist(extra = {}) {
    const payload = {
      title: settings.title,
      instructions: settings.instructions,
      time_limit_minutes: settings.time_limit_minutes ? Number(settings.time_limit_minutes) : null,
      attempts_allowed: settings.attempts_unlimited ? null : Number(settings.attempts_allowed) || 1,
      shuffle_questions: !!settings.shuffle_questions,
      shuffle_options: !!settings.shuffle_options,
      prevent_backtracking: !!settings.prevent_backtracking,
      opens_at: settings.opens_at || null,
      ...deadlineWrite,
      assigned_to: assignmentPayload(settings.assign_mode, settings.assigned_students, assignedRoster),
      feedback_release: settings.feedback_release,
      feedback_detail: settings.feedback_detail,
      scoring_attempt: settings.scoring_attempt,
      pool_enabled: !!settings.pool_enabled,
      pool_draw_count: settings.pool_enabled ? Number(settings.pool_draw_count) || null : null,
      class_ids: assignedClassIds,
      ...topicPatch(settings.topic_id, topicChoices, quiz),
      ...extra,
    }

    // Group 7: the answers never go into the quiz document. writeQuizWithKey
    // splits `questions` and writes `quizzes/{id}` and `quiz_keys/{id}` in one
    // batch, so a save cannot leave the key answering the previous paper.
    await writeQuizWithKey(quiz.id, payload, questions.map(toPayload), {
      merge: true,
      teacherId: quiz.teacher_id ?? profile?.id,
      schoolId: quiz.school_id ?? profile?.school_id ?? null,
      keyLoaded: quiz._keyLoaded === true,
      quiz,
    })
  }

  async function save() {
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      await persist()
      setSavedSnapshot(builderSnapshot(settings, assignedClassIds, questions))
      await confirmNewQuiz()
      refetch()
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  /**
   * The teacher has kept a quiz that was just created: drop the new-quiz
   * marker so leaving stops asking Save or Discard, and run the Quiz Bank save
   * the Generate dialog deferred. Replacing the history entry, rather than
   * holding a flag in React state, is what stops browser Back to this page
   * asking again. A bank failure does not undo the save.
   */
  async function confirmNewQuiz() {
    if (!unconfirmed) return
    const bank = deferredBank(location.state)
    navigate(`${location.pathname}${location.search}`, { replace: true, state: withoutNewQuiz(location.state) })
    if (!bank) return
    try {
      const result = await bankQuestions({
        teacherId: profile?.id,
        questions: questions.map(toPayload),
        topicId: bank.topicId ?? null,
        topicLabel: bank.topicLabel ?? null,
        syllabusId: bank.syllabusId ?? null,
        origin: 'ai_generated',
        sourceQuizId: quiz.id,
      })
      toast.success(describeBankResult(result))
    } catch (err) {
      toast.error(`Quiz saved, but the Quiz Bank save failed: ${err.message}`)
    }
  }

  async function saveAndLeave() {
    const href = leaveTo
    setLeaving('save')
    try {
      await persist()
      setSavedSnapshot(builderSnapshot(settings, assignedClassIds, questions))
      await confirmNewQuiz()
      setLeaveTo(null)
      refetch()
      toast.success('Quiz saved to your drafts.')
      navigate(href)
    } catch (err) {
      setLeaveTo(null)
      setError(err.message)
      toast.error(`Could not save the quiz: ${err.message}`)
    } finally {
      setLeaving(null)
    }
  }

  // Nothing was banked yet -- the bank save waits for confirmNewQuiz -- so
  // deleting the quiz and its key leaves nothing behind.
  async function discardAndLeave() {
    const href = leaveTo
    setLeaving('discard')
    try {
      await deleteQuizWithKey(quiz.id)
      setLeaveTo(null)
      toast.success('Quiz discarded.')
      navigate(href)
    } catch (err) {
      setLeaveTo(null)
      setError(err.message)
      toast.error(`Could not discard the quiz: ${err.message}`)
    } finally {
      setLeaving(null)
    }
  }

  /**
   * Refuse to publish, where the teacher is looking.
   *
   * The inline banner renders at the top of the form and Publish sits below
   * the last question, so on any quiz worth publishing the two are a screenful
   * or more apart. Setting only the banner is why "I press Publish and nothing
   * happens" was reported as a manually-created quiz being unpublishable: the
   * refusal was real, correct, and off-screen. The toast is the part the
   * teacher actually sees; the banner stays for the detail.
   */
  function refusePublish(message) {
    setError(message)
    toast.error(message)
  }

  async function publish() {
    // Reachable by keyboard even though the button is disabled, and silence
    // here reads exactly like the bug above.
    if (publishBlocker) {
      refusePublish(publishBlocker)
      return
    }
    /* Both are recoverable-by-editing problems, so they block publishing
       rather than saving: a draft is allowed to be half-configured, a quiz
       students can sit is not. */
    if (poolWarning) {
      refusePublish(poolWarning)
      return
    }
    if (feedbackWarning) {
      refusePublish(feedbackWarning)
      return
    }
    if (attemptsWarning) {
      refusePublish(attemptsWarning)
      return
    }
    if (deadlinesWarning) {
      refusePublish(deadlinesWarning)
      return
    }
    if (assignWarning) {
      refusePublish(assignWarning)
      return
    }
    // Open publish mapping modal
    setIsPublishModalOpen(true)
  }

  async function handleConfirmPublish(classMappings) {
    setIsPublishModalOpen(false)
    setPublishing(true)
    setError(null)
    try {
      // First save draft state changes to both db
      await persist()
      // Saved is kept: a new quiz stops asking Save or Discard from here,
      // whether or not the publish below goes through.
      await confirmNewQuiz()

      if (quiz._protectedRemediationAssessment) {
        setSavedSnapshot(builderSnapshot(settings, assignedClassIds, questions))
        toast.success('Assessment saved as a private reviewed draft. Publish the complete plan from Scaffolded Learning.')
        return
      }

      await updateDoc(doc(db, 'quizzes', quiz.id), {
        status: 'published',
        published_at: serverTimestamp(),
        class_mappings: classMappings,
      })
      // Everything on screen is now in Firestore, so leaving costs nothing and
      // the unsaved-changes guard must stand down before the view swaps to the
      // published one.
      setSavedSnapshot(builderSnapshot(settings, assignedClassIds, questions))

      // Tell the assigned students (tester report: a published quiz reached
      // nobody's bell). Through Flask, as every notice is; best-effort -- the
      // quiz is published whether or not this lands, and it never throws.
      await notifyQuizPublished(quiz.id)

      // What the mapping was always collected for. The row is created now,
      // empty, so the quiz appears in the record the moment it is published
      // rather than only once someone has taken it -- and the teacher can see
      // the column their scores are going to land in.
      const synced = await syncQuizToAllRecords({
        quiz: { id: quiz.id, title: settings.title, questions: questions.map(toPayload) },
        classMappings,
      })
      if (synced.skipped.length) toast.warning(`Published. ${synced.skipped.join(' ')}`, { duration: 0 })
      else toast.success('Published and added to the class record.')

      refetch()
      if (remediationPath) setReturnNotice(true)
    } catch (err) {
      // The mapping modal has closed by now, so the banner alone would be the
      // same invisible refusal the validation above had.
      refusePublish(err.message)
    } finally {
      setPublishing(false)
    }
  }

  const [removeDraft, removingDraft] = useAsyncAction(deleteQuiz)

  async function deleteQuiz() {
    if (!(await confirmDialog({
      title: 'Delete This Draft Quiz?',
      message: 'It has never been published, so no student has seen it. This cannot be undone.',
      confirmLabel: 'Delete Draft',
      tone: 'danger',
    }))) return
    try {
      await deleteQuizWithKey(quiz.id)
      navigate(`/teacher/quizzes`)
    } catch (err) {
      setError(err.message)
    }
  }

  const assignedClassesList = classes.filter(c => assignedClassIds.includes(c.id))

  /* The redesign (2026-12-12, owner-approved prototype): read-only views of
     the state above for the header, the side panel and the question list.
     Nothing here is saved. */
  const [activeSection, setActiveSection] = useState('qe-details')
  const [bloomFilter, setBloomFilter] = useState(null)
  const [openQuestions, setOpenQuestions] = useState(() => new Set())
  const [showAllQuestions, setShowAllQuestions] = useState(false)
  const toggleQuestion = (key) => setOpenQuestions((prev) => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  // A new question opens straight into its editor, with the list unfolded so
  // it is never added out of sight.
  const addQuestion = () => {
    const topic = topicChoices.find((item) => item.id === settings.topic_id)
    const fresh = blankQuestion({
      topic_id: settings.topic_id || null,
      topic_label: topic?.label ?? settings.topic_label ?? quiz.topic_label ?? null,
    })
    setQuestions([...questions, fresh])
    setOpenQuestions((prev) => new Set(prev).add(fresh._key))
    setShowAllQuestions(true)
    setBloomFilter(null)
  }
  const filteredQuestions = questions.map((q, i) => ({ q, i })).filter(({ q }) => matchesBloomFilter(q, bloomFilter))
  const shownQuestions = bloomFilter || showAllQuestions ? filteredQuestions : filteredQuestions.slice(0, QUESTION_PREVIEW)
  const filterLabel = BLOOMS_LEVELS.find((b) => b.key === bloomFilter)?.label ?? ''

  const missingConfig = gradebooksMap
    ? assignedClassesList
      .filter((c) => !hasGradeConfig(gradebooksMap[c.id]))
      .map((c) => ({ id: c.id, name: c.section || c.subject || 'A class' }))
    : null
  const checklist = publishChecklist({
    title: settings.title,
    questions,
    classIds: assignedClassIds,
    missingConfig,
    warnings: [poolWarning, feedbackWarning, attemptsWarning, assignWarning, deadlinesWarning],
  })
  const editorSections = [
    { id: 'qe-details', step: 1, label: 'Details', warn: !String(settings.title ?? '').trim() },
    { id: 'qe-who', step: 2, label: 'Who Takes It', warn: assignedClassIds.length === 0 || !!assignWarning },
    { id: 'qe-window', step: 3, label: "When It's Open", warn: !!deadlinesWarning },
    { id: 'qe-rules', step: 4, label: 'Attempts & Rules', warn: !!(attemptsWarning || poolWarning) },
    { id: 'qe-results', step: 5, label: 'Results', warn: !!feedbackWarning },
    { id: 'qe-questions', step: 6, label: 'Questions', warn: questions.length === 0 || questions.some((q) => !(Number(q.points) > 0)) },
  ]

  const attemptsCount = Math.min(10, Math.max(1, Number(settings.attempts_allowed) || 1))
  const attemptsLabel = settings.attempts_unlimited ? 'Unlimited' : `${attemptsCount} ${attemptsCount === 1 ? 'Attempt' : 'Attempts'}`
  const stepAttempts = (delta) => setSettings((s) => ({
    ...s,
    attempts_allowed: Math.min(10, Math.max(1, (Number(s.attempts_allowed) || 1) + delta)),
  }))
  const setFlag = (key) => (on) => setSettings((s) => ({ ...s, [key]: on }))

  const firstClass = assignedClassesList[0] ?? null
  const topicLabel = topicChoices.find((t) => t.id === settings.topic_id)?.label ?? ''
  const headerContext = [firstClass?.subject, topicLabel].filter(Boolean).join(' · ')
  // What a class's students read for the window: the same sentence their own
  // screens print (lib/deliverables.js), off the unsaved fields.
  const windowFor = (classId) => describeWindow(fromQuiz({ ...quiz, opens_at: settings.opens_at || null, ...deadlineWrite }, { classId }))
  const otherClasses = assignedClassesList.slice(1)
  const studentNote = !firstClass
    ? 'Assign a class to see what its students read.'
    : [
        perClassActive
          ? `Shown for ${firstClass.section}. ${otherClasses.map((c) => `${c.section} reads "${windowFor(c.id)}".`).join(' ')}`
          : otherClasses.length > 0 ? 'Every class reads the same deadline.' : '',
        settings.assign_mode === ASSIGN_STUDENTS ? 'Only the chosen students see it.' : '',
      ].filter(Boolean).join(' ')
  const dayTime = (value) => {
    const d = parseWindowDate(value)
    return d ? `${formatDay(d)}, ${formatTime(d)}` : ''
  }
  const perClassDates = assignedClassIds.map((id) => parseWindowDate(settings.class_deadlines?.[id])).filter(Boolean).sort((a, b) => a - b)
  const glance = [
    {
      label: 'For',
      value: settings.assign_mode === ASSIGN_STUDENTS
        ? `${settings.assigned_students.length} Chosen ${settings.assigned_students.length === 1 ? 'Student' : 'Students'}`
        : assignedClassIds.length > 0 ? `Everyone in ${assignedClassIds.length} ${assignedClassIds.length === 1 ? 'Class' : 'Classes'}` : 'No class yet',
    },
    { label: 'Opens', value: dayTime(settings.opens_at) || 'When you publish' },
    {
      label: 'Closes',
      value: perClassActive
        ? perClassDates.length
          ? `Per Class · ${formatDay(perClassDates[0])} – ${formatDay(perClassDates[perClassDates.length - 1])}`
          : 'Per Class · none set yet'
        : dayTime(settings.closes_at) || 'No deadline',
    },
    { label: 'Attempts', value: attemptsLabel },
    { label: 'Results', value: RELEASE_TEXT[settings.feedback_release]?.label ?? '—' },
    { label: "Bloom's", value: bloomSummary(questions) },
  ]

  return (
    <div>
      <SaveOrDiscardQuizDialog
        open={leaveTo !== null}
        busy={leaving}
        onSave={saveAndLeave}
        onDiscard={discardAndLeave}
        onStay={() => setLeaveTo(null)}
      />
      <EditorHeader
        title={settings.title.trim() || 'Untitled Quiz'}
        status="Draft"
        note={saving ? 'Saving…' : dirty ? 'Unsaved Changes' : 'All Changes Saved'}
        noteTone={dirty && !saving ? 'warn' : 'calm'}
        meta={(
          <HeaderStats
            stats={[
              { value: questions.length, label: questions.length === 1 ? 'Question' : 'Questions' },
              { value: totalPoints, label: totalPoints === 1 ? 'Point' : 'Points' },
              { value: assignedClassIds.length, label: assignedClassIds.length === 1 ? 'Class' : 'Classes' },
            ]}
            context={headerContext}
          />
        )}
        actions={(
          <>
            <button type="button" onClick={() => setPreviewOpen(true)} className="transition hover:bg-white/10" style={headerButtonStyle}>Preview</button>
            <button type="button" onClick={save} disabled={saving} className="transition hover:bg-white/10 disabled:opacity-50 disabled:cursor-not-allowed" style={headerButtonStyle}>
              {saving ? 'Saving…' : 'Save Draft'}
            </button>
            <button type="button" onClick={publish} disabled={saving || publishing || !!publishBlocker} className="transition hover:brightness-105 disabled:opacity-50 disabled:cursor-not-allowed" style={headerGoldStyle}>
              {publishing ? 'Publishing…' : 'Publish Quiz'}
            </button>
          </>
        )}
        footer={publishBlocker ? (
          /* Says why Publish is off, so a disabled button is never silent
             (T-260: title, questions, points above 0, a class). */
          <p role="status" style={{ margin: '12px 0 0', fontSize: 12.5, fontWeight: 600, color: gold, textAlign: 'right' }}>{publishBlocker}</p>
        ) : null}
      />
      <EditorNav sections={editorSections} active={activeSection} onPick={setActiveSection} />

      {returnNotice && remediationPath && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3" data-testid="remediation-return-notice">
          <span style={{ fontSize: 13, color: ink }}>Quiz published. Returning to the remediation plan in 3 seconds.</span>
          <button
            type="button"
            onClick={() => {
              setReturnNotice(false)
              navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
            }}
            className="font-bold underline"
            style={{ color: navy, background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
          >
            Stay on Quiz
          </button>
        </div>
      )}
      {error && (
        <p className="mb-4" style={{ fontSize: 13, color: red, background: 'rgba(192,57,43,0.07)', border: '1px solid rgba(192,57,43,0.3)', borderRadius: 10, padding: '10px 12px' }}>{error}</p>
      )}
      {saved && (
        <p className="mb-4" style={{ fontSize: 13, color: green, background: 'rgba(31,138,91,0.08)', border: '1px solid rgba(31,138,91,0.35)', borderRadius: 10, padding: '10px 12px' }}>Quiz saved.</p>
      )}
      {quiz.generated_by === 'ai_generated' && (
        <div className="mb-4 flex items-center gap-2.5" style={{ background: 'rgba(63,169,245,0.06)', border: '1px solid rgba(63,169,245,0.3)', borderRadius: 11, padding: '12px 14px', fontSize: 13, color: ink }}>
          <span style={{ display: 'inline-grid', placeItems: 'center', width: 22, height: 22, borderRadius: 7, background: 'rgba(63,169,245,0.2)', color: blueText, flexShrink: 0 }}>
            <Sparkles className="h-3 w-3" />
          </span>
          AI-generated draft — review every question and answer key before publishing.
        </div>
      )}

      <div className="flex flex-wrap items-start gap-6 pb-14">
        <div className="flex flex-col" style={{ flex: '999 1 640px', minWidth: 0, gap: 18 }}>

          <EditorSection id="qe-details" step={1} title="Details" hint="What students see at the top of the quiz.">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <label className="sm:col-span-2" style={pLabel}>
                Title
                <input className="ak-input" value={settings.title} onChange={set('title')} style={pField} />
              </label>
              <div>
                <label style={pLabel}>
                  Syllabus Topic
                  <select
                    className="ak-input"
                    value={settings.topic_id}
                    onChange={set('topic_id')}
                    disabled={assignedClassIds.length === 0}
                    style={{ ...pField, padding: '0 10px', cursor: assignedClassIds.length ? 'pointer' : 'not-allowed', opacity: assignedClassIds.length ? 1 : 0.55 }}
                  >
                    <option value="">— Not filed under a sub-module —</option>
                    {topicOrphaned && (
                      <option value={settings.topic_id}>Current topic (its class is not assigned below)</option>
                    )}
                    {topicChoices.map((t) => (
                      <option key={t.id} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                </label>
                <p style={{ ...pHint, marginTop: 6 }}>
                  {assignedClassIds.length === 0
                    ? 'Pick a class under Who Takes It first — the sub-modules come from its syllabus.'
                    : topicChoices.length === 0
                      ? 'The assigned class has no syllabus yet, so there is nothing to file this under.'
                      : 'Files the quiz under this sub-module on the Modules tab, Scaffold Topics and the student’s review guide.'}
                </p>
                {topicCurriculum.length > 0 && (
                  <p style={{ ...pHint, marginTop: 4 }}>
                    Curriculum (teacher-confirmed on the syllabus): {curriculumLabel(topicCurriculum)}
                  </p>
                )}
              </div>
              <label style={pLabel}>
                Time Limit
                <select className="ak-input" value={settings.time_limit_minutes} onChange={set('time_limit_minutes')} style={{ ...pField, padding: '0 10px', cursor: 'pointer' }}>
                  <option value="">No Time Limit</option>
                  {timeLimitOptions(settings.time_limit_minutes).map((minutes) => (
                    <option key={minutes} value={minutes}>{minutes} minutes</option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2" style={pLabel}>
                Instructions (Optional)
                <textarea className="ak-input" rows={2} value={settings.instructions} onChange={set('instructions')} style={{ ...pField, height: 'auto', padding: '10px 12px', resize: 'vertical' }} />
              </label>
            </div>
          </EditorSection>

          <EditorSection id="qe-who" step={2} title="Who Takes It" hint="Pick the classes, then everyone in them or only some students.">
            <div style={pLabelText}>Assign to Classes</div>
            {classes.length === 0 ? (
              <p style={{ ...pHint, marginTop: 8 }}>You have no classes yet. Create one on My Classes first.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" style={{ marginTop: 8 }}>
                {classes.map((clazz) => {
                  /* Said here rather than only at Publish: a class with no
                     Grade Config refuses the quiz at the last step. No note
                     while the gradebooks load, or every class is accused. */
                  const needsConfig = gradebooksMap && !hasGradeConfig(gradebooksMap[clazz.id])
                  return (
                    <ClassCard
                      key={clazz.id}
                      section={clazz.section || clazz.id}
                      subject={clazz.subject}
                      count={rosterIds([clazz]).size}
                      note={gradebooksMap ? (needsConfig ? 'No Grade Config Yet' : 'Grade Config Ready') : null}
                      noteOk={!needsConfig}
                      on={assignedClassIds.includes(clazz.id)}
                      onToggle={() => toggleClass(clazz.id)}
                    />
                  )
                })}
              </div>
            )}
            <div style={{ marginTop: 20 }}>
              <AssignToField
                classes={assignedClassesList}
                mode={settings.assign_mode}
                selected={settings.assigned_students}
                onModeChange={(mode) => setSettings((s) => ({ ...s, assign_mode: mode }))}
                onToggle={(id) => setSettings((s) => ({ ...s, assigned_students: toggleStudent(s.assigned_students, id) }))}
              />
              {assignWarning && <div className="mt-2"><AlertBox tone="warn">{assignWarning}</AlertBox></div>}
            </div>
          </EditorSection>

          <EditorSection id="qe-window" step={3} title="When It's Open" hint="One deadline for everyone, or a deadline for each class.">
            <div className="grid items-start gap-3.5 sm:grid-cols-2">
              <label style={pLabel}>
                Opens
                <input className="ak-input" type="datetime-local" value={settings.opens_at} onChange={set('opens_at')} style={pField} />
              </label>
              {perClassActive ? (
                <div style={pLabel}>
                  Closes
                  <p style={{ ...pField, display: 'flex', alignItems: 'center', margin: 0, border: '1px dashed #C9D0DE', fontSize: 13.5, fontWeight: 500, color: '#4E5D78' }}>Set for Each Class Below</p>
                </div>
              ) : (
                <label style={pLabel}>
                  Closes
                  <input className="ak-input" type="datetime-local" value={settings.closes_at} onChange={set('closes_at')} style={pField} />
                </label>
              )}
            </div>
            <div style={{ marginTop: 16 }}>
              {assignedClassIds.length > 1 ? (
                <PerClassToggle
                  variant="row"
                  checked={settings.per_class_deadlines}
                  onChange={(on) =>
                    setSettings((s) => ({
                      ...s,
                      per_class_deadlines: on,
                      class_deadlines: on ? startPerClass(s.class_deadlines, assignedClassIds, s.closes_at) : s.class_deadlines,
                    }))
                  }
                />
              ) : (
                <p style={pHint}>Assign two or more classes to give each class its own deadline.</p>
              )}
            </div>
            {perClassActive && (
              <div style={{ marginTop: 14 }}>
                <ClassDeadlines
                  classes={assignedClassesList}
                  value={settings.class_deadlines}
                  onChange={(classId, due) =>
                    setSettings((s) => ({ ...s, class_deadlines: setClassDeadline(s.class_deadlines, classId, due) }))
                  }
                />
              </div>
            )}
            {deadlinesWarning && <div className="mt-3"><AlertBox tone="warn">{deadlinesWarning}</AlertBox></div>}
          </EditorSection>

          <EditorSection id="qe-rules" step={4} title="Attempts & Rules" hint="How many tries, and how the paper behaves.">
            <div className="flex flex-wrap items-center gap-4">
              <Stepper
                label={attemptsLabel}
                onDec={() => stepAttempts(-1)}
                onInc={() => stepAttempts(1)}
                decLabel="Fewer Attempts"
                incLabel="More Attempts"
                disabled={settings.attempts_unlimited}
              />
              <label className="flex items-center gap-2.5" style={{ fontSize: 14, fontWeight: 600, color: ink, cursor: 'pointer' }}>
                <input type="checkbox" checked={settings.attempts_unlimited} onChange={set('attempts_unlimited')} style={{ width: 18, height: 18, accentColor: navy }} />
                Unlimited Until It Closes
              </label>
            </div>
            {attemptsWarning && <div className="mt-3"><AlertBox tone="warn">{attemptsWarning}</AlertBox></div>}
            <div style={{ marginTop: 18, borderTop: '1px solid #EEF0F4' }}>
              <SwitchRow label="Shuffle Questions" hint="Each student gets the questions in a different order." on={!!settings.shuffle_questions} onChange={setFlag('shuffle_questions')} />
              <SwitchRow label="Shuffle Options" hint="Multiple-choice options are reordered per student." on={!!settings.shuffle_options} onChange={setFlag('shuffle_options')} />
              <SwitchRow label="Prevent Going Back" hint="Once answered, a question cannot be revisited." on={!!settings.prevent_backtracking} onChange={setFlag('prevent_backtracking')} />
              <SwitchRow label="Draw Random Subset" hint="The questions become a pool. Every student gets a different paper from it, the same one if they refresh." on={!!settings.pool_enabled} onChange={setFlag('pool_enabled')}>
                {settings.pool_enabled && (
                  <div className="flex flex-wrap items-end gap-3" style={{ marginTop: 12 }}>
                    <label style={{ ...pLabel, width: 160 }}>
                      Questions to Draw
                      <input
                        className="ak-input"
                        type="number"
                        min="1"
                        max={questions.length || 1}
                        value={settings.pool_draw_count}
                        onChange={set('pool_draw_count')}
                        style={{ ...pField, ...mono }}
                      />
                    </label>
                    <p style={{ fontSize: 12.5, color: '#4E5D78', margin: '0 0 12px', flex: 1, minWidth: 200 }}>
                      Pool of {questions.length}. Each paper is marked out of{' '}
                      <strong style={{ ...mono, color: ink }}>{drawTotalPoints({ ...settings, questions: questions.map(toPayload) })}</strong>.
                    </p>
                  </div>
                )}
              </SwitchRow>
            </div>
            {poolWarning && <div className="mt-3"><AlertBox tone="warn">{poolWarning}</AlertBox></div>}
            <QuizPasswordCard quiz={quiz} refetch={refetch} classes={classes ?? []} />
          </EditorSection>

          <EditorSection id="qe-results" step={5} title="Results" hint="When students see their score, and how much of it.">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {RELEASE_OPTIONS.map((r) => (
                <OptionTile
                  key={r.id}
                  label={RELEASE_TEXT[r.id]?.label ?? r.label}
                  hint={RELEASE_TEXT[r.id]?.hint ?? r.hint}
                  on={settings.feedback_release === r.id}
                  onPick={() => setSettings((s) => ({ ...s, feedback_release: r.id }))}
                />
              ))}
            </div>
            <div className="grid items-start gap-3.5 sm:grid-cols-2" style={{ marginTop: 16 }}>
              <label style={pLabel}>
                They See
                <select className="ak-input" value={settings.feedback_detail} onChange={set('feedback_detail')} disabled={settings.feedback_release === 'never'} style={{ ...pField, padding: '0 10px', cursor: 'pointer', opacity: settings.feedback_release === 'never' ? 0.5 : 1 }}>
                  {DETAIL_OPTIONS.map((d) => (
                    <option key={d.id} value={d.id}>{DETAIL_TEXT[d.id] ?? d.label}</option>
                  ))}
                </select>
              </label>
              <div>
                <label style={pLabel}>
                  Score That Counts
                  <select className="ak-input" value={settings.scoring_attempt} onChange={set('scoring_attempt')} style={{ ...pField, padding: '0 10px', cursor: 'pointer' }}>
                    {SCORING_POLICIES.map((sp) => (
                      <option key={sp.id} value={sp.id}>{SCORING_TEXT[sp.id] ?? sp.label}</option>
                    ))}
                  </select>
                </label>
                <p style={{ ...pHint, marginTop: 6 }}>{SCORING_POLICIES.find((sp) => sp.id === settings.scoring_attempt)?.hint}</p>
              </div>
            </div>
            {/* The two choices combine into something neither says on its
                own, so state the result rather than leave it to be inferred. */}
            <p style={{ fontSize: 12.5, color: ink, background: 'rgba(63,169,245,0.06)', border: '1px solid rgba(63,169,245,0.25)', borderRadius: 10, padding: '9px 12px', margin: '14px 0 0' }}>
              {describeFeedback(settings)}
            </p>
            {feedbackWarning && <div className="mt-3"><AlertBox tone="warn">{feedbackWarning}</AlertBox></div>}
          </EditorSection>

          <EditorSection
            id="qe-questions"
            step={6}
            title="Questions"
            hint={`${questions.length} ${questions.length === 1 ? 'Question' : 'Questions'} · ${totalPoints} ${totalPoints === 1 ? 'Point' : 'Points'}`}
            extra={(
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setIsImportModalOpen(true)} className="transition hover:bg-slate-50" style={sectionButtonStyle}>
                  <BookOpen className="h-3.5 w-3.5" /> From Bank
                </button>
                <button type="button" onClick={handleSaveAllToBank} disabled={bankingAll || !questions.length} className="transition hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed" style={sectionButtonStyle}>
                  {bankingAll ? 'Saving…' : 'Add to Quiz Bank'}
                </button>
                <button type="button" onClick={addQuestion} className="transition hover:brightness-110" style={{ ...sectionButtonStyle, border: 0, background: navy, color: '#FFFFFF' }}>
                  + Add Question
                </button>
              </div>
            )}
          >
            <BloomMix questions={questions} filter={bloomFilter} onFilter={setBloomFilter} />
            {bloomFilter && (
              <div className="flex flex-wrap items-center justify-between gap-2.5" style={{ marginTop: 14, fontSize: 13, color: ink }}>
                <span>Showing <strong>{filterLabel}</strong> questions only</span>
                <button type="button" onClick={() => setBloomFilter(null)} style={{ ...sectionButtonStyle, minHeight: 34, fontSize: 12.5, borderRadius: 8 }}>Show All Levels</button>
              </div>
            )}
            <div className="flex flex-col gap-2.5" style={{ marginTop: 14 }}>
              {questions.length === 0 && (
                <p style={{ ...pHint, fontSize: 13 }}>No questions yet. Add one, or bring some in From Bank.</p>
              )}
              {bloomFilter && filteredQuestions.length === 0 && (
                <p style={{ ...pHint, fontSize: 13 }}>No question at this level yet.</p>
              )}
              {shownQuestions.map(({ q, i }) => (
                <QuestionRow
                  key={q._key}
                  n={i + 1}
                  type={TYPE_LABELS[q.qtype] ?? q.qtype}
                  level={q.blooms_level}
                  objective={q.objective}
                  flagged={!!(q.ai_generated && q.off_objective)}
                  text={q.text}
                  points={`${Number(q.points) || 0} ${Number(q.points) === 1 ? 'pt' : 'pts'}`}
                  open={openQuestions.has(q._key)}
                  onToggle={() => toggleQuestion(q._key)}
                >
                  <QuestionCard
                    q={q}
                    index={i}
                    update={(patch) => setQuestions(questions.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
                    remove={() => setQuestions(questions.filter((_, j) => j !== i))}
                    moveUp={() => i > 0 && setQuestions(questions.map((x, j) => (j === i - 1 ? questions[i] : j === i ? questions[i - 1] : x)))}
                    moveDown={() => i < questions.length - 1 && setQuestions(questions.map((x, j) => (j === i ? questions[i + 1] : j === i + 1 ? questions[i] : x)))}
                    saveToBank={() => handleSaveToBank(q)}
                    curriculumRefs={topicCurriculum}
                  />
                </QuestionRow>
              ))}
              {!bloomFilter && filteredQuestions.length > QUESTION_PREVIEW && (
                <button
                  type="button"
                  onClick={() => setShowAllQuestions((v) => !v)}
                  style={{ minHeight: 44, borderRadius: 12, border: '1px dashed #C9D0DE', background: 'transparent', fontWeight: 700, fontSize: 13.5, fontFamily: sans, color: navy, cursor: 'pointer' }}
                >
                  {showAllQuestions ? 'Show Fewer' : `Show All ${questions.length} Questions`}
                </button>
              )}
            </div>
          </EditorSection>

          <div className="flex justify-end">
            <button type="button" onClick={removeDraft} disabled={removingDraft} className="transition hover:brightness-105 disabled:opacity-50" style={btnDanger}>
              {removingDraft ? 'Deleting…' : 'Delete Draft'}
            </button>
          </div>
        </div>

        {/* The side panel restates, never decides: the checklist is the same
            checks Publish makes (lib/quizEditorChecks.js). */}
        <aside aria-label="Quiz summary" className="flex flex-col" style={{ flex: '1 1 320px', minWidth: 0, gap: 18 }}>
          <StudentView
            title={settings.title.trim() || 'Untitled Quiz'}
            context={firstClass ? [firstClass.subject, firstClass.section].filter(Boolean).join(' · ') : ''}
            due={windowFor(firstClass?.id ?? '')}
            rules={`${settings.time_limit_minutes ? `${settings.time_limit_minutes} min` : 'No Time Limit'} · ${settings.attempts_unlimited ? 'Unlimited Tries' : attemptsLabel}`}
            note={studentNote}
          />
          <PublishChecklist items={checklist} linkFor={(classId) => `/teacher/classes/${classId}/grading`} />
          <AtAGlance rows={glance} />
        </aside>
      </div>

      {previewOpen && (
        <PreviewModal
          title={settings.title}
          instructions={settings.instructions}
          questions={questions}
          onClose={() => setPreviewOpen(false)}
        />
      )}

      <PublishModal
        isOpen={isPublishModalOpen}
        onClose={() => setIsPublishModalOpen(false)}
        assignedClasses={assignedClassesList}
        gradebooksMap={gradebooksMap}
        existingMappings={quiz.class_mappings}
        onConfirm={handleConfirmPublish}
        isPublishing={publishing}
      />

      <ImportFromBankModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        syllabi={syllabi}
        onImport={(importedQuestions) => {
          const formatted = importedQuestions.map(q => ({
            ...toEditable(q),
            id: null
          }))
          setQuestions(prev => [...prev, ...formatted])
        }}
      />
    </div>
  )
}

/**
 * The quiz as a student will see it (T-260), drawn by the student player's own
 * QuestionView so the two cannot drift. Answers picked here go nowhere. Mounted
 * only while open, so each opening starts blank.
 */
export function PreviewModal({ title, instructions, questions, onClose }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Preview quiz' })
  // toPayload mints option ids, so it runs once rather than on every render.
  const [paper] = useState(() => questions.map(toPayload))
  const [answers, setAnswers] = useState({})
  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <div {...panelProps} style={{ width: '100%', maxWidth: 680, background: '#F7F8FB', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '20px 28px', background: '#FFFFFF', borderBottom: '1px solid rgba(14,42,92,0.07)', flexShrink: 0 }}>
          <p style={{ ...mono, fontSize: 11, color: goldDeep, margin: 0, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Student preview · answers are not saved</p>
          <h2 style={{ ...serif, fontSize: 22, margin: '4px 0 0', color: ink }}>{title?.trim() || 'Untitled quiz'}</h2>
          {instructions?.trim() && <p style={{ fontSize: 13.5, color: muted, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{instructions}</p>}
        </div>
        <div style={{ padding: '20px 28px', overflowY: 'auto' }} className="flex flex-col gap-5">
          {paper.length === 0 && <p style={{ color: faint, fontSize: 14 }}>This quiz has no questions yet.</p>}
          {paper.map((q, i) => (
            <section key={q.id} aria-label={`Question ${i + 1}`}>
              <p style={{ ...mono, fontSize: 11.5, color: faint, margin: '0 0 6px' }}>
                Question {i + 1} of {paper.length} · {q.points} {Number(q.points) === 1 ? 'point' : 'points'}
              </p>
              <p style={{ fontSize: 15.5, color: ink, fontWeight: 600, margin: '0 0 12px', whiteSpace: 'pre-wrap' }}>{q.text || <em style={{ color: faint }}>No question text</em>}</p>
              <QuestionView q={q} answer={answers[q.id]} setAnswer={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
            </section>
          ))}
        </div>
        <div style={{ padding: '16px 28px', background: '#FFFFFF', borderTop: '1px solid rgba(14,42,92,0.07)', display: 'flex', justifyContent: 'flex-end', flexShrink: 0 }}>
          <button type="button" onClick={onClose} className="transition hover:brightness-105" style={btnModalGhost}>Close Preview</button>
        </div>
      </div>
    </div>
  )
}

function ImportFromBankModal({ isOpen, onClose, syllabi, onImport }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { open: isOpen, label: 'Import questions from the quiz bank', closeOnBackdrop: false })
  const [selectedNode, setSelectedNode] = useState({ type: 'uncategorized' })
  const [expandedSyllabi, setExpandedSyllabi] = useState({})
  const [expandedModules, setExpandedModules] = useState({})
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState([])

  const toggleSyllabus = (id) => {
    setExpandedSyllabi(prev => ({ ...prev, [id]: !prev[id] }))
  }
  const toggleModule = (id) => {
    setExpandedModules(prev => ({ ...prev, [id]: !prev[id] }))
  }

  const { data: allBankedQuestions = [], isLoading } = useBankedQuestions({ enabled: isOpen })
  const bankedQuestions = filterBankedQuestions(allBankedQuestions, selectedNode)

  if (!isOpen) return null

  const filteredQuestions = bankedQuestions.filter(q => {
    const term = search.toLowerCase().trim()
    if (!term) return true
    const textMatch = q.text.toLowerCase().includes(term)
    const tagMatch = q.tags?.toLowerCase().includes(term)
    return textMatch || tagMatch
  })

  const toggleSelect = (id) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const handleImport = () => {
    const selected = bankedQuestions.filter(q => selectedIds.includes(q.id))
    onImport(selected)
    setSelectedIds([])
    onClose()
  }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <div {...panelProps} style={{ width: '100%', maxWidth: 760, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '24px 28px 20px', borderBottom: '1px solid rgba(14,42,92,0.07)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <h2 style={{ ...serif, fontSize: 22, margin: 0, color: ink }}>Import Questions from Quiz Bank</h2>
        </div>

        <div className="flex-1 flex overflow-hidden min-h-0">
          {/* Sidebar */}
          <div className="w-56 border-r border-slate-100 p-4 overflow-y-auto">
            <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Folders</h4>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setSelectedNode({ type: 'uncategorized' })}
                className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded text-left text-xs font-semibold transition ${
                  selectedNode.type === 'uncategorized'
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>📦</span>
                <span>Uncategorized</span>
              </button>

              {syllabi.map(s => {
                const isExpanded = !!expandedSyllabi[s.id]
                const isSelected = selectedNode.type === 'syllabus' && selectedNode.syllabusId === s.id
                return (
                  <div key={s.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => setSelectedNode({ type: 'syllabus', syllabusId: s.id })}
                        className={`flex-1 flex items-center gap-1.5 px-2 py-1.5 rounded text-left text-xs font-semibold transition min-w-0 ${
                          isSelected
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <BookOpen className="h-3 w-3 flex-shrink-0" />
                        <span className="truncate text-xs">{s.title}</span>
                      </button>
                      {s.modules?.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleSyllabus(s.id)}
                          aria-expanded={!!expandedSyllabi[s.id]}
                          title={expandedSyllabi[s.id] ? `Collapse ${s.title}` : `Expand ${s.title}`}
                          aria-label={expandedSyllabi[s.id] ? `Collapse ${s.title}` : `Expand ${s.title}`}
                          className="p-0.5 hover:bg-slate-100 rounded text-slate-400 flex-shrink-0"
                        >
                          <span className={`block text-[8px] transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}>
                            ▶
                          </span>
                        </button>
                      )}
                    </div>

                    {isExpanded && s.modules?.map(m => {
                      const isModExpanded = !!expandedModules[m.id]
                      return (
                        <div key={m.id} className="pl-3 space-y-1 min-w-0">
                          <div className="flex items-center justify-between gap-1 min-w-0">
                            <span className="text-[10px] font-bold text-slate-400 truncate py-1 flex-1 min-w-0">
                              📂 {m.title}
                            </span>
                            {m.topics?.length > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleModule(m.id)}
                                aria-expanded={!!expandedModules[m.id]}
                                title={expandedModules[m.id] ? `Collapse ${m.title}` : `Expand ${m.title}`}
                                aria-label={expandedModules[m.id] ? `Collapse ${m.title}` : `Expand ${m.title}`}
                                className="p-0.5 hover:bg-slate-100 rounded text-slate-400 flex-shrink-0"
                              >
                                <span className={`block text-[6px] transition-transform duration-200 ${isModExpanded ? 'rotate-90' : ''}`}>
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
                                type="button"
                                onClick={() => setSelectedNode({ type: 'topic', topicId: t.id, syllabusId: s.id })}
                                className={`w-full pl-4 pr-1 py-1 rounded text-left text-[11px] font-medium transition truncate block min-w-0 ${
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

          {/* Main Area */}
          <div className="flex-1 p-4 overflow-y-auto flex flex-col gap-3">
            <input
              placeholder="Search questions by text or tag..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ak-input w-full flex-shrink-0"
              style={{ ...fieldStyle, padding: '7px 10px', fontSize: 12.5 }}
            />

            {isLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading questions...</div>
            ) : filteredQuestions.length === 0 ? (
              <div className="p-8 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-400">
                No questions found in this folder.
              </div>
            ) : (
              <div className="space-y-2">
                {filteredQuestions.map(q => {
                  const checked = selectedIds.includes(q.id)
                  return (
                    <label
                      key={q.id}
                      className={`flex items-start gap-3 p-3 rounded-lg border transition cursor-pointer text-xs ${
                        checked
                          ? 'border-indigo-300 bg-indigo-50/20'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(q.id)}
                        className="rounded text-indigo-600 mt-0.5"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                          <span className="font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                            {TYPE_LABELS[q.qtype] || q.qtype}
                          </span>
                          <span className="text-slate-400 text-[10px]">{q.points} pts</span>
                          {q.tags && q.tags.split(',').map((t, idx) => (
                            <span key={idx} className="text-[9px] text-indigo-600">
                              #{t.trim()}
                            </span>
                          ))}
                        </div>
                        <p className="font-semibold text-slate-800 leading-normal">{q.text}</p>
                        
                        {q.qtype === 'mcq' && q.options && (
                          <div className="mt-1 space-y-0.5 text-[11px] text-slate-500">
                            {q.options.map((o, idx) => (
                              <div key={idx} className="flex items-start gap-1.5">
                                <span className={`h-1.5 w-1.5 rounded-full mt-1.5 flex-shrink-0 ${o.is_correct ? 'bg-green-500' : 'bg-slate-300'}`} />
                                <span className={`break-words flex-1 ${o.is_correct ? 'font-semibold text-slate-700' : ''}`}>{o.text}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </label>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, padding: '16px 28px', borderTop: '1px solid rgba(14,42,92,0.07)', background: 'rgba(14,42,92,0.02)', flexShrink: 0 }}>
          <button type="button" onClick={onClose} className="transition hover:brightness-105" style={btnModalGhost}>
            Cancel
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={handleImport}
            className="transition hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
            style={btnModalPrimary}
          >
            Import Selected ({selectedIds.length})
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Correcting a typo on a live quiz (T-74) -- a question's prompt and, for
 * multiple choice, its options' text. Nothing else here is editable: no id,
 * type, points, or correctness field has an input in this dialog, so the
 * only way `wordingEditError` ever fires is a bug, not a teacher's typing --
 * it stands as the check that would catch one.
 */
/**
 * T-259: an optional password a student enters before starting. The secret
 * lives in a document no client can open; this card reads and writes it only
 * through Flask (app/api/quiz_password.py). The quiz document it is passed
 * carries just `password_required`, which is all a student can ever see.
 */
export function QuizPasswordCard({ quiz, refetch }) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState(null)
  const [draft, setDraft] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [names, setNames] = useState({})
  const on = state ? state.required : quiz.password_required === true
  const saved = state?.password ?? ''

  async function load() {
    setBusy(true)
    setError(null)
    try {
      const data = await api(`/api/quizzes/${quiz.id}/password`)
      setState(data)
      setDraft(data.password ?? '')
      const ids = [...new Set((data.log ?? []).map((r) => r.student_id))]
      const users = ids.length ? await fetchUsersByIds(ids) : []
      setNames(Object.fromEntries(users.map((u) => [u.id, `${u.first_name ?? ''} ${u.last_name ?? ''}`.trim() || 'A student'])))
    } catch {
      setError('Could not load the quiz password. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function save(body, done) {
    setBusy(true)
    setError(null)
    try {
      const data = await api(`/api/quizzes/${quiz.id}/password`, { method: 'PUT', body })
      setState((s) => ({ ...s, ...data }))
      setDraft(data.password ?? '')
      refetch()
      toast.success(done)
    } catch (err) {
      setError(err?.status === 400 ? err.message : 'Could not save the quiz password. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  function toggleOpen() {
    if (!open && !state) load()
    setOpen((o) => !o)
  }

  return (
    <div className="mt-4" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 14, padding: '12px 16px' }}>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2" style={{ fontSize: 14, fontWeight: 700, color: ink }}>
          <Lock className="h-4 w-4" /> Quiz Password
          <span style={{ ...mono, fontSize: 11, fontWeight: 600, color: on ? green : muted }}>{on ? 'ON' : 'OFF'}</span>
        </span>
        <button type="button" onClick={toggleOpen} className="transition hover:opacity-70" style={linkBtn}>
          {open ? 'Hide' : 'Manage'}
        </button>
      </div>
      {open && (
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Quiz password"
              type={show ? 'text' : 'password'}
              autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="4 to 64 characters"
              className="ak-input"
              style={{ ...fieldStyle, flex: '1 1 200px', width: 'auto' }}
            />
            <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide password' : 'Show password'} className="transition hover:opacity-70" style={linkBtn}>
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
            <button type="button" disabled={busy} onClick={() => save({ generate: true }, 'New password generated. Students who entered the old one need this one to start.')} className="disabled:opacity-50" style={btnGhost}>
              Generate
            </button>
            <button type="button" disabled={busy || draft.trim().length < 4 || draft.trim() === saved} onClick={() => save({ password: draft }, 'Password saved. Students who entered the old one need this one to start.')} className="disabled:opacity-50 disabled:cursor-not-allowed" style={btnGhost}>
              Save Password
            </button>
          </div>
          <label className="flex items-center gap-2" style={{ fontSize: 13, color: ink }}>
            <input type="checkbox" checked={on} disabled={busy || !saved} onChange={(e) => save({ required: e.target.checked }, e.target.checked ? 'Students now need the password to start.' : 'Password turned off. It is kept for when you turn it back on.')} style={{ accentColor: navy }} />
            Students need this password to start the quiz
          </label>
          <p style={{ fontSize: 12, color: muted, margin: 0 }}>
            Turning it off keeps the password. Changing it never touches attempts or scores; an attempt already started carries on.
          </p>
          {error && <p role="alert" style={{ fontSize: 13, color: red, margin: 0 }}>{error}</p>}
          {state && (
            <div>
              <p style={{ ...labelStyle, marginBottom: 4 }}>Password Entries</p>
              {(state.log ?? []).length === 0 ? (
                <p style={{ fontSize: 12.5, color: muted, margin: 0 }}>No one has entered it yet.</p>
              ) : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 180, overflowY: 'auto' }}>
                  {state.log.slice(0, 50).map((r, i) => (
                    <li key={i} style={{ fontSize: 12.5, color: ink, padding: '3px 0' }}>
                      {names[r.student_id] ?? 'A student'} · <span style={{ color: r.ok ? green : red, fontWeight: 600 }}>{r.ok ? 'right' : 'wrong'}</span> · {r.at ? new Date(r.at).toLocaleString() : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Change points or answers on a published quiz (T-261, owner scope "allow +
 * regrade"). The teacher must see who is affected before saving: Save stays
 * off until the impact has been checked for exactly these edits, and saving
 * writes the quiz and key, regrades every finished attempt on the server
 * (which keeps the mark it replaced), then re-posts the class record.
 */
export function ChangeScoringModal({ quiz, onClose, refetch }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { label: 'Change scoring', closeOnBackdrop: false })
  const questions = quiz.questions ?? []
  const [edits, setEdits] = useState(() =>
    questions.map((q) => ({
      points: String(q.points ?? 1),
      correct: (q.options ?? []).find((o) => o.is_correct)?.id ?? null,
      tf: q.answer_key?.value ?? true,
      answersText: (q.answer_key?.answers ?? []).join('\n'),
    })),
  )
  const [preview, setPreview] = useState(null)
  const [names, setNames] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const next = applyScoringEdits(questions, edits)
  const problem = quizPublishError({ title: quiz.title, questions: next, classIds: quiz.class_ids ?? [] })
  const edit = (i, patch) => {
    setPreview(null) // any change makes the last impact check stale
    setEdits((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  }

  async function checkImpact() {
    setBusy(true)
    setError(null)
    try {
      const result = await api(`/api/quizzes/${quiz.id}/regrade`, { method: 'POST', body: { dry_run: true, questions: next } })
      const ids = [...new Set((result.attempts ?? []).map((a) => a.student_id))]
      const users = ids.length ? await fetchUsersByIds(ids) : []
      setNames(Object.fromEntries(users.map((u) => [u.id, `${u.first_name ?? ''} ${u.last_name ?? ''}`.trim() || 'A student'])))
      setPreview(result)
    } catch {
      setError('Could not check which marks would change. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function saveAndRegrade() {
    setBusy(true)
    setError(null)
    try {
      await writeQuizWithKey(quiz.id, { class_ids: quiz.class_ids ?? [] }, next, {
        merge: true,
        teacherId: quiz.teacher_id,
        schoolId: quiz.school_id ?? null,
        keyLoaded: quiz._keyLoaded === true,
        quiz,
      })
      const result = await api(`/api/quizzes/${quiz.id}/regrade`, { method: 'POST', body: {} })
      // The record reads the attempts, so it is re-posted after the regrade,
      // through the same sync that keeps hand-typed and recovered marks.
      const synced = await syncQuizToAllRecords({ quiz: { ...quiz, questions: next }, classMappings: quiz.class_mappings })
      refetch()
      const moved = result.changed_attempts ?? 0
      toast.success(`Scoring saved. ${moved} mark${moved === 1 ? '' : 's'} regraded${synced.skipped?.length ? `; ${synced.skipped.join(' ')}` : ' and the class record updated.'}`)
      onClose()
    } catch {
      setError('Could not save and regrade. Nothing was regraded if the save failed; check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <div {...panelProps} style={{ width: '100%', maxWidth: 640, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '22px 28px 16px', borderBottom: '1px solid rgba(14,42,92,0.07)', flexShrink: 0 }}>
          <h2 style={{ ...serif, fontSize: 22, margin: 0, color: ink }}>Change Scoring</h2>
          <p style={{ fontSize: 13, color: muted, margin: '6px 0 0' }}>Points and answers only. Students who already finished are regraded, and you see whose marks change before anything is saved.</p>
        </div>
        <div style={{ padding: '18px 28px', overflowY: 'auto' }} className="flex flex-col gap-4">
          {questions.map((q, i) => (
            <div key={q.id} style={{ borderBottom: '1px solid rgba(14,42,92,0.06)', paddingBottom: 12 }}>
              <div className="flex items-start justify-between gap-3">
                <p style={{ fontSize: 14, color: ink, fontWeight: 600, margin: 0 }}>Q{i + 1}. {q.text}</p>
                <label style={{ ...mono, fontSize: 12, color: muted, whiteSpace: 'nowrap' }}>
                  <input aria-label={`Points for question ${i + 1}`} type="number" min="0.5" step="0.5" value={edits[i].points} onChange={(e) => edit(i, { points: e.target.value })} className="ak-input" style={{ ...fieldStyle, width: 70, padding: '6px 8px', textAlign: 'right' }} /> pts
                </label>
              </div>
              {q.qtype === 'mcq' && (q.options ?? []).map((o) => (
                <label key={o.id} className="flex items-center gap-2" style={{ fontSize: 13, color: ink, marginTop: 6 }}>
                  <input type="radio" name={`correct-${q.id}`} checked={edits[i].correct === o.id} onChange={() => edit(i, { correct: o.id })} style={{ accentColor: navy }} />
                  {o.text}
                </label>
              ))}
              {q.qtype === 'true_false' && (
                <select aria-label={`Answer for question ${i + 1}`} value={String(edits[i].tf)} onChange={(e) => edit(i, { tf: e.target.value === 'true' })} className="ak-input" style={{ ...fieldStyle, marginTop: 6, width: 140 }}>
                  <option value="true">True</option>
                  <option value="false">False</option>
                </select>
              )}
              {q.qtype === 'short_answer' && (
                <textarea aria-label={`Accepted answers for question ${i + 1}`} rows={2} value={edits[i].answersText} onChange={(e) => edit(i, { answersText: e.target.value })} className="ak-input" style={{ ...fieldStyle, marginTop: 6, resize: 'vertical' }} />
              )}
            </div>
          ))}
          {problem && <p role="status" style={{ fontSize: 13, color: goldDeep, margin: 0 }}>{problem}</p>}
          {preview && (
            <div role="alert" style={{ background: 'rgba(245,197,24,0.12)', border: '1px solid rgba(245,197,24,0.5)', borderRadius: 12, padding: '12px 14px', fontSize: 13, color: ink }}>
              {describeRegrade(preview, (id) => names[id] ?? 'A student').map((line) => <p key={line} style={{ margin: '2px 0' }}>{line}</p>)}
            </div>
          )}
          {error && <p style={{ fontSize: 13, color: red, margin: 0 }}>{error}</p>}
        </div>
        <div style={{ padding: '16px 28px', borderTop: '1px solid rgba(14,42,92,0.07)', display: 'flex', justifyContent: 'flex-end', gap: 10, flexShrink: 0 }}>
          <button type="button" onClick={onClose} disabled={busy} style={btnModalGhost}>Cancel</button>
          <button type="button" onClick={checkImpact} disabled={busy || !!problem} className="disabled:opacity-50" style={btnModalGhost}>
            {busy && !preview ? 'Checking…' : 'Check impact'}
          </button>
          <button type="button" onClick={saveAndRegrade} disabled={busy || !preview || !!problem} className="disabled:opacity-50 disabled:cursor-not-allowed" style={btnModalPrimary}>
            {busy && preview ? 'Saving…' : 'Save and regrade'}
          </button>
        </div>
      </div>
    </div>
  )
}

function EditWordingModal({ isOpen, onClose, quiz, refetch }) {
  const { overlayProps, panelProps } = useDialogBehavior(onClose, { open: isOpen, label: 'Edit wording', closeOnBackdrop: false })
  const [edits, setEdits] = useState([])
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setError(null)
    setEdits(
      (quiz.questions ?? []).map((q) => ({
        id: q.id,
        text: q.text ?? '',
        options: (q.options ?? []).map((o) => ({ id: o.id, text: o.text ?? '' })),
      })),
    )
  }, [isOpen, quiz.questions])

  if (!isOpen) return null

  const setQuestionText = (i, text) => setEdits((rows) => rows.map((r, j) => (j === i ? { ...r, text } : r)))
  const setOptionText = (i, k, text) =>
    setEdits((rows) =>
      rows.map((r, j) => (j === i ? { ...r, options: r.options.map((o, l) => (l === k ? { ...o, text } : o)) } : r)),
    )

  async function save() {
    setSaving(true)
    setError(null)
    try {
      const original = quiz.questions ?? []
      const next = applyWordingEdits(original, edits)
      const problem = wordingEditError(original, next)
      if (problem) {
        setError(problem)
        return
      }
      // Through the splitter like every other question write: a wording edit
      // does not touch the answers, but `next` carries them (the builder loads
      // the key merged in), and writing it back any other way would put them
      // into the student-readable document.
      await writeQuizWithKey(quiz.id, {}, next, {
        merge: true,
        teacherId: quiz.teacher_id,
        schoolId: quiz.school_id ?? null,
        keyLoaded: quiz._keyLoaded === true,
        quiz,
      })
      refetch()
      toast.success('Wording updated.')
      onClose()
    } catch {
      setError('Could not save the wording. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div {...overlayProps} style={{ position: 'fixed', inset: 0, background: 'rgba(14,23,51,0.55)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: 24 }}>
      <div {...panelProps} style={{ width: '100%', maxWidth: 560, background: '#FFFFFF', borderRadius: 20, boxShadow: '0 40px 80px -20px rgba(14,42,92,0.45)', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh' }}>
        <div style={{ padding: '24px 28px 20px', borderBottom: '1px solid rgba(14,42,92,0.07)', flexShrink: 0 }}>
          <h2 style={{ ...serif, fontSize: 22, margin: 0, color: ink }}>Edit Wording</h2>
          <p style={{ fontSize: 12.5, color: muted, margin: '6px 0 0' }}>
            Fix a typo in a question or an option. The question type, its points, and which
            option is correct stay exactly as published — changing those needs a regrade,
            which this does not do.
          </p>
        </div>
        <div style={{ padding: '20px 28px', overflowY: 'auto' }} className="flex flex-col gap-4">
          {error && <AlertBox>{error}</AlertBox>}
          {edits.map((row, i) => {
            const q = quiz.questions?.[i]
            return (
              <div key={row.id ?? i} style={{ border: `1px solid ${line}`, borderRadius: 12, padding: 14 }}>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: muted, marginBottom: 4 }}>
                  Q{i + 1} · {TYPE_LABELS[q?.qtype]} · {q?.points} pts
                </label>
                <textarea
                  rows={2}
                  value={row.text}
                  onChange={(e) => setQuestionText(i, e.target.value)}
                  className="ak-input"
                  style={{ ...fieldStyle, resize: 'vertical' }}
                />
                {row.options.length > 0 && (
                  <div className="mt-2 flex flex-col gap-1.5">
                    {row.options.map((o, k) => (
                      <input
                        key={o.id ?? k}
                        value={o.text}
                        onChange={(e) => setOptionText(i, k, e.target.value)}
                        className="ak-input"
                        style={{ ...fieldStyle, fontSize: 13, padding: '7px 10px' }}
                      />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, padding: '16px 28px', borderTop: '1px solid rgba(14,42,92,0.07)', background: 'rgba(14,42,92,0.02)', flexShrink: 0 }}>
          <button type="button" onClick={onClose} disabled={saving} className="transition hover:brightness-105" style={btnModalGhost}>
            Cancel
          </button>
          <button type="button" onClick={save} disabled={saving} className="transition hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed" style={btnModalPrimary}>
            {saving ? 'Saving…' : 'Save wording'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function QuizBuilderPage() {
  const { quizId } = useParams()
  const queryClient = useQueryClient()
  const { profile } = useAuth()
  const navigate = useNavigate()

  const { data: quiz, isLoading, isError, error: quizError } = useQuery({
    queryKey: ['fs-quiz', quizId],
    queryFn: async () => {
      // With the key merged back in: the builder, the preview, the wording
      // editor and the results panels all read `options[].is_correct` /
      // `answer_key`, so the split is invisible above this line.
      const loaded = await loadQuizWithKey(quizId)
      if (!loaded) throw new Error('Quiz not found')
      return loaded
    },
  })

  // Load all syllabi, less the drafts (owner decision 2026-12-07): a draft is
  // unfinished and applied to no class, so it offers no topics or bank folders.
  const { data: syllabiData } = useSyllabi()
  const syllabi = syllabiData && publishedSyllabi(syllabiData)

  // Load all teacher classes
  const { data: classes } = useTeacherClasses()

  /* One read per class, keyed by the class id -- deliberately NOT a query over
     the `gradebooks` collection. The rules guard `gradebooks/{classId}` through
     a get() on the parent class, and on a list there is no classId to bind, so
     the get() resolves to null and the whole query is refused (proven against
     the real rules engine: "Null value error" at the gradebooks read rule).
     That refusal is silent here -- `data` just stays undefined -- and the
     publish check then reads it as "this class has no Grade Config", for every
     teacher and every quiz, however well configured the class really was. A
     read by document id is what the rules can prove, and is the shape
     `hooks/useTeacherStudents.js` already uses for the same documents. */
  const classIds = (classes ?? []).map((c) => c.id)
  const { data: gradebooks } = useQuery({
    queryKey: ['fs-gradebooks', profile?.id, classIds],
    queryFn: async () => {
      const snaps = await Promise.all(
        classIds.map((id) => getDoc(doc(db, 'gradebooks', id))),
      )
      return Object.fromEntries(snaps.filter((s) => s.exists()).map((s) => [s.id, s.data()]))
    },
    enabled: !!profile?.id && classIds.length > 0,
  })

  const assignedClasses = (classes ?? []).filter((c) => (quiz?.class_ids ?? []).includes(c.id))
  const [selectedResultsClassId, setSelectedResultsClassId] = useState('')

  useEffect(() => {
    if (assignedClasses.length > 0 && !selectedResultsClassId) {
      setSelectedResultsClassId(assignedClasses[0].id)
    }
  }, [assignedClasses, selectedResultsClassId])

  // The class on screen gets its scores posted the moment it is looked at
  // (owner decision 2026-09-13). A closed quiz is not re-posted: its marks
  // were posted while it was live and the record may have been corrected
  // by hand since. `quiz` may be undefined until the load lands.
  // The Quizzes list's Results button opens a published quiz on #results:
  // once the class select has a class, the results block is on the page.
  useEffect(() => {
    if (window.location.hash === '#results' && selectedResultsClassId) {
      document.getElementById('quiz-results')?.scrollIntoView({ block: 'start' })
    }
  }, [selectedResultsClassId])
  const autoPost = useAutoPostScores({
    classId: selectedResultsClassId,
    quizzes: quizzesToAutoPost(quiz ? [quiz] : [], selectedResultsClassId),
  })

  const refetch = () => {
    queryClient.invalidateQueries({ queryKey: ['fs-quiz', quizId] })
    queryClient.invalidateQueries({ queryKey: ['fs-quizzes'] })
    if (selectedResultsClassId) {
      queryClient.invalidateQueries({ queryKey: ['fs-quiz-results', selectedResultsClassId, quizId] })
    }
  }

  const [isEditWordingOpen, setIsEditWordingOpen] = useState(false)
  const [isScoringOpen, setIsScoringOpen] = useState(false)
  const [selectedQuestionIndices, setSelectedQuestionIndices] = useState(() => new Set())
  const [bankingQuestions, setBankingQuestions] = useState(false)

  const handleBankQuestions = async (questionsToBank) => {
    if (!questionsToBank || questionsToBank.length === 0) return
    setBankingQuestions(true)
    try {
      const result = await bankQuestions({
        teacherId: profile?.id,
        questions: questionsToBank,
        topicId: quiz?.topic_id || null,
        topicLabel: quiz?.topic_label || quiz?.topic || null,
        syllabusId: quiz?.syllabus_id || null,
        origin: quiz?.origin || (quiz?.ai_generated ? 'ai_generated' : 'manual'),
        sourceQuizId: quiz?.id ?? null,
      })
      const message = describeBankResult(result)
      if (result.saved) toast.success(message)
      else toast.info(message)
      setSelectedQuestionIndices(new Set())
    } catch (err) {
      toast.error(`Could not save to the Quiz Bank: ${err.message}`)
    } finally {
      setBankingQuestions(false)
    }
  }

  const handleBankFromHeader = () => {
    const list = quiz?.questions ?? []
    if (selectedQuestionIndices.size > 0) {
      const selected = list.filter((_, idx) => selectedQuestionIndices.has(idx))
      handleBankQuestions(selected)
    } else {
      handleBankQuestions(list)
    }
  }

  /**
   * Take a published quiz back to draft -- maykel's ask: Publish was a
   * misclick and nobody has touched the quiz yet.
   *
   * Checked against every class the quiz is *assigned* to (`class_ids`),
   * not just the mapped ones -- a student can sit an unmapped quiz too,
   * it just never posted a score, and unpublishing under them would still
   * throw them out mid-attempt. Only once nobody has started anywhere does
   * this remove the record column in the classes that were mapped
   * (`removeQuizFromAllRecords`, T-73's helper) and flip the status back.
   */
  async function backToDraft() {
    if (quiz._protectedRemediationAssessment) {
      toast.error('Unpublish the complete remediation plan from Scaffolded Learning before changing this assessment’s publication.')
      return
    }
    try {
      const classIds = quiz.class_ids ?? []
      const counts = await Promise.all(
        classIds.map((cid) =>
          getDocs(query(collection(db, 'quiz_attempts'), where('quiz_id', '==', quiz.id), where('class_id', '==', cid))),
        ),
      )
      const started = counts.reduce((n, snap) => n + snap.size, 0)
      const refusal = backToDraftRefusal(started)
      if (refusal) {
        toast.error(refusal)
        return
      }
      if (!(await confirmDialog({
        title: 'Take This Quiz Back to Draft?',
        message: "Students haven't started it yet. It goes back to a draft you can edit, and comes off the class record until you publish again.",
        confirmLabel: 'Back to Draft',
        tone: 'danger',
      }))) return

      const { locked } = await removeQuizFromAllRecords({ quiz, classMappings: quiz.class_mappings ?? {} })
      if (locked.length) {
        const names = locked
          .map(({ classId, periodName }) => `${periodName} is locked on ${classes?.find((c) => c.id === classId)?.section ?? 'a class'}`)
          .join('; ')
        toast.error(`Could not take the quiz back to draft — ${names}. Unlock it on the class record first.`)
        return
      }

      const quizCollection = await quizCollectionForId(quiz.id)
      await updateDoc(doc(db, quizCollection, quiz.id), { status: 'draft', published_at: null, updated_at: serverTimestamp() })
      refetch()
      toast.success('Back to draft. It comes off the class record until you publish again.')
    } catch {
      toast.error('Could not take the quiz back to draft. Check your connection and try again.')
    }
  }

  /**
   * Reopen a closed quiz (T-98, maykel_64440-125). Closing flips one field, so
   * this restores exactly that -- with one exception, decided under this
   * card: a `closes_at` already behind us would leave the quiz "published"
   * but still refused by `canStart` (lib/quizAttempts.js checks the date on
   * its own, independent of status), so Reopen would look like it worked and
   * change nothing a student can act on. A `closes_at` still ahead of now is
   * left alone -- it is still doing its job. One write path: the header
   * button below and the close toast's own "Reopen" action both call this.
   */
  async function reopenQuiz(previousStatus) {
    try {
      const stale = quiz.closes_at && Date.now() > new Date(quiz.closes_at).getTime()
      // A class's own deadline already behind us would keep that class locked
      // out after Reopen for the same reason; future ones are left alone.
      const ownDeadlines = quiz.class_deadlines ?? {}
      const keptDeadlines = withoutPassedDeadlines(ownDeadlines)
      const staleClassDeadline = Object.keys(keptDeadlines).length !== Object.keys(ownDeadlines).length
      const quizCollection = await quizCollectionForId(quizId)
      await updateDoc(doc(db, quizCollection, quizId), {
        status: previousStatus,
        ...(stale ? { closes_at: null } : null),
        ...(staleClassDeadline ? { class_deadlines: keptDeadlines } : null),
        updated_at: serverTimestamp(),
      })
      refetch()
      toast.success('Quiz reopened.')
    } catch (err) {
      toast.error(`Could not reopen the quiz: ${err.message}`)
    }
  }

  async function closeQuiz() {
    if (!(await confirmDialog({
      title: 'Close This Quiz?',
      message: 'Students can no longer take it. Attempts already submitted are kept and stay in the gradebook.',
      confirmLabel: 'Close Quiz',
      tone: 'danger',
    }))) return
    try {
      const previous = quiz.status
      const quizCollection = await quizCollectionForId(quizId)
      await updateDoc(doc(db, quizCollection, quizId), { status: 'closed', updated_at: serverTimestamp() })
      refetch()
      toast.success('Quiz closed. Students can no longer take it.', {
        action: { label: 'Reopen', onClick: () => reopenQuiz(previous) },
      })
    } catch (err) {
      toast.error(`Could not close the quiz: ${err.message}`)
    }
  }

  if (isLoading) return <p style={{ color: faint }}>Loading quiz…</p>
  if (isError || !quiz) {
    if (quizError?.name === 'QuizKeyNotFoundError' || quizError?.name === 'QuizKeyMalformedError' || quizError?.name === 'QuizKeyReadError') {
      return (
        <div className="p-6">
          <AlertBox tone="error">
            <strong>Unable to load quiz answer key:</strong> {quizError.message}. This quiz cannot be safely edited until its answer key is restored.
          </AlertBox>
        </div>
      )
    }
    return <p style={{ color: red }}>Quiz not found.</p>
  }

  const editable = quiz.status === 'draft'
  const questionCount = quiz.questions?.length ?? 0
  const totalPoints = sumPoints(quiz.questions)
  const assignment = describeAssignment(assignedClasses)

  return (
    // One centred column for the whole editor -- header, notice and body. There
    // is no right-hand element on this route, so the page balances instead of
    // leaving half of a wide screen empty. Undoing it is this one wrapper.
    // Widened 2026-11-15 (owner request) from the old 768px column, where the
    // results table squeezed until "6 / 14" wrapped onto two lines. 1024px
    // matches the Quizzes list page this one is opened from. Widened again to
    // 1280px (owner request) -- at 1024 a wide screen left wide empty bands.
    <div className="mx-auto max-w-7xl">
      {/* A draft draws its own header (BuilderForm), since Preview, Save
          Draft and Publish Quiz work on its unsaved fields. */}
      {!editable && (
        <>
          <EditorHeader
            title={quiz.title}
            status={quiz.status === 'closed' ? 'Closed' : 'Published'}
            note={quiz.generated_by === 'ai_generated' ? 'AI-Generated' : ''}
            rowClassName="mt-2 flex items-start justify-between gap-4"
            meta={(
                <p className="capitalize" style={{ ...mono, fontSize: 13, color: 'rgba(255,255,255,0.75)', margin: '12px 0 0' }}>
                    {quiz.status} · {questionCount} questions · {totalPoints} pts ·{' '}
                    {assignment.lead}
                    {assignment.names && <span className="normal-case"> {assignment.names}</span>}
                    {Array.isArray(quiz.assigned_to) && (
                      <span className="normal-case"> · {describeAssignedTo(quiz.assigned_to)} only</span>
                    )}
                  </p>
            )}
            actions={quiz.status === 'published' ? (
              <>
                <button onClick={backToDraft} className="transition hover:bg-white/10" style={headerButtonStyle} title="Only while nobody has started it">
                  Back to Draft
                </button>
                <button onClick={closeQuiz} className="transition hover:brightness-105" style={headerGoldStyle}>
                  Close Quiz
                </button>
              </>
            ) : quiz.status === 'closed' ? (
              /* The only door to this used to be the toast that appears for a few
                 seconds after Close quiz (T-98, maykel_64440-125) -- come back to
                 a closed quiz later and it was gone. Same handler, same write. */
              <button onClick={() => reopenQuiz('published')} className="transition hover:brightness-105" style={headerGoldStyle}>
                Reopen
              </button>
            ) : null}
          />
          <QuizPasswordCard quiz={quiz} refetch={refetch} classes={classes ?? []} />
        </>
      )}

      {editable ? (
        <>
          <BuilderForm key={quiz.id} quiz={quiz} classes={classes ?? []} gradebooksMap={gradebooks} refetch={refetch} syllabi={syllabi ?? []} />
        </>
      ) : (
        <div className="mt-6">
          {quiz.status === 'published' && <LiveSettings quiz={quiz} classes={assignedClasses} refetch={refetch} />}
          {assignedClasses.length > 0 ? (
            <div id="quiz-results" style={{ scrollMarginTop: 16 }}>
              <div className="flex flex-wrap items-start gap-3 mt-6 mb-6" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: 22, minWidth: 0 }}>
                <label style={{ ...labelStyle, marginBottom: 0, whiteSpace: 'nowrap', flexShrink: 0 }}>View Results For Class:</label>
                <select
                  className="ak-input"
                  value={selectedResultsClassId}
                  onChange={(e) => setSelectedResultsClassId(e.target.value)}
                  style={{ ...fieldStyle, width: '100%', maxWidth: '100%', minWidth: 0, flex: '1 1 280px', cursor: 'pointer' }}
                >
                  {assignedClasses.map((c) => (
                    <option key={c.id} value={c.id}>{c.section} ({c.subject})</option>
                  ))}
                </select>
                {selectedResultsClassId && (
                  <PostScoresButton quiz={quiz} classId={selectedResultsClassId} auto={autoPost} />
                )}
              </div>
              {selectedResultsClassId && (
                <ResultsView classId={selectedResultsClassId} quizId={quizId} quiz={quiz} totalPoints={totalPoints} assignedTo={quiz.assigned_to} refetch={refetch} />
              )}
            </div>
          ) : (
            <p style={{ color: faint }}>This quiz is not assigned to any classes yet.</p>
          )}

          <div className="mt-6" style={{ background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 16, padding: 28 }}>
            <div className="flex flex-wrap items-center justify-between gap-3" style={{ marginBottom: 16 }}>
              <div className="flex flex-wrap items-center gap-3">
                <h3 style={{ ...serif, fontSize: 18, color: ink, margin: 0 }}>Questions and Answer Key (Read-Only)</h3>
                {(quiz.questions ?? []).length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedQuestionIndices.size === (quiz.questions ?? []).length) {
                        setSelectedQuestionIndices(new Set())
                      } else {
                        setSelectedQuestionIndices(new Set((quiz.questions ?? []).map((_, i) => i)))
                      }
                    }}
                    className="transition hover:brightness-105"
                    style={btnOutlineSm}
                  >
                    {selectedQuestionIndices.size === (quiz.questions ?? []).length ? 'Deselect all' : 'Select all'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleBankFromHeader}
                  disabled={bankingQuestions || !(quiz.questions?.length)}
                  className="transition hover:brightness-105 disabled:opacity-50 disabled:cursor-not-allowed"
                  style={btnOutlineSm}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {bankingQuestions
                    ? 'Saving to Quiz Bank…'
                    : selectedQuestionIndices.size > 0
                      ? `Add to Quiz Bank (${selectedQuestionIndices.size})`
                      : 'Add to Quiz Bank'}
                </button>
                {quiz.status === 'published' && (
                  <button onClick={() => setIsEditWordingOpen(true)} className="transition hover:brightness-105" style={btnOutlineSm}>
                    Edit Wording
                  </button>
                )}
                {quiz.status === 'published' && (
                  <button type="button" onClick={() => setIsScoringOpen(true)} className="transition hover:brightness-105" style={btnOutlineSm}>
                    Change Scoring
                  </button>
                )}
              </div>
            </div>
            {(quiz.questions ?? []).map((q, i) => (
              <div key={q.id || i} style={{ borderBottom: '1px solid rgba(14,42,92,0.05)', padding: '16px 0' }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedQuestionIndices.has(i)}
                      onChange={() => {
                        setSelectedQuestionIndices((prev) => {
                          const next = new Set(prev)
                          if (next.has(i)) next.delete(i)
                          else next.add(i)
                          return next
                        })
                      }}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer flex-shrink-0"
                      aria-label={`Select question ${i + 1}`}
                    />
                    <div className="flex-1 min-w-0">
                      <p style={{ fontSize: 13, color: '#3A4A6B', margin: 0 }}>
                        <span style={{ fontWeight: 700, color: ink }}>Q{i + 1}.</span> {q.text}
                        <span style={{ color: faint }}> · {TYPE_LABELS[q.qtype]} · {q.points} pts</span>
                      </p>
                      {/* The key, read off the saved question (T-60). Once a quiz is
                          published the editor is gone, and this list was the only
                          place a teacher could look before a student sits it or
                          disputes an item -- and it showed no answers. What a
                          student sees after submitting is the quiz's feedback
                          setting's job (lib/quizFeedback.js), not this card's. */}
                      {q.qtype === 'mcq' && (
                        <div className="mt-1 space-y-0.5 text-[12px] text-slate-500">
                          {(q.options ?? []).map((o, idx) => (
                            <div key={o.id || idx} className="flex items-start gap-1.5">
                              <span className={`h-1.5 w-1.5 rounded-full mt-1.5 flex-shrink-0 ${o.is_correct ? 'bg-green-500' : 'bg-slate-300'}`} />
                              <span className={`break-words flex-1 ${o.is_correct ? 'font-semibold text-slate-700' : ''}`}>{o.text}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {q.qtype === 'true_false' && (
                        <p className="mt-1 text-[12px] text-slate-500" style={{ margin: '4px 0 0' }}>
                          Answer: <span className="font-semibold text-slate-700">{q.answer_key?.value ? 'True' : 'False'}</span>
                        </p>
                      )}
                      {q.qtype === 'short_answer' && (
                        <p className="mt-1 text-[12px] text-slate-500" style={{ margin: '4px 0 0' }}>
                          Accepted answers: <span className="font-semibold text-slate-700">{(q.answer_key?.answers ?? []).join(', ') || '—'}</span>
                        </p>
                      )}
                      {q.qtype === 'matching' && (
                        <div className="mt-1 space-y-0.5 text-[12px] text-slate-500">
                          {(q.answer_key?.pairs ?? []).map((pair, idx) => (
                            <div key={idx} className="break-words">{pair.left} → <span className="font-semibold text-slate-700">{pair.right}</span></div>
                          ))}
                        </div>
                      )}
                      {q.qtype === 'essay' && (
                        <p style={{ fontSize: 12, color: faint, margin: '4px 0 0' }}>Marked by hand</p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleBankQuestions([q])}
                    disabled={bankingQuestions}
                    className="transition hover:brightness-105 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    style={btnOutlineSm}
                  >
                    Add to Quiz Bank
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {quiz.status === 'published' && (
        <EditWordingModal
          isOpen={isEditWordingOpen}
          onClose={() => setIsEditWordingOpen(false)}
          quiz={quiz}
          refetch={refetch}
        />
      )}
      {isScoringOpen && (
        <ChangeScoringModal quiz={quiz} onClose={() => setIsScoringOpen(false)} refetch={refetch} />
      )}
    </div>
  )
}
