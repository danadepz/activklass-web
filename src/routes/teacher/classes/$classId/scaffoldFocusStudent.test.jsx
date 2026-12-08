import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase', () => ({ db: {}, storage: {} }))
vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(), collection: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(),
  query: vi.fn(), serverTimestamp: vi.fn(), where: vi.fn(),
}))
vi.mock('@/lib/ai', () => ({ draftToQuestions: vi.fn(), generateQuiz: vi.fn(), generateScaffoldMaterials: vi.fn() }))
vi.mock('@/lib/roster', () => ({ fetchUsersByIds: vi.fn() }))
vi.mock('@/features/classes/remediation', async (importOriginal) => ({
  ...(await importOriginal()),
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
const hookHarness = vi.hoisted(() => ({ direct: false, index: 0, current: 'page', contexts: { page: [], editor: [] } }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useState: (initial) => {
      if (!hookHarness.direct) return actual.useState(initial)
      const index = hookHarness.index++
      const values = hookHarness.contexts[hookHarness.current]
      if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial
      return [values[index], (next) => { values[index] = typeof next === 'function' ? next(values[index]) : next }]
    },
    useRef: (initial) => {
      if (!hookHarness.direct) return actual.useRef(initial)
      const index = hookHarness.index++
      const values = hookHarness.contexts[hookHarness.current]
      if (!(index in values)) values[index] = { current: initial }
      return values[index]
    },
    useMemo: (factory, dependencies) => hookHarness.direct ? factory() : actual.useMemo(factory, dependencies),
    useCallback: (callback, dependencies) => hookHarness.direct ? callback : actual.useCallback(callback, dependencies),
    useEffect: (...args) => hookHarness.direct ? undefined : actual.useEffect(...args),
  }
})
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal()),
  useQuery: () => ({ data: scaffoldData.current, isLoading: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))

let mockSearchParams = new URLSearchParams()
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useParams: () => ({ classId: 'C1' }),
  useNavigate: () => vi.fn(),
  useSearchParams: () => [mockSearchParams, vi.fn()],
}))

import ScaffoldTopicsPage from './scaffolds.jsx'
import { createRemediationPlan } from '@/features/classes/remediation'
import { generateScaffoldMaterials } from '@/lib/ai'
import { targetedRemediationEvidence } from '@/features/classes/remediationEvidence'

const topicA = {
  id: 't1', title: 'Cell Structure', moduleTitle: 'Cell Biology',
  mastery: 50, quizCount: 1, attemptCount: 2, studentsAffected: 1,
  affectedNames: ['Solano, Mika'], affectedIds: ['S1'],
}

const topicB = {
  id: 't2', title: 'Photosynthesis', moduleTitle: 'Plant Biology',
  mastery: 85, quizCount: 2, attemptCount: 4, studentsAffected: 0,
  affectedNames: [], affectedIds: [],
}

const base = {
  rows: [topicA, topicB],
  topics: [
    { id: 't1', title: 'Cell Structure', moduleTitle: 'Cell Biology' },
    { id: 't2', title: 'Photosynthesis', moduleTitle: 'Plant Biology' },
    { id: 't3', title: 'Genetics', moduleTitle: 'Heredity' },
  ],
  topicCount: 3,
  linkedQuizzes: 3,
  clazz: { subject: 'Science 9' },
  nameById: { S1: 'Solano, Mika', S2: 'Aquino, Beatriz' },
  rosterIds: ['S1', 'S2'],
  remediation: { plans: [], legacy: [] },
  attemptsByQuiz: {},
  quizzes: [],
}

function render(data, search = '') {
  scaffoldData.current = data
  mockSearchParams = new URLSearchParams(search)
  return renderToStaticMarkup(<MemoryRouter><ScaffoldTopicsPage /></MemoryRouter>)
}

function walkElements(node, output = []) {
  if (Array.isArray(node)) { node.forEach((child) => walkElements(child, output)); return output }
  if (!node || typeof node !== 'object' || !node.props) return output
  output.push(node)
  walkElements(node.props.children, output)
  return output
}

