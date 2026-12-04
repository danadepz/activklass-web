/**
 * The Enable Five-Stage Scaffold switch in Edit Remediation works both ways.
 *
 * Owner decision (2026-12-04): the switch must not lock once enabled. What
 * that has to guarantee, and what is pinned here by actually pressing it:
 *  - switching a PUBLISHED five-stage plan off asks first, because
 *    re-publishing it clears students' unlocked stages; Cancel changes nothing
 *  - a draft plan (nothing reached students yet) switches without asking
 *  - stage text survives switching off and back on
 *  - the off state is saved (with the stage text kept), so the server -- which
 *    checks the plan's SAVED mode when an assessment is applied -- agrees
 *
 * Drives the editor's real handlers through the hook harness used by
 * scaffoldFocusStudent.test.jsx (static markup, no DOM library).
 */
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
  unpublishRemediation: vi.fn(), updateRemediationPlan: vi.fn(async () => {}),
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
import { confirmDialog } from '@/components/ui/dialogs'
import { updateRemediationPlan } from '@/features/classes/remediation'

/* ------------------------------------------------------------------ data -- */

const topic = {
  id: 't1', title: 'Atomic Structure', moduleTitle: 'Matter and Its Properties',
  mastery: 40, quizCount: 1, attemptCount: 2, studentsAffected: 1,
  affectedNames: ['Aquino, Beatriz'], affectedIds: ['S1'],
}

const stagedPlan = {
  id: 'P1', kind: 'plan', class_id: 'C1', topic_id: 't1', topic: 'Atomic Structure',
  title: 'Remediation · Atomic Structure', guidance: '',
  recommended_quiz_id: null, target_student_ids: ['S1'], status: 'draft', assignments: [],
  progression_version: 1,
  stage_content: { concept_review: 'Concept notes', worked_example: 'Worked', guided_practice: '', independent_practice: '' },
}

function dataWith(plan) {
  return {
    rows: [topic], topics: [{ id: 't1', title: 'Atomic Structure', moduleTitle: 'Matter and Its Properties' }],
    topicCount: 1, linkedQuizzes: 1, clazz: { subject: 'Science 9' },
    nameById: { S1: 'Aquino, Beatriz' }, rosterIds: ['S1'],
    remediation: { plans: [plan], legacy: [] }, attemptsByQuiz: {}, quizzes: [],
  }
}

/* --------------------------------------------------------------- harness -- */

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

/* Open plan P1 in the editor (the page restores ?editPlan=) and return a
   function that re-renders the editor with its accumulated state. */
function openEditor(plan) {
  scaffoldData.current = dataWith(plan)
  mockSearchParams = new URLSearchParams('editPlan=P1')
  hookHarness.direct = true
  hookHarness.current = 'page'
  hookHarness.index = 0
  const page = ScaffoldTopicsPage()
  const element = walkElements(page).find((el) => typeof el.type === 'function' && el.type.name === 'RemediationEditor')
  if (!element) throw new Error('The editor did not open')
  return () => {
    hookHarness.current = 'editor'
    hookHarness.index = 0
    return element.type(element.props)
  }
}

const switchIn = (tree) => walkElements(tree).find((el) => el.type === 'button' && el.props.role === 'switch')
const stageText = (tree, key) => walkElements(tree).find((el) => el.type === 'textarea' && el.props.id === `stage-${key}-P1`)?.props.value

beforeEach(() => {
  scaffoldData.current = null
  mockSearchParams = new URLSearchParams()
  hookHarness.direct = false
  hookHarness.index = 0
  hookHarness.contexts = { page: [], editor: [] }
  confirmDialog.mockReset().mockResolvedValue(true)
  updateRemediationPlan.mockReset().mockResolvedValue(undefined)
})

/* ----------------------------------------------------------------- tests -- */

describe('Enable Five-Stage Scaffold — switches both ways', () => {
  it('asks before switching a published five-stage plan off, then switches it off', async () => {
    const render = openEditor({ ...stagedPlan, status: 'published' })
    expect(switchIn(render()).props['aria-checked']).toBe(true)
    expect(switchIn(render()).props.disabled).toBe(false)

    await switchIn(render()).props.onClick()

    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(confirmDialog.mock.calls[0][0]).toMatchObject({ title: 'Switch off the Five-Stage Scaffold?', tone: 'danger' })
    expect(confirmDialog.mock.calls[0][0].message).toContain('any stage they have unlocked is cleared')
    expect(switchIn(render()).props['aria-checked']).toBe(false)
  })

  it('leaves a published five-stage plan on when the teacher cancels', async () => {
    confirmDialog.mockResolvedValue(false)
    const render = openEditor({ ...stagedPlan, status: 'published' })
    await switchIn(render()).props.onClick()
    expect(switchIn(render()).props['aria-checked']).toBe(true)
  })

  it('switches a draft five-stage plan off without asking', async () => {
    const render = openEditor(stagedPlan)
    await switchIn(render()).props.onClick()
    expect(confirmDialog).not.toHaveBeenCalled()
    expect(switchIn(render()).props['aria-checked']).toBe(false)
  })

  it('keeps every stage\'s text when switched off and back on', async () => {
    const render = openEditor(stagedPlan)
    await switchIn(render()).props.onClick()
    expect(stageText(render(), 'concept_review'), 'stage panels leave with the mode').toBeUndefined()
    await switchIn(render()).props.onClick()
    const tree = render()
    expect(switchIn(tree).props['aria-checked']).toBe(true)
    expect(stageText(tree, 'concept_review')).toBe('Concept notes')
    expect(stageText(tree, 'worked_example')).toBe('Worked')
  })

  it('saves the off state with the stage text kept when the editor closes', async () => {
    const render = openEditor(stagedPlan)
    await switchIn(render()).props.onClick()
    const close = walkElements(render()).find((el) => el.type === 'button' && textOf(el) === 'Close')
    await close.props.onClick()

    expect(updateRemediationPlan).toHaveBeenCalledWith('P1', expect.objectContaining({
      progression_version: null,
      stage_content: expect.objectContaining({ concept_review: 'Concept notes', worked_example: 'Worked' }),
    }))
  })
})
