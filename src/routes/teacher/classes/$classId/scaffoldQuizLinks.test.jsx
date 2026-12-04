/**
 * T-83 (andecobs-108, andecobs-113): the quiz links on Scaffold Topics used to
 * throw the teacher out to the public landing page.
 *
 * Derickk reported it twice as being logged out -- "Clicked 'Go to Quizzes'
 * button ... Issue: Logged out. Expected: Quizzes Screen" (#108) and "Clicking
 * 'open in quiz editor' will logout the user" (#113). The session was never
 * touched: both links pointed at /teacher/classes/<classId>/quizzes[/<quizId>],
 * which matches no route, so App.jsx's catch-all replaced the URL with "/" --
 * the landing page, whose header reads "Sign in".
 *
 * What is locked here is the tester's symptom, not the string that changed: a
 * link on this page must point at a URL the teacher's route table actually
 * serves. The route table below is read from App.jsx's <Route path=...> lines,
 * so a link this page renders that no route can match fails here the same way
 * it bounced him to the landing page.
 *
 * Static markup, the house pattern -- no DOM library. The editor that carries
 * "open in quiz editor" lives in the page's own fourth `useState(null)`
 * (`editingPlan`), which a static render can never click open, so that one call
 * is seeded; the assertion that the dialog rendered at all proves the seed
 * landed.
 */
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ editingPlan: null, nulls: 0, editorProps: null }))
const aiMocks = vi.hoisted(() => ({
  draftToQuestions: vi.fn(() => []),
  generateQuiz: vi.fn(),
  generateScaffoldMaterials: vi.fn(),
}))

vi.mock('react/jsx-runtime', async (importOriginal) => {
  const real = await importOriginal()
  const capture = (type, props) => {
    if (type?.name === 'RemediationEditor') state.editorProps = props
  }
  return {
    ...real,
    jsx: (type, props, ...rest) => { capture(type, props); return real.jsx(type, props, ...rest) },
    jsxs: (type, props, ...rest) => { capture(type, props); return real.jsxs(type, props, ...rest) },
  }
})
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    jsxDEV: (type, props, ...rest) => {
      if (type?.name === 'RemediationEditor') state.editorProps = props
      return real.jsxDEV(type, props, ...rest)
    },
  }
})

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
vi.mock('@/lib/ai', () => aiMocks)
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
import { runReviewedAssessmentRegeneration } from '@/features/classes/remediationAssessmentWorkflow'

/* ---------------------------------------------------------------- routes -- */

/* Every teacher URL App.jsx can serve, as a matcher. Built from the file so a
   link this page renders is checked against the real route table, not a copy
   of it that could drift. The teacher block is everything from the /teacher
   layout route to the end of that <Route>, and paths nest under their parent. */
function teacherRoutes() {
  const src = readFileSync(new URL('../../../../App.jsx', import.meta.url), 'utf8')
  const lines = src.split('\n')
  const start = lines.findIndex((l) => l.includes('path="/teacher"'))
  expect(start).toBeGreaterThan(-1)
  const paths = []
  let nested = null // the classes/:classId child block
  for (const line of lines.slice(start + 1)) {
    if (line.includes('path="/superadmin"') || line.includes('path="/student"')) break
    const m = line.match(/<Route\s+path="([^"]+)"/)
    if (m) {
      const p = m[1]
      paths.push(nested ? `${nested}/${p}` : p)
      if (line.includes('element={ClassLayout}')) nested = p
    }
    if (nested && line.includes('</Route>')) nested = null
    if (line.match(/<Route\s+index/)) paths.push(nested ?? '')
  }
  expect(paths).toContain('quizzes')
  expect(paths).toContain('quizzes/:quizId')
  return paths.map((p) => new RegExp(`^/teacher${p ? `/${p}` : ''}/?$`.replace(/:[^/]+(?=\/|\$)/g, '[^/]+')))
}

const ROUTES = teacherRoutes()
const served = (href) => ROUTES.some((r) => r.test(href))

