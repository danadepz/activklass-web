/**
 * Remediation as its own record, editable and publishable on its own terms.
 *
 * Before this, "remediation" was only a side effect: scaffolds.jsx generated a
 * quiz and dropped the teacher into the quiz editor, so Edit Remediation and
 * Publish Remediation were really Edit Quiz and Publish Quiz. A teacher could
 * not revise the guidance, change who it targets, or hold it back before
 * students saw it.
 *
 * How publication is enforced
 * ---------------------------
 * Students read `remediations` with `where('student_id', '==', uid)`, and
 * firestore.rules grants read on `resource.data.student_id == request.auth.uid`.
 * So a document with NO student_id is invisible to every student, by both the
 * query and the rule.
 *
 * A draft is therefore one parent document carrying `target_student_ids` and no
 * `student_id`. Publishing fans it out into one document per targeted student,
 * each with `student_id` set. Unpublishing deletes those and leaves the parent.
 *
 * That shape was chosen because it needs no change to the student pages, the
 * mobile app, or the security rules — none of which this lane owns. The
 * alternative (a `status` filter on the student side) would have left drafts
 * readable by anyone who queried directly.
 */
import {
  addDoc,
  collection,
  doc,
  getDocs,
  getDoc,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { api } from '@/lib/api'

export const REMEDIATION_DRAFT = 'draft'
export const REMEDIATION_PUBLISHED = 'published'
export const REMEDIATION_ASSESSMENT_DRAFTS = 'remediation_assessment_drafts'

export function remediationAssignmentDocumentId(planId, studentId) {
  return `${planId}__${studentId}`
}

export function remediationPublicationBlocker(plan) {
  if (!plan?.id || !plan.class_id || !plan.created_by) return 'This remediation is missing its class or teacher link. Reopen it before publishing.'
  if (!Array.isArray(plan.target_student_ids) || plan.target_student_ids.some((id) => typeof id !== 'string' || !id.trim())) {
    return 'The selected student list is invalid. Review the student selection before publishing.'
  }
  if (!plan.target_student_ids.length) return 'Pick at least one student before publishing.'
  if (plan.progression_version === 1) {
    const content = plan.stage_content ?? {}
    for (const field of ['concept_review', 'worked_example', 'guided_practice', 'independent_practice']) {
      if (typeof content[field] !== 'string' || !content[field].trim()) {
        return `Add teacher-reviewed content for ${stageLabel(field)} before publishing.`
      }
    }
    if (!/\bhint\s*:/i.test(content.guided_practice) || !/\bfeedback\s*:/i.test(content.guided_practice)) {
      return 'Guided Practice needs both a Hint and Feedback before publishing.'
    }
    if (/\b(hint|feedback)\s*:/i.test(content.independent_practice)) {
      return 'Remove hints and instructional feedback from Independent Practice before publishing.'
    }
    const ids = [plan.guided_practice_quiz_id, plan.independent_practice_quiz_id, plan.recommended_quiz_id]
    if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
      return 'Each scored stage needs its own distinct reviewed assessment.'
    }
  }
  return null
}

/** Marks the parent record. Absence of `student_id` is what hides it. */
const PARENT_KIND = 'plan'
const ASSIGNMENT_KIND = 'assignment'

/**
 * Every remediation record for a class, split into the plans a teacher manages
 * and the per-student assignments a plan has produced.
 *
 * Assignments are counted, not listed: the teacher acts on the plan, and a
 * class of forty would otherwise bury it.
 */
export async function loadClassRemediations(classId) {
  const snap = await getDocs(
    query(collection(db, 'remediations'), where('class_id', '==', classId)),
  )
  const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }))

  const plans = all
    .filter((r) => r.kind === PARENT_KIND)
    .sort((a, b) => (b.created_at?.seconds ?? 0) - (a.created_at?.seconds ?? 0))

  const assignmentsByPlan = {}
  for (const row of all) {
    if (row.kind === PARENT_KIND || !row.plan_id) continue
    ;(assignmentsByPlan[row.plan_id] ??= []).push(row)
  }

  return {
    plans: plans.map((plan) => ({
      ...plan,
      assignments: assignmentsByPlan[plan.id] ?? [],
    })),
    /* Records written by /api/remediate before plans existed, and any older
       rows. Surfaced separately so they are visible rather than silently
       ignored -- they are already live for the student who owns them. */
    legacy: all.filter((r) => r.kind == null && r.student_id),
  }
}

