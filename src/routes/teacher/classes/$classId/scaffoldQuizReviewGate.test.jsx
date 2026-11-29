/**
 * T-276: remediation assessments are reviewed in the remediation editor and
 * published with their plan; an ordinary, unpublished quiz cannot stand in
 * for an applied remediation assessment.
 *
 * These lock the gate where the teacher meets it: the Publish buttons in the
 * plan list and editor. Mocks and the
 * editingPlan seed are the scaffoldQuizLinks.test.jsx pattern.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ editingPlan: null, nulls: 0 }))

/* Seed the FOURTH null-initialised useState of the render — ScaffoldTopicsPage
   calls useState(null) for busy, recoveringPlan, error, then editingPlan. */
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    useState: (init) => {
      if (init === null) {
        state.nulls += 1
        if (state.nulls === 4 && state.editingPlan) return real.useState(state.editingPlan)
      }
      return real.useState(init)
    },
  }
})

vi.mock('@/lib/firebase', () => ({ db: {}, storage: {} }))
vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(), collection: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(),
  query: vi.fn(), serverTimestamp: vi.fn(), where: vi.fn(),
}))
vi.mock('@/lib/ai', () => ({ draftToQuestions: vi.fn(), generateQuiz: vi.fn() }))
vi.mock('@/lib/roster', () => ({ fetchUsersByIds: vi.fn() }))
vi.mock('@/features/classes/remediation', () => ({
  REMEDIATION_PUBLISHED: 'published',
  createRemediationPlan: vi.fn(), deleteRemediationPlan: vi.fn(),
  loadClassRemediations: vi.fn(), publishRemediation: vi.fn(),
  unpublishRemediation: vi.fn(), updateRemediationPlan: vi.fn(),
}))
vi.mock('@/features/classes/gradeRecovery', () => ({
  applyRecoveryToAssessment: vi.fn(), loadRecoveryTargets: vi.fn(), previewRecovery: vi.fn(),
}))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'T1', role: 'teacher' } }) }))
vi.mock('@/components/ui/useDialogBehavior', () => ({
  useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }),
}))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true) }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const scaffoldData = vi.hoisted(() => ({ current: null }))
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal()),
  useQuery: () => ({ data: scaffoldData.current, isLoading: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useParams: () => ({ classId: 'C1' }),
  useNavigate: () => vi.fn(),
}))

import ScaffoldTopicsPage from './scaffolds.jsx'


/* ------------------------------------------------------------------ data -- */

const weakTopic = {
  id: 't1', title: 'Atomic Structure', moduleTitle: 'Matter and Its Properties',
  mastery: 8, quizCount: 1, attemptCount: 2, studentsAffected: 1,
  affectedNames: ['Aquino, Beatriz'], affectedIds: ['S1'],
}
const plan = {
  id: 'P1', class_id: 'C1', topic_id: 't1', topic: 'Atomic Structure',
  title: 'Remediation · Atomic Structure', guidance: '',
  recommended_quiz_id: 'Q9', target_student_ids: ['S1'], status: 'draft', assignments: [],
}
const validQuestion = {
  id: 'q1', text: 'Which model represents the atom?', qtype: 'mcq', points: 1,
  options: [{ text: 'A', is_correct: true }, { text: 'B', is_correct: false }],
  answer_key: { answer: 'A' },
}
const data = (quizStatus, plans = []) => ({
  rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1,
  clazz: { subject: 'Science 9' }, nameById: { S1: 'Aquino, Beatriz' }, rosterIds: ['S1'],
  remediation: { plans, legacy: [] }, attemptsByQuiz: {},
  quizzes: quizStatus ? [{ id: 'Q9', title: 'Remediation · Atomic Structure · Practice Quiz', topic_id: 't1', status: quizStatus, generated_by: 'ai_generated', questions: [validQuestion] }] : [],
})

