/**
 * Keeping the answers out of the quiz document (Group 7, audit F-06).
 *
 * `quizzes/{quizId}` is readable by every signed-in account and has to stay
 * that way -- the student class page lists it with
 * `where('class_ids','array-contains', classId)`, and a rule that scopes the
 * read through a `get()` cannot be evaluated for that query. The full
 * reasoning, and the emulator result that proved it, is in firestore.rules.
 *
 * So the quiz document stops carrying the answers instead:
 *
 *     quizzes/{quizId}     question text, option text, points, matching terms
 *     quiz_keys/{quizId}   which option is right -- teachers and the API only
 *
 * Ported from app/services/quiz_answer_keys.py, which the grading endpoint and
 * the migration both use. The two must agree about the shape; the Python copy
 * is the original.
 *
 * What stays in the quiz document, deliberately: an essay's `rubric`. It is
 * grading guidance rather than an answer, and the student is already shown it
 * on the feedback page -- moving it would buy no confidentiality and would
 * blank that panel for every historical attempt.
 */
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { api } from '@/lib/api'
import { BLOOMS_ORDER } from './bloomsAllocation'

/**
 * Snapshot only descriptive metadata for the exact paper started by a student.
 * A missing Bloom tag is stored as null (Unknown), never inferred from the quiz.
 */
export function questionMetadataSnapshot(questions = [], quiz = {}) {
  return (questions ?? []).map((question) => {
    const questionTopicId = question.topic_id || null
    const topicId = questionTopicId || quiz.topic_id || null
    const topicLabel = question.topic_label
      || (topicId && topicId === quiz.topic_id ? (quiz.topic_label || quiz.topic || null) : null)
    const objective = typeof question.objective === 'string' && question.objective.trim()
      ? question.objective.trim()
      : null
    return {
      question_id: String(question.id),
      blooms_level: BLOOMS_ORDER.includes(question.blooms_level) ? question.blooms_level : null,
      topic_id: topicId,
      topic_label: typeof topicLabel === 'string' && topicLabel.trim() ? topicLabel.trim() : null,
      objective,
    }
  })
}

/** Older attempts have no snapshot; both those and null Bloom tags are Unknown. */
export function attemptBloomLevel(attempt, questionId) {
  const metadata = (attempt?.question_metadata ?? []).find((item) => item.question_id === String(questionId))
  return BLOOMS_ORDER.includes(metadata?.blooms_level) ? metadata.blooms_level : 'unknown'
}

/**
 * Split questions into the student-visible half and the protected half.
 *
 * Returns `{ questions, keys }`. Idempotent: splitting already-public
 * questions yields key entries with nothing in them, so a double save cannot
 * overwrite a good key with an empty one.
 *
 * Matching is the exception that needs care. The player has to render one row
 * per left-hand term and offer the right-hand terms as choices, so those
 * cannot live only in the key -- they are denormalised onto the public
 * question as `matching: { lefts, rights }`, UNPAIRED, with `rights` sorted
 * rather than left in pair order so the ordering itself does not give the
 * mapping away.
 */
export function splitQuestions(questions = []) {
  const keys = {}
  const publicQuestions = (questions ?? []).map((q) => {
    const qid = String(q.id)
    const entry = { id: qid, qtype: q.qtype }
    const { answer_key: answerKey, ...rest } = q
    const clean = { ...rest }

    if (q.qtype === 'mcq') {
      const correct = []
      clean.options = (q.options ?? []).map((o) => {
        const { is_correct: isCorrect, ...opt } = o
        if (isCorrect) correct.push(o.id)
        return opt
      })
      // Only recorded when this question actually named one -- see above.
      if (correct.length) entry.correct_option_ids = correct
    }

    if (answerKey != null) entry.answer_key = answerKey

    if (q.qtype === 'matching') {
      const pairs = answerKey?.pairs ?? []
      if (pairs.length) {
        clean.matching = {
          lefts: pairs.map((p) => p.left),
          rights: [...new Set(pairs.map((p) => String(p.right ?? '')))].sort(),
        }
      }
    }

    keys[qid] = entry
    return clean
  })
  return { questions: publicQuestions, keys }
}