function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return node?.props ? textOf(node.props.children) : ''
}

async function clickPageButton(data, search, label) {
  scaffoldData.current = data
  mockSearchParams = new URLSearchParams(search)
  hookHarness.direct = true
  hookHarness.index = 0
  hookHarness.current = 'page'
  hookHarness.contexts.page = []
  try {
    const page = ScaffoldTopicsPage()
    const button = walkElements(page).find((element) => element.type === 'button' && textOf(element) === label)
    if (!button) throw new Error(`Could not find page action: ${label}`)
    await button.props.onClick()
  } finally {
    hookHarness.direct = false
  }
}

function renderPageDirect(data, search) {
  scaffoldData.current = data
  mockSearchParams = new URLSearchParams(search)
  hookHarness.direct = true
  hookHarness.current = 'page'
  hookHarness.index = 0
  return ScaffoldTopicsPage()
}

function renderEditorDirect(element) {
  hookHarness.direct = true
  hookHarness.current = 'editor'
  hookHarness.index = 0
  return element.type(element.props)
}

beforeEach(() => {
  scaffoldData.current = null
  mockSearchParams = new URLSearchParams()
  hookHarness.direct = false
  hookHarness.index = 0
  hookHarness.contexts = { page: [], editor: [] }
  vi.mocked(createRemediationPlan).mockReset().mockResolvedValue({ id: 'draft-test' })
  vi.mocked(generateScaffoldMaterials).mockReset().mockResolvedValue({ concept_summary: 'Use equal groups to see the idea.' })
})