/* Every in-app href the rendered page offers, minus the layout's own navbar. */
function pageLinks(html) {
  const body = html.slice(html.indexOf('Scaffold Topics'))
  return [...body.matchAll(/<a[^>]+href="(\/[^"]*)"/g)].map((m) => m[1])
}

/* ------------------------------------------------------------------ data -- */

const weakTopic = {
  id: 't1', title: 'Atomic Structure', moduleTitle: 'Matter and Its Properties',
  mastery: 8, quizCount: 1, attemptCount: 2, studentsAffected: 1,
  affectedNames: ['Aquino, Beatriz'], affectedIds: ['S1'],
}

const base = {
  rows: [], topics: [], topicCount: 0, linkedQuizzes: 0,
  clazz: { subject: 'Science 9' }, nameById: { S1: 'Aquino, Beatriz' }, rosterIds: ['S1'],
  remediation: { plans: [], legacy: [] }, attemptsByQuiz: {}, quizzes: [],
}

const plan = {
  id: 'P1', class_id: 'C1', topic_id: 't1', topic: 'Atomic Structure',
  title: 'Remediation · Atomic Structure', guidance: '',
  recommended_quiz_id: 'Q9', target_student_ids: ['S1'], status: 'draft', assignments: [],
}

/* Each <tr> of the rendered markup as its cells' plain text. */
function tableRows(html) {
  return [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((cell) => cell[1].replace(/<[^>]+>/g, '').trim()))
}

function render(data, editingPlan = null) {
  scaffoldData.current = data
  state.editingPlan = editingPlan
  state.nulls = 0
  return renderToStaticMarkup(<MemoryRouter><ScaffoldTopicsPage /></MemoryRouter>)
}

beforeEach(() => {
  scaffoldData.current = null
  state.editingPlan = null
  state.nulls = 0
  state.editorProps = null
  aiMocks.generateQuiz.mockReset().mockResolvedValue({ title: 'Draft', questions: [] })
  aiMocks.generateScaffoldMaterials.mockReset().mockResolvedValue({ concept_summary: 'A place tells a digit’s value.' })
  aiMocks.draftToQuestions.mockReset().mockReturnValue([])
})

/* ----------------------------------------------------------------- tests -- */