function render(d, editingPlan = null) {
  scaffoldData.current = d
  state.editingPlan = editingPlan
  state.nulls = 0
  return renderToStaticMarkup(<MemoryRouter><ScaffoldTopicsPage /></MemoryRouter>)
}

/* The <button ...>label</button> whose text is exactly `label`, opening tag only. */
function buttonTag(html, label) {
  const tags = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].filter((m) => m[2].trim() === label)
  expect(tags.length, `one "${label}" button`).toBe(1)
  return tags[0][1]
}
const isDisabled = (tag) => /\sdisabled=""/.test(tag)

beforeEach(() => {
  scaffoldData.current = null
  state.editingPlan = null
  state.nulls = 0
})

describe('T-276 — a remediation plan publishes only with a valid applied assessment', () => {
  it('an ordinary quiz draft does not satisfy the remediation assessment requirement', () => {
    const html = render(data('draft'), plan)
    expect(html).toContain('Edit Remediation')
    expect(isDisabled(buttonTag(html, 'Save &amp; publish'))).toBe(true)
    expect(html).toContain('Review and apply the practice assessment in this remediation before publishing')
    expect(isDisabled(buttonTag(html, 'Save draft'))).toBe(false)
  })

  it('the plan list refuses "Publish" on the same plan', () => {
    const html = render(data('draft', [plan]))
    expect(isDisabled(buttonTag(html, 'Publish'))).toBe(true)
  })

  it('a valid legacy practice quiz remains eligible for the supported legacy workflow', () => {
    const edit = render(data('published'), plan)
    expect(isDisabled(buttonTag(edit, 'Save &amp; publish'))).toBe(false)
    expect(edit).not.toContain('Review the practice quiz first')
    expect(isDisabled(buttonTag(render(data('published', [plan])), 'Publish'))).toBe(false)
  })

  it('a plan with no practice quiz (guidance only) is not held back', () => {
    const noQuiz = { ...plan, recommended_quiz_id: null }
    expect(isDisabled(buttonTag(render(data(null), noQuiz), 'Save &amp; publish'))).toBe(false)
  })

  it('requires reviewed, distinct assessments and stage-specific content before publishing a staged plan', () => {
    const staged = {
      ...plan,
      progression_version: 1,
      guided_practice_quiz_id: 'Q9',
      independent_practice_quiz_id: 'Q9',
      stage_content: {
        concept_review: 'Concept notes',
        worked_example: 'Worked example',
        guided_practice: 'Try it. Hint: start with the model. Feedback: check the units.',
        independent_practice: 'Try a new question without a hint.',
      },
    }
    const quizzes = [
      { id: 'Q9', title: 'Remediation · Atomic Structure · Guided Practice', status: 'draft', remediation_status: 'ready', remediation_plan_id: 'P1', remediation_stage: 'guided_practice', questions: [validQuestion] },
      { id: 'Q10', title: 'Remediation · Atomic Structure · Independent Practice', status: 'draft', remediation_status: 'ready', remediation_plan_id: 'P1', remediation_stage: 'independent_practice', questions: [validQuestion] },
      { id: 'Q11', title: 'Remediation · Atomic Structure · Reassessment', status: 'draft', remediation_status: 'ready', remediation_plan_id: 'P1', remediation_stage: 'reassessment', questions: [validQuestion] },
    ]
    let html = render({ ...data(null), quizzes }, staged)
    expect(isDisabled(buttonTag(html, 'Save &amp; publish'))).toBe(true)
    expect(html).toContain('Each scored stage needs its own distinct assessment')

    const complete = { ...staged, independent_practice_quiz_id: 'Q10', recommended_quiz_id: 'Q11' }
    html = render({ ...data(null), quizzes }, complete)
    expect(html).toContain('data-testid="teacher-stage-content"')
    expect(html).toContain('data-testid="teacher-stage-assessments"')
    expect(isDisabled(buttonTag(html, 'Save &amp; publish'))).toBe(false)
  })
})