describe('Scaffold Topics — Student Focus Hand-off from Performance', () => {
  it('shows weak topic under Needs scaffolding when focused student is in affectedIds', () => {
    const html = render({ ...base, rows: [{ ...topicA, affectedIds: ['S1', 'S2'] }] }, 'student=S1')
    expect(html).toContain('Showing the 1 topic where')
    expect(html).toContain('Solano, Mika')
    expect(html).toContain('Cell Structure')
    expect(html).toContain('Needs scaffolding')
    expect(html).toContain('Selected learner has recorded quiz-gap evidence')
    expect(html).not.toContain('2 students need help')
  })

  it('does NOT render an empty tab when student has no topic quiz failures', () => {
    // S2 can arrive from the below-85 Performance list without topic-level failure evidence.
    const html = render(base, 'student=S2')
    expect(html).not.toBe('')
    // Should NOT cut off at early return
    expect(html).toContain('Aquino, Beatriz')
    expect(html).toContain('no recorded quiz failure on the tracked topics yet')
    expect(html).toContain('Teacher-selected support')
    expect(html).toContain('Support will initially target Aquino, Beatriz')
    expect(html).toContain('Teacher-selected: Cell Structure')
    expect(html).not.toContain('students need help')
    expect(html).toContain('Showing all 2 topics')
    // Should render topics, not be empty
    expect(html).toContain('Cell Structure')
    expect(html).toContain('Photosynthesis')
  })

  it('fails closed for a stale student context without rendering other class topics', () => {
    const html = render(base, 'student=DELETED')
    expect(html).toContain('invalid or no longer belongs to this class')
    expect(html).toContain('Clear student filter')
    expect(html).not.toContain('Cell Structure')
    expect(html).not.toContain('Photosynthesis')
  })

  it('drives evidence initiation through the page and pins recipients and recorded mastery', async () => {
    const evidenceTopic = {
      ...topicA, affectedIds: ['S1', 'S2', 'outside'],
      evidenceByStudent: { S1: 42, S2: 38, outside: 10 },
    }
    await clickPageButton({ ...base, rows: [evidenceTopic], topics: [evidenceTopic] }, 'student=S1', 'Create remediation')
    expect(createRemediationPlan).toHaveBeenCalledWith(expect.objectContaining({
      topicId: 't1', targetStudentIds: ['S1'], mastery: 42,
    }))
  })

  it('drives teacher-selected initiation through the page without evidence or default recipients', async () => {
    const evidenceTopic = {
      ...topicA, affectedIds: ['S1', 'S2'],
      evidenceByStudent: { S1: 42, S2: 38 },
    }
    await clickPageButton({ ...base, rows: [evidenceTopic], topics: [evidenceTopic] }, '', 'Teacher-selected: Cell Structure')
    expect(createRemediationPlan).toHaveBeenCalledWith(expect.objectContaining({
      topicId: 't1', targetStudentIds: [], mastery: null,
    }))
  })

  it('keeps teacher-selected initiation pinned to a valid focused student when no gap evidence exists', async () => {
    await clickPageButton(base, 'student=S2', 'Teacher-selected: Cell Structure')
    expect(createRemediationPlan).toHaveBeenCalledWith(expect.objectContaining({
      topicId: 't1', targetStudentIds: ['S2'], mastery: null,
    }))
  })

  it('executes the editor material action with no eligible evidence and sends topic, selected objective, and class context only', async () => {
    const topic = { ...topicA, objectives: ['Sort equal groups by hundreds'] }
    const quiz = { id: 'Q1', title: 'Place value check', topic_id: 't1', questions: [] }
    const attempt = {
      student_id: 'S1', attempt_number: 1, status: 'graded', total_score: 0, total_possible: 4,
      question_ids: ['q1'], per_question: [{ id: 'q1', earned: 0, possible: 4, pending: false }],
      question_metadata: [{ question_id: 'q1', topic_id: 't1', topic_label: 'Cell Structure', objective: 'Sort equal groups by hundreds', blooms_level: 'apply' }],
    }
    const data = {
      ...base, rows: [topic], topics: [topic], clazz: { education_level: 'Elementary', grade_level: 'Grade 3' },
      quizzes: [quiz], attemptsByQuiz: { Q1: [attempt] },
    }
    await clickPageButton(data, 'student=S2', 'Teacher-selected: Cell Structure')

    const page = renderPageDirect(data, 'student=S2')
    const editorElement = walkElements(page).find((element) => typeof element.type === 'function' && element.type.name === 'RemediationEditor')
    expect(editorElement).toBeTruthy()
    let editor = renderEditorDirect(editorElement)
    let elements = walkElements(editor)
    const objective = elements.find((element) => element.type === 'input' && element.props.type === 'checkbox')
    expect(objective).toBeTruthy()
    objective.props.onChange({ target: { checked: true } })
    editor = renderEditorDirect(editorElement)
    elements = walkElements(editor)
    const action = elements.find((element) => element.type === 'button' && element.props.children === 'Draft targeted learning materials')
    expect(action).toBeTruthy()
    expect(action.props.disabled).toBe(false)
    await action.props.onClick()

    expect(generateScaffoldMaterials).toHaveBeenCalledTimes(1)
    expect(generateScaffoldMaterials.mock.calls[0][0]).toMatchObject({
      educationLevel: 'Elementary', gradeLevel: 'Grade 3',
    })
    expect(generateScaffoldMaterials.mock.calls[0][0].topic).toContain('Sort equal groups by hundreds')
    expect(generateScaffoldMaterials.mock.calls[0][0]).not.toHaveProperty('learningEvidence')
  })

  it('keeps recorded results out of the teacher-selected AI request even when the focused learner has evidence', async () => {
    const topic = { ...topicA, objectives: ['Sort equal groups by hundreds'] }
    const quiz = { id: 'Q1', title: 'Place value check', topic_id: 't1', questions: [] }
    const attempt = {
      student_id: 'S1', attempt_number: 1, status: 'graded', total_score: 0, total_possible: 4,
      question_ids: ['q1'], per_question: [{ id: 'q1', earned: 0, possible: 4, pending: false }],
      question_metadata: [{ question_id: 'q1', topic_id: 't1', topic_label: 'Cell Structure', objective: 'Sort equal groups by hundreds', blooms_level: 'apply' }],
    }
    const data = { ...base, rows: [topic], topics: [topic], quizzes: [quiz], attemptsByQuiz: { Q1: [attempt] } }
    expect(targetedRemediationEvidence({ topicId: 't1', topicLabel: topic.title, targetStudentIds: ['S1'], quizzes: [quiz], attemptsByQuiz: data.attemptsByQuiz }).hasScoredEvidence).toBe(true)
    await clickPageButton(data, 'student=S1', 'Teacher-selected: Cell Structure')

    const page = renderPageDirect(data, 'student=S1')
    const editorElement = walkElements(page).find((element) => typeof element.type === 'function' && element.type.name === 'RemediationEditor')
    expect(editorElement.props.plan).toMatchObject({ mastery_at_creation: null, target_student_ids: ['S1'] })
    let editor = renderEditorDirect(editorElement)
    const action = walkElements(editor).find((element) => element.type === 'button' && textOf(element) === 'Draft targeted learning materials')
    expect(action).toBeTruthy()
    expect(action.props.disabled).toBe(false)
    await action.props.onClick()

    expect(generateScaffoldMaterials).toHaveBeenCalledTimes(1)
    expect(generateScaffoldMaterials.mock.calls[0][0]).not.toHaveProperty('learningEvidence')
  })

  it('shows recorded evidence grouped by its quiz, topic and objective in the opened remediation workflow', async () => {
    const topic = { ...topicA, objectives: ['Read hundreds'] }
    const quiz = { id: 'Q1', title: 'Place value check', topic_id: 't1', questions: [{ id: 'q1', text: 'Which block shows 400?', qtype: 'mcq' }] }
    const attempt = {
      student_id: 'S1', attempt_number: 1, status: 'graded', total_score: 0, total_possible: 4,
      question_ids: ['q1'], per_question: [{ id: 'q1', earned: 0, possible: 4, pending: false }],
      question_metadata: [{ question_id: 'q1', topic_id: 't1', topic_label: 'Cell Structure', objective: 'Read hundreds', blooms_level: 'apply' }],
    }
    const data = { ...base, rows: [topic], topics: [topic], quizzes: [quiz], attemptsByQuiz: { Q1: [attempt] } }
    await clickPageButton(data, 'student=S1', 'Create remediation')
    const page = renderPageDirect(data, 'student=S1')
    const editorElement = walkElements(page).find((element) => typeof element.type === 'function' && element.type.name === 'RemediationEditor')
    expect(editorElement).toBeTruthy()
    const editor = renderEditorDirect(editorElement)
    const html = renderToStaticMarkup(editor)
    expect(html).toContain('targeted-remediation-evidence')
    // Grouped by a quiz-and-topic heading row, then one row per question.
    const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((row) =>
      [...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((cell) => cell[1].replace(/<[^>]+>/g, '').trim()))
    expect(rows).toContainEqual(['Quiz: Place value check · Topic: Cell Structure'])
    expect(rows).toContainEqual(['Question 1', 'Incorrect', '0/4', 'apply', 'Read hundreds'])
  })

  it('does NOT render an empty tab when rows is empty but syllabus topics exist', () => {
    const noRowsData = {
      ...base,
      rows: [],
      linkedQuizzes: 0,
    }
    const html = render(noRowsData, 'student=S1')
    expect(html).toContain('Solano, Mika')
    expect(html).toContain('Syllabus topics')
    expect(html).toContain('Cell Structure')
    expect(html).toContain('Genetics')
    expect(html).toContain('Create remediation')
  })
})

it('TC-SCAF-07: untracked syllabus topics remain actionable alongside tracked topics', () => {
  const html = render(base)
  expect(html).toContain('Cell Structure')
  expect(html).toContain('Syllabus topics')
  expect(html).toContain('Genetics')
  const untracked = html.slice(html.indexOf('Syllabus topics'))
  expect(untracked).toContain('Create remediation')
})