/** A new plan, held back from students until it is published. */
export function createRemediationPlan({
  classId,
  teacherId,
  topicId,
  topicTitle,
  guidance = '',
  quizId = null,
  targetStudentIds = [],
  mastery = null,
  curriculumRefs = [],
}) {
  return addDoc(collection(db, 'remediations'), newRemediationPlanData({
    classId, teacherId, topicId, topicTitle, guidance, quizId, targetStudentIds, mastery, curriculumRefs,
  }))
}

/** Keep the editor's first render aligned with the persisted plan's workflow mode. */
export function newRemediationPlanData({
  classId,
  teacherId,
  topicId,
  topicTitle,
  guidance = '',
  quizId = null,
  targetStudentIds = [],
  mastery = null,
  curriculumRefs = [],
}) {
  return {
    kind: PARENT_KIND,
    // Deliberately absent: student_id. Setting it here would publish the draft
    // the moment it was created.
    class_id: classId,
    created_by: teacherId,
    topic_id: topicId ?? null,
    topic: topicTitle,
    title: `Remediation · ${topicTitle}`,
    guidance,
    recommended_quiz_id: quizId,
    progression_version: 1,
    stage_content: {
      concept_review: '',
      worked_example: '',
      guided_practice: '',
      independent_practice: '',
    },
    guided_practice_quiz_id: null,
    independent_practice_quiz_id: null,
    target_student_ids: targetStudentIds,
    mastery_at_creation: mastery,
    // Snapshot of the topic's teacher-confirmed curriculum matches when the
    // plan was made (lib/topicCurriculum.js), so a later syllabus edit does
    // not rewrite what this plan was aimed at. Teacher-only: not copied onto
    // student assignments.
    curriculum_refs: (curriculumRefs ?? []).filter((row) => row?.decision === 'confirmed'),
    status: REMEDIATION_DRAFT,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  }
}

export function newRemediationPlanEditorState(id, input) {
  return { id, ...newRemediationPlanData(input), assignments: [] }
}

/** Editable fields. Anything not listed here is not the teacher's to change. */
const EDITABLE = [
  'title', 'guidance', 'recommended_quiz_id', 'target_student_ids', 'topic',
  'progression_version', 'stage_content', 'guided_practice_quiz_id', 'independent_practice_quiz_id',
]

export async function updateRemediationPlan(planId, patch) {
  const ref = doc(db, 'remediations', planId)
  const current = await getDoc(ref)
  if (!current.exists()) throw new Error('This remediation is no longer available. Refresh the page and try again.')
  const clean = {}
  for (const key of EDITABLE) {
    if (patch[key] !== undefined) clean[key] = patch[key]
  }
  if (!Object.keys(clean).length) return
  const existing = current.data()
  // Older published plans lack a distinct live snapshot. Preserve their
  // current student-visible content before the first teacher edit.
  if (existing.status === REMEDIATION_PUBLISHED && !existing.published_stage_content) {
    clean.published_stage_content = existing.stage_content ?? {}
  }
  clean.updated_at = serverTimestamp()
  await updateDoc(ref, clean)
}

/** Save an applied, reviewed assessment in a teacher-only collection. */
export async function saveRemediationAssessmentDraft({ id, plan, stage, title, questions, allocation = null, settings }) {
  const assessmentId = id || doc(collection(db, REMEDIATION_ASSESSMENT_DRAFTS)).id
  const data = await api(`/api/remediations/${encodeURIComponent(plan.id)}/assessments/${encodeURIComponent(assessmentId)}/apply`, {
    method: 'POST',
    body: {
      stage,
      title,
      questions,
      settings,
      blooms_levels: allocation?.levels ?? null,
      bloom_allocation: allocation?.counts ?? null,
    },
  })
  return { id: assessmentId, ...data }
}