describe('T-83 — Scaffold Topics quiz links keep the teacher signed in', () => {
  it('#108: "Go to Quizzes" in the empty state opens a URL the teacher routes serve', () => {
    const html = render({ ...base, topicCount: 2, linkedQuizzes: 1 })
    // T-140 (triplecookiemonster-197): reworded to Kristine's wording.
    expect(html).toContain('No topic mastery yet.')

    const go = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>\s*Go to Quizzes\s*<\/a>/g)].map((m) => m[1])
    expect(go).toEqual(['/teacher/quizzes'])
    expect(served(go[0])).toBe(true)
  })

  it('#113: the remediation editor provides an action to open its practice quiz in the quiz editor', () => {
    const html = render({ ...base, rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1 }, plan)
    expect(html).toContain('Edit Remediation') // the seeded dialog really rendered
    expect(html).toContain('Open Quiz in Editor')
    expect(html).toContain('data-testid="remediation-performance-explanation"')
  })

  it('shows selected students their frozen scored remediation evidence in the existing editor', () => {
    const html = render({
      ...base,
      rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1,
      quizzes: [{ id: 'Q1', title: 'Atomic check', topic_id: 't1' }],
      attemptsByQuiz: { Q1: [{
        student_id: 'S1', status: 'graded', attempt_number: 1, total_score: 0,
        question_ids: ['q1'], per_question: [{ id: 'q1', earned: 0, possible: 2 }],
        question_metadata: [{ question_id: 'q1', blooms_level: 'analyze', topic_id: 't1', topic_label: 'Atomic Structure', objective: 'Compare particle models' }],
      }] },
    }, plan)
    expect(html).toContain('data-testid="targeted-remediation-evidence"')
    // The evidence is a table: one heading row per quiz and topic, then one row
    // per question with its result, points, Bloom level and objective.
    const rows = tableRows(html)
    expect(rows).toContainEqual(['Question', 'Result', 'Points', 'Bloom', 'Objective'])
    expect(rows).toContainEqual(['Quiz: Atomic check · Topic: Atomic Structure'])
    expect(rows).toContainEqual(['Question 1', 'Incorrect', '0/2', 'analyze', 'Compare particle models'])
    expect(html).toContain('Draft targeted learning materials')
  })

  it('forwards the loaded class education and year to remediation generation and scaffold generation', async () => {
    render({
      ...base,
      clazz: { education_level: 'Elementary', grade_level: 'Grade 3', subject: 'Mathematics' },
      rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1,
      remediation: { plans: [plan], legacy: [] },
    }, plan)
    expect(state.editorProps).toBeTruthy()

    await state.editorProps.onGenerateQuiz('reassessment', null, null)
    expect(aiMocks.generateQuiz).toHaveBeenCalledTimes(1)
    expect(aiMocks.generateQuiz.mock.calls[0][0]).toMatchObject({
      educationLevel: 'Elementary', gradeLevel: 'Grade 3', topic: 'Atomic Structure',
    })

    aiMocks.draftToQuestions.mockReturnValue([{ id: 'new-q', text: 'Count the blocks.' }])
    const onSuccess = vi.fn()
    await runReviewedAssessmentRegeneration({
      stage: 'reassessment', review: null, targetedEvidence: null,
      generate: state.editorProps.onGenerateQuiz,
      onSuccess, onError: vi.fn(), onFinally: vi.fn(),
    })
    expect(aiMocks.generateQuiz).toHaveBeenCalledTimes(2)
    expect(aiMocks.generateQuiz.mock.calls[1][0]).toMatchObject({
      educationLevel: 'Elementary', gradeLevel: 'Grade 3', topic: 'Atomic Structure',
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)

    await state.editorProps.onGenerateMaterials({ hasScoredEvidence: true, aiEvidence: [{ student_label: 'Learner 1' }] })
    expect(aiMocks.generateScaffoldMaterials).toHaveBeenCalledTimes(1)
    expect(aiMocks.generateScaffoldMaterials.mock.calls[0][0]).toMatchObject({
      educationLevel: 'Elementary', gradeLevel: 'Grade 3', topic: 'Atomic Structure',
    })
  })

  it('clearly labels an existing AI-generated quiz', () => {
    const html = render({
      ...base, rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1,
      quizzes: [{ id: 'Q9', generated_by: 'ai_generated' }],
    }, plan)
    expect(html).toContain('View AI-Generated Quiz')
  })

  it('passes the legacy stage and current edits when opening its linked quiz', () => {
    const source = readFileSync(new URL('./scaffolds.jsx', import.meta.url), 'utf8')
    expect(source).toContain("onClick={() => onViewQuiz('legacy', patch())}")
    expect(source).toContain('onViewQuiz={async (stage, patch) => {')
  })

  // T-140 (triplecookiemonster-196): the populated view's subheader paragraph
  // is gone, reworded into the shared ⓘ tooltip.
  it('T-140: carries the reworded explanation in the ⓘ tooltip, not a subheader paragraph', () => {
    const html = render({ ...base, rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1 })
    expect(html).not.toMatch(/<p[^>]*>\s*Per-topic mastery across the class/)
    expect(html).toContain('Recorded topic performance from syllabus-linked assessments. Create evidence-based')
    expect(html).toContain('support from recorded gaps, or start teacher-selected support without claiming a score.')
    expect(html).toMatch(/role="tooltip"/)
  })

  it('offers no link at all that the catch-all would bounce to the landing page', () => {
    for (const html of [
      render({ ...base, topicCount: 2, linkedQuizzes: 1 }),
      render({ ...base, rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1 }, plan),
    ]) {
      for (const href of pageLinks(html)) expect([href, served(href)]).toEqual([href, true])
    }
  })
})
