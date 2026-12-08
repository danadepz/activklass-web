/**
 * The Edit Remediation dialog as a two-pane step layout: a step list on the
 * left, one step's panel on the right, a fixed footer.
 *
 * Locks the owner's decisions for the redesign:
 *  - the Five-Stage Scaffold switch stays usable when on (it switches both
 *    ways; the switching itself is pinned in remediationScaffoldSwitch.test.jsx),
 *    and a five-stage quiz left linked after switching off is never offered as
 *    the single-guidance practice quiz, and
 *  - Who receives it marks students with recorded incorrect or partial-credit
 *    items on this topic as Flagged and lists them first.
 * Plus the layout contract the rest rests on: every step's panel is in the
 * document, only the selected one is shown, and the steps offered follow the
 * plan's mode.
 *
 * Mocks and the editingPlan seed are the scaffoldQuizReviewGate.test.jsx pattern.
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
vi.mock('@/lib/ai', () => ({ draftToQuestions: vi.fn(), generateQuiz: vi.fn(), generateScaffoldMaterials: vi.fn() }))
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
  affectedNames: ['Zamora, Zed'], affectedIds: ['S1'],
}

/* S1 has one incorrect item on the topic; S2 has none. S2 sorts first by
   name, so S1 appearing first proves the flagged-first order. */
const evidenceData = (overrides = {}) => ({
  rows: [weakTopic], topics: [weakTopic], topicCount: 1, linkedQuizzes: 1,
  clazz: { subject: 'Science 9' },
  nameById: { S1: 'Zamora, Zed', S2: 'Abad, Ana' },
  rosterIds: ['S2', 'S1'],
  remediation: { plans: [], legacy: [] },
  quizzes: [{ id: 'Q1', title: 'Atomic check', topic_id: 't1' }],
  attemptsByQuiz: { Q1: [{
    student_id: 'S1', status: 'graded', attempt_number: 1, total_score: 0,
    question_ids: ['q1'], per_question: [{ id: 'q1', earned: 0, possible: 2 }],
    question_metadata: [{ question_id: 'q1', blooms_level: 'analyze', topic_id: 't1', topic_label: 'Atomic Structure', objective: 'Compare particle models' }],
  }] },
  ...overrides,
})

const legacyPlan = {
  id: 'P1', class_id: 'C1', topic_id: 't1', topic: 'Atomic Structure',
  title: 'Remediation · Atomic Structure', guidance: '',
  recommended_quiz_id: null, target_student_ids: ['S1'], status: 'draft', assignments: [],
}

const stagedPlan = {
  ...legacyPlan,
  progression_version: 1,
  stage_content: { concept_review: 'Notes', worked_example: '', guided_practice: '', independent_practice: '' },
}

function render(d, editingPlan) {
  scaffoldData.current = d
  state.editingPlan = editingPlan
  state.nulls = 0
  return renderToStaticMarkup(<MemoryRouter><ScaffoldTopicsPage /></MemoryRouter>)
}

/* The opening tag of the single element carrying role="switch". */
function switchTag(html) {
  const tags = html.match(/<button[^>]*role="switch"[^>]*>/g) ?? []
  expect(tags.length, 'one Five-Stage switch').toBe(1)
  return tags[0]
}

/* The <section> step panel labelled `label`: its opening tag and whether it is hidden. */
function panel(html, label) {
  const tag = html.match(new RegExp(`<section[^>]*aria-label="${label}"[^>]*>`))?.[0]
  return tag ? { tag, hidden: /\shidden=""/.test(tag) } : null
}

beforeEach(() => {
  scaffoldData.current = null
  state.editingPlan = null
  state.nulls = 0
})

/* ----------------------------------------------------------------- tests -- */