/**
 * Put the key material back on the questions, for teacher views.
 *
 * Returns the shape the builder, the preview and the results panels already
 * read -- `options[].is_correct` and `answer_key` -- which is why those screens
 * needed no rewriting for the split, only a merge on load.
 *
 * A question with no key entry comes back unchanged rather than blanked: a
 * quiz half-written by an older client must still show the answers it does
 * have.
 */
export function mergeQuestions(questions = [], keys = {}) {
  return (questions ?? []).map((q) => {
    const entry = (keys ?? {})[String(q.id)]
    if (!entry) return q
    const out = { ...q }
    if (q.qtype === 'mcq' && entry.correct_option_ids) {
      const correct = new Set(entry.correct_option_ids)
      out.options = (q.options ?? []).map((o) => ({ ...o, is_correct: correct.has(o.id) }))
    }
    if (entry.answer_key !== undefined) out.answer_key = entry.answer_key
    return out
  })
}

/** True if any question still carries key material in the quiz document. */
export function hasInlineKeys(questions = []) {
  return (questions ?? []).some(
    (q) => q?.answer_key != null || (q?.options ?? []).some((o) => 'is_correct' in (o ?? {})),
  )
}

export class QuizKeyReadError extends Error {
  constructor(message, cause) {
    super(message)
    this.name = 'QuizKeyReadError'
    this.cause = cause
  }
}

export class QuizKeyNotFoundError extends Error {
  constructor(quizId) {
    super(`Answer key for quiz "${quizId}" does not exist`)
    this.name = 'QuizKeyNotFoundError'
    this.quizId = quizId
  }
}

export class QuizKeyMalformedError extends Error {
  constructor(quizId, reason = 'invalid format') {
    super(`Answer key for quiz "${quizId}" is malformed: ${reason}`)
    this.name = 'QuizKeyMalformedError'
    this.quizId = quizId
  }
}

/** The key map for a quiz. Direct get, never a list (see firestore.rules).
 * Fail-closed: distinguishes success, not found, read failure, and malformed (G7-02).
 */
export async function loadAnswerKey(quizId) {
  let snap
  try {
    snap = await getDoc(doc(db, 'quiz_keys', quizId))
  } catch (err) {
    throw new QuizKeyReadError(`Failed to load answer key for quiz "${quizId}": ${err?.message || err}`, err)
  }
  if (!snap.exists()) {
    return null
  }
  const data = snap.data()
  if (!data || typeof data !== 'object') {
    throw new QuizKeyMalformedError(quizId, 'document data is not an object')
  }
  if (data.keys !== undefined && (typeof data.keys !== 'object' || data.keys === null)) {
    throw new QuizKeyMalformedError(quizId, 'keys field is not an object')
  }
  return data.keys ?? {}
}

/**
 * Load a quiz with its answers attached, for a teacher.
 *
 * Legacy (unmigrated) quizzes still hold their keys inline and are returned
 * as-is with no second read. Checked in that order, the same order as
 * `questions_for_grading()` on the server, so both sides of the migration look
 * identical to every caller.
 */
export async function loadQuizWithKey(quizId) {
  let snap = await getDoc(doc(db, 'quizzes', quizId))
  let protectedAssessment = false
  if (!snap.exists()) {
    snap = await getDoc(doc(db, 'remediation_assessments', quizId))
    protectedAssessment = snap.exists()
  }
  if (!snap.exists()) return null
  const quizData = snap.data()
  const legacyRemediation = !protectedAssessment && (
    typeof quizData?.remediation_plan_id === 'string' || typeof quizData?.remediation_stage === 'string'
  )
  const quiz = {
    id: snap.id,
    ...quizData,
    ...((protectedAssessment || legacyRemediation) ? { _protectedRemediationAssessment: true } : {}),
  }
  // Protected progressive assessments already carry their reviewed question
  // content. Only legacy shared-collection shells use quiz_stage_content.
  if (!protectedAssessment && isProgressiveStageQuiz(quiz)) {
    let content
    try {
      content = await getDoc(doc(db, 'quiz_stage_content', quizId))
    } catch (err) {
      throw new QuizKeyReadError(`Failed to load locked stage questions for quiz "${quizId}": ${err?.message || err}`, err)
    }
    if (!content.exists() || !Array.isArray(content.data()?.questions)) {
      throw new QuizKeyReadError(`Locked stage questions for quiz "${quizId}" are unavailable.`)
    }
    quiz.questions = content.data().questions
  }
  return attachKeyIfNeeded(quiz)
}