export async function loadRemediationAssessmentDrafts(classId, teacherId) {
  const snap = await getDocs(query(
    collection(db, REMEDIATION_ASSESSMENT_DRAFTS),
    where('class_id', '==', classId),
    where('teacher_id', '==', teacherId),
  ))
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), status: 'draft', remediation_status: 'ready' }))
}

/**
 * Fields copied onto each student's assignment when a plan is published.
 *
 * `fresh` decides whether created_at is stamped: a refresh of an assignment the
 * student already holds must not reset its age, or it jumps to the top of their
 * list every time the teacher fixes a typo.
 */
function assignmentFrom(plan, studentId, { fresh = true } = {}) {
  const base = {
    kind: ASSIGNMENT_KIND,
    plan_id: plan.id,
    // This is the field that makes it visible: the student query matches on it
    // and so does the security rule.
    student_id: studentId,
    class_id: plan.class_id,
    topic_id: plan.topic_id ?? null,
    topic: plan.topic ?? null,
    title: plan.title ?? null,
    // Progressive-stage materials stay on the teacher-only parent plan and
    // are released one stage at a time by the authenticated progress API.
    guidance: plan.progression_version === 1 ? '' : (plan.guidance ?? ''),
    recommended_quiz_id: plan.recommended_quiz_id ?? null,
    progression_version: plan.progression_version ?? null,
    guided_practice_quiz_id: plan.guided_practice_quiz_id ?? null,
    independent_practice_quiz_id: plan.independent_practice_quiz_id ?? null,
    created_by: plan.created_by ?? null,
    status: REMEDIATION_PUBLISHED,
    updated_at: serverTimestamp(),
  }
  if (fresh) {
    base.created_at = serverTimestamp()
    if (plan.progression_version === 1) base.stage_progress = {}
  }
  return base
}

/**
 * Publish, or re-publish after an edit.
 *
 * Re-publishing reconciles rather than duplicating: students added since the
 * last publish gain an assignment, students removed lose theirs, and everyone
 * still targeted has their copy refreshed with the edited text. Publishing
 * twice must not give a student the same remediation twice.
 */
export async function publishRemediation(plan) {
  const blocker = remediationPublicationBlocker(plan)
  if (blocker) throw new Error(blocker)
  const result = await api(`/api/remediations/${encodeURIComponent(plan.id)}/publish`, {
    method: 'POST',
    body: { target_student_ids: plan.target_student_ids },
  })
  return result.assignment_count
}
function stageLabel(stage) {
  return stage === 'concept_review' ? 'Concept Review'
    : stage === 'worked_example' ? 'Worked Example'
      : stage === 'guided_practice' ? 'Guided Practice'
        : stage === 'independent_practice' ? 'Independent Practice'
          : stage === 'reassessment' ? 'Reassessment' : 'Practice Quiz'
}

/**
 * Withdraw a published remediation.
 *
 * The assignments are deleted rather than flipped to draft: a document that
 * still carries student_id stays readable by that student whatever its status
 * says, and the student pages do not filter on status.
 */
export async function unpublishRemediation(plan) {
  return api(`/api/remediations/${encodeURIComponent(plan.id)}/unpublish`, { method: 'POST', body: {} })
}

/** Remove a plan and everything it published. */
export async function deleteRemediationPlan(plan) {
  const existing = await getDocs(
    query(collection(db, 'remediations'), where('plan_id', '==', plan.id), where('class_id', '==', plan.class_id)),
  )
  const batch = writeBatch(db)
  existing.forEach((d) => batch.delete(doc(db, 'remediations', d.id)))
  batch.delete(doc(db, 'remediations', plan.id))
  await batch.commit()
}

/** How many students a published plan currently reaches. */
export function reachOf(plan) {
  return (plan.assignments ?? []).filter((a) => a.student_id).length
}