describe('Edit Remediation — two-pane step layout', () => {
  it('offers the Five-Stage switch off and usable on a single-guidance plan', () => {
    const html = render(evidenceData(), legacyPlan)
    const tag = switchTag(html)
    expect(tag).toContain('aria-checked="false"')
    expect(tag).not.toMatch(/\sdisabled=""/)
    expect(html).toContain('Off — students get one guidance and one practice quiz.')
  })

  it('does not promise to keep stage text a never-staged plan does not have', () => {
    // The editor pre-fills Concept Review with the guidance on such a plan;
    // that copy is not stage text, so the switch must not say it is kept.
    const html = render(evidenceData(), { ...legacyPlan, guidance: 'Re-read Module 1, then try the practice quiz.' })
    expect(html).toContain('Off — students get one guidance and one practice quiz.')
    expect(html).not.toContain('Your stage text is kept if you switch back on.')
  })

  it('shows the Five-Stage switch on and still usable for a staged plan', () => {
    const html = render(evidenceData(), stagedPlan)
    const tag = switchTag(html)
    expect(tag).toContain('aria-checked="true"')
    expect(tag).not.toMatch(/\sdisabled=""/)
    expect(html).toContain('On — students see only their unlocked stage.')
  })

  it('does not offer a five-stage quiz as the practice quiz after the stages are switched off', () => {
    const reassessment = {
      id: 'R1', title: 'Remediation · Atomic Structure · Reassessment', topic_id: 't1',
      status: 'draft', remediation_status: 'ready', remediation_stage: 'reassessment', questions: [],
    }
    const html = render(
      evidenceData({ quizzes: [...evidenceData().quizzes, reassessment] }),
      { ...legacyPlan, recommended_quiz_id: 'R1', stage_content: stagedPlan.stage_content },
    )
    expect(html).toContain('The linked quiz was made for the five-stage plan. Generate a practice quiz for this plan before publishing.')
    expect(html).toContain('so it cannot be this plan&#x27;s practice quiz')
    expect(html).not.toContain('Review/Edit Practice Assessment')
    const publish = html.match(/<button([^>]*)>Save &amp; publish<\/button>/)
    expect(publish[1]).toMatch(/\sdisabled=""/)
    expect(html).toContain('Your stage text is kept if you switch back on.')
  })

  it('shows the Practice quiz step for a single-guidance plan and no stage steps', () => {
    const html = render(evidenceData(), legacyPlan)
    expect(panel(html, 'Practice quiz')).not.toBeNull()
    expect(panel(html, 'Concept Review')).toBeNull()
    expect(html).not.toContain('data-testid="teacher-stage-content"')
  })

  it('shows every stage and stage assessment for a staged plan and no Practice quiz step', () => {
    const html = render(evidenceData(), stagedPlan)
    for (const label of ['Concept Review', 'Worked Example', 'Guided Practice', 'Independent Practice',
      'Guided Practice Assessment', 'Independent Practice Assessment', 'Reassessment']) {
      expect(panel(html, label), label).not.toBeNull()
    }
    expect(panel(html, 'Practice quiz')).toBeNull()
  })

  it('keeps every step panel in the document and shows only the selected one', () => {
    const html = render(evidenceData(), legacyPlan)
    expect(panel(html, 'Title and guidance').hidden).toBe(false)
    for (const label of ['Practice quiz', 'Why this review is suggested', 'Who receives it']) {
      expect(panel(html, label).hidden, label).toBe(true)
    }
  })

  it('marks students with recorded gaps on this topic as Flagged and lists them first', () => {
    const html = render(evidenceData(), legacyPlan)
    const who = html.slice(html.indexOf('aria-label="Who receives it"'))
    const zed = who.indexOf('Zamora, Zed')
    const ana = who.indexOf('Abad, Ana')
    expect(zed).toBeGreaterThan(-1)
    expect(ana).toBeGreaterThan(-1)
    expect(zed, 'the flagged student is listed before the alphabetically earlier one').toBeLessThan(ana)
    const zedRow = who.slice(zed, ana)
    expect(zedRow).toContain('1 incorrect or partial-credit item')
    expect(zedRow).toContain('Flagged')
    expect(who.slice(ana)).toContain('Not flagged for this topic')
  })

  it('says why Save & publish is held back when no student is chosen', () => {
    const html = render(evidenceData(), { ...legacyPlan, target_student_ids: [] })
    expect(html).toContain('Choose at least one student under Who receives it before publishing.')
    const publish = html.match(/<button([^>]*)>Save &amp; publish<\/button>/)
    expect(publish, 'the Save & publish button').toBeTruthy()
    expect(publish[1]).toMatch(/\sdisabled=""/)
  })
})