export async function quizCollectionForId(quizId) {
  const regular = await getDoc(doc(db, 'quizzes', quizId))
  if (regular.exists()) return 'quizzes'
  const protectedAssessment = await getDoc(doc(db, 'remediation_assessments', quizId))
  if (protectedAssessment.exists()) return 'remediation_assessments'
  throw new Error('This quiz is no longer available.')
}

function isProgressiveStageQuiz(quiz) {
  return ['guided_practice', 'independent_practice', 'reassessment'].includes(quiz?.remediation_stage)
    && typeof quiz?.remediation_plan_id === 'string'
}

/** `loadQuizWithKey`'s second half, for callers that already have the document. */
export async function attachKeyIfNeeded(quiz) {
  if (!quiz) return quiz
  const questions = quiz.questions ?? []
  if (!questions.length || hasInlineKeys(questions)) {
    return { ...quiz, _keyLoaded: true }
  }
  const hasObjective = questions.some((q) => q?.qtype !== 'essay')
  if (!hasObjective) {
    // Legitimately keyless/essay-only quizzes require no separated key document (V-05)
    return { ...quiz, _keyLoaded: true }
  }
  const keys = await loadAnswerKey(quiz.id)
  if (keys === null) {
    throw new QuizKeyNotFoundError(quiz.id)
  }
  return { ...quiz, questions: mergeQuestions(questions, keys), _keyLoaded: true }
}

/**
 * Write a quiz and its answer key as one batch.
 *
 * One batch, not two writes, because the alternative is a window in which the
 * quiz has new questions and the key still answers the old ones -- every
 * student sitting it in that window would be graded against the wrong paper.
 * A batch cannot half-apply, so that window does not exist.
 *
 * `fields` is everything else going onto the quiz document (title, class_ids,
 * status, ...). `questions` is the full question list WITH answers, exactly as
 * the builder holds it; the split happens here so no caller can forget it.
 *
 * `merge` is false for a create (`setDoc`) and true for an edit, matching what
 * the call sites did before. The key document is always a full `set` with no
 * merge: a question deleted from the quiz must lose its key, and merging would
 * leave the stale entry behind -- which is not just untidy, it is a key for a
 * question that no longer exists sitting in a document a teacher can read.
 */
