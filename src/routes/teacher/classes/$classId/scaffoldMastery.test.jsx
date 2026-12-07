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
import { classTopicMastery } from '@/lib/mastery'

// A class passing at 60 (CHED): three of four students reach it on the topic.
const evidence = { S1: 55, S2: 62, S3: 90, S4: 70 }
const row = {
  id: 't1', title: 'Cell Structure', moduleTitle: 'Cell Biology',
  quizCount: 1, attemptCount: 4,
  evidenceByStudent: evidence,
  classMastery: classTopicMastery(evidence, 60),
  mastery: classTopicMastery(evidence, 60).average,
  studentsAffected: 1, affectedIds: ['S1'], affectedNames: ['Solano, Mika'],
}
const data = {
  rows: [row], threshold: 60,
  topics: [{ id: 't1', title: 'Cell Structure', moduleTitle: 'Cell Biology' }],
  topicCount: 1, linkedQuizzes: 1, clazz: { subject: 'Biology' },
  nameById: { S1: 'Solano, Mika', S2: 'Aquino, Beatriz', S3: 'Reyes, Ana', S4: 'Cruz, Ben' },
  rosterIds: ['S1', 'S2', 'S3', 'S4'],
  remediation: { plans: [], legacy: [] }, attemptsByQuiz: {}, quizzes: [],
}

function render(d, search = '') {
  scaffoldData.current = d
  mockSearchParams = new URLSearchParams(search)
  return renderToStaticMarkup(<MemoryRouter><ScaffoldTopicsPage /></MemoryRouter>)
}

beforeEach(() => { mockSearchParams = new URLSearchParams() })

describe('Scaffold Topics — class mastery against the pass mark', () => {
  it('counts students who mastered, not the average, and names the threshold', () => {
    const html = render(data)
    expect(html).toContain('3 / 4</strong> mastered (75%)')
    expect(html).toContain('avg 69%')
    expect(html).toContain('<strong style="color:#0A1733">60%</strong>, this class&#x27;s pass mark')
    // 3 of 4 is the 75% bar: the topic is mastered, not developing.
    expect(html).toMatch(/Mastered[\s\S]*1 topic · on track/)
  })

  it('lists each student, lowest first, banded against the class pass mark', () => {
    const html = render(data)
    expect(html).toContain('Show students (4)')
    const order = ['Solano, Mika', 'Aquino, Beatriz', 'Cruz, Ben', 'Reyes, Ana'].map((n) => html.indexOf(n))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(html).toContain('55% · Developing') // 60 - 15 = 45 is the needs line
    expect(html).toContain('62% · Mastered')
  })

  it('names the pass mark in the focus banner instead of a fixed 75', () => {
    const html = render(data, 'student=S1')
    expect(html).toContain('best score under 60%')
    expect(html).not.toContain('score under 75%')
  })
})