export function writeQuizWithKey(
  quizId,
  fields,
  questions,
  { teacherId, schoolId = null, merge = false, keyLoaded, quiz } = {},
) {
  // Proven key-loaded state is load-bearing for updating existing separated quizzes (V-06).
  // A create (merge = false) creates a new quiz and key atomically, so prior load is not required.
  // An update (merge = true) MUST have proof of successful prior key load.
  const isLoaded = keyLoaded === true || quiz?._keyLoaded === true
  if (merge && !isLoaded) {
    throw new QuizKeyReadError(
      `Refusing to update quiz "${quizId}": proven key-loaded state is required for existing quizzes.`,
    )
  }
  if (keyLoaded === false) {
    throw new QuizKeyReadError(`Refusing to write quiz "${quizId}": prior answer key read failed.`)
  }
  if (quiz?._protectedRemediationAssessment) {
    const planId = quiz.plan_id ?? quiz.remediation_plan_id
    if (!planId) throw new Error('This remediation assessment is missing its plan link and must be reviewed before saving.')
    return api(`/api/remediations/${encodeURIComponent(planId)}/assessments/${encodeURIComponent(quizId)}/apply`, {
      method: 'POST',
      body: {
        stage: quiz.remediation_stage ?? 'legacy',
        title: fields.title ?? quiz.title,
        questions,
        settings: Object.fromEntries([
          'instructions', 'time_limit_minutes', 'attempts_allowed', 'shuffle_questions',
          'shuffle_options', 'prevent_backtracking', 'opens_at', 'closes_at',
          'feedback_release', 'feedback_detail', 'scoring_attempt',
          'pool_enabled', 'pool_draw_count',
        ].map((key) => [key, fields[key] ?? quiz[key] ?? null])),
        blooms_levels: fields.blooms_levels ?? quiz.blooms_levels ?? null,
        bloom_allocation: fields.bloom_allocation ?? quiz.bloom_allocation ?? null,
      },
    })
  }
  const split = splitQuestions(questions)
  const batch = writeBatch(db)
  const quizRef = doc(db, 'quizzes', quizId)
  const stageQuiz = isProgressiveStageQuiz({ ...quiz, ...fields })
  const payload = { ...fields, questions: stageQuiz ? [] : split.questions, updated_at: serverTimestamp() }
  if (merge) batch.update(quizRef, payload)
  else batch.set(quizRef, payload)
  if (stageQuiz) {
    batch.set(doc(db, 'quiz_stage_content', quizId), {
      quiz_id: quizId,
      teacher_id: teacherId ?? fields.teacher_id ?? null,
      class_ids: fields.class_ids ?? quiz?.class_ids ?? [],
      questions: split.questions,
      updated_at: serverTimestamp(),
    })
  } else if (quiz?.remediation_stage) {
    batch.delete(doc(db, 'quiz_stage_content', quizId))
  }
  batch.set(doc(db, 'quiz_keys', quizId), {
    quiz_id: quizId,
    // The rules scope every read and write off this field, so it is not
    // optional -- a key document without it is unreadable by its own owner.
    teacher_id: teacherId ?? fields.teacher_id ?? null,
    school_id: schoolId ?? fields.school_id ?? null,
    class_ids: fields.class_ids ?? [],
    keys: split.keys,
    updated_at: serverTimestamp(),
  })
  return batch.commit()
}

/**
 * Delete a quiz and its answer key together.
 *
 * Batched for the same reason the write is, in the other direction: a key
 * document left behind by a deleted quiz is an orphan nobody will ever look
 * for, holding the answers to a paper that no longer exists.
 */
/**
 * Delete a quiz and its answer key.
 *
 * Decided from the quiz document itself, read first the way loadQuizWithKey
 * reads it. The rules refuse a teacher's get() of a MISSING
 * `remediation_assessments/{id}` and a delete of a MISSING
 * `quiz_stage_content/{id}` -- both rules read `resource.data`, and a missing
 * document has none -- so probing those for an ordinary quiz failed every
 * delete with "Missing or insufficient permissions" (2026-11-29 to
 * 2026-12-07). Remediation assessments, in either collection, are refused here
 * as the rules would refuse them: they are managed with their plan.
 */
export async function deleteQuizWithKey(quizId) {
  const protectedMessage = 'This remediation assessment is linked to published learning plans and cannot be deleted from Quiz Manager. Unpublish or edit the plan first.'
  const snap = await getDoc(doc(db, 'quizzes', quizId))
  if (!snap.exists()) {
    // Not a shared-collection quiz: either a protected assessment, which its
    // owner can read, or gone.
    const protectedAssessment = await getDoc(doc(db, 'remediation_assessments', quizId))
    if (protectedAssessment.exists()) throw new QuizKeyReadError(protectedMessage)
    throw new Error('This quiz is no longer available.')
  }
  const data = snap.data() ?? {}
  if (typeof data.remediation_plan_id === 'string' || typeof data.remediation_stage === 'string') {
    throw new QuizKeyReadError(protectedMessage)
  }
  const batch = writeBatch(db)
  batch.delete(doc(db, 'quizzes', quizId))
  // A legacy quiz still holding its answers inline may have no key document,
  // and deleting a missing key is refused the same way.
  if (!hasInlineKeys(data.questions ?? [])) batch.delete(doc(db, 'quiz_keys', quizId))
  return batch.commit()
}
