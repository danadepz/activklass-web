/**
 * The draft editor's redesign (2026-12-12): numbered sections, the Bloom's
 * panel and the side panel. Static markup with mocked reads, the house
 * pattern (see quizPublishValidation.test.jsx).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ quiz: null, classes: [] }))

vi.mock('react-router-dom', () => ({
  Link: ({ children, ...p }) => <a {...p}>{children}</a>,
  useLocation: () => ({ state: null, pathname: '/teacher/quizzes/q1', search: '' }),
  useNavigate: () => vi.fn(),
  useParams: () => ({ quizId: state.quiz?.id ?? 'q1' }),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }) =>
    queryKey[0] === 'fs-quiz'
      ? { data: state.quiz, isLoading: false, isError: false }
      : { data: undefined, isLoading: false, isError: false },
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), deleteDoc: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(),
  onSnapshot: vi.fn(), query: vi.fn(), serverTimestamp: vi.fn(), updateDoc: vi.fn(), where: vi.fn(),
}))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'T1', role: 'teacher' } }) }))
vi.mock('@/lib/roster', () => ({ fetchUsersByIds: vi.fn(async () => []) }))
vi.mock('@/hooks/useTeacherClasses', () => ({ useTeacherClasses: () => ({ data: state.classes }) }))
vi.mock('@/hooks/useSyllabi', () => ({ useSyllabi: () => ({ data: [] }) }))
vi.mock('@/hooks/useBankedQuestions', () => ({
  bankQuestions: vi.fn(), filterBankedQuestions: () => [], useBankedQuestions: () => ({ data: [] }),
}))
vi.mock('@/hooks/useAttemptSession', () => ({ discardAttempt: vi.fn(), grantExtraAttempt: vi.fn() }))
vi.mock('@/hooks/useQuizRecordSync', () => ({
  syncQuizToAllRecords: vi.fn(),
  syncQuizToClassRecord: vi.fn(),
  useAutoPostScores: () => ({ status: 'idle', written: 0, skipped: [] }),
}))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true) }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ui/useAsyncAction', () => ({ useAsyncAction: (fn) => [fn, false] }))
vi.mock('@/components/ui/useDialogBehavior', () => ({
  useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }),
}))

import QuizBuilderPage from './quizzes.$quizId.jsx'

const QUESTIONS = [
  { id: 'a', qtype: 'true_false', text: 'Lungs are organs.', points: 1, answer_key: { value: true }, blooms_level: 'remember' },
  { id: 'b', qtype: 'true_false', text: 'Gills are lungs.', points: 2, answer_key: { value: false }, blooms_level: 'apply' },
  { id: 'c', qtype: 'true_false', text: 'Air is a gas.', points: 1, answer_key: { value: true } },
]

const render = (over = {}) => {
  state.classes = [{ id: 'c1', section: 'Newton', subject: 'Science 9', student_ids: ['s1', 's2', 's3'] }]
  state.quiz = { id: 'q1', title: 'Respiratory Quiz', status: 'draft', class_ids: ['c1'], questions: QUESTIONS, ...over }
  return renderToStaticMarkup(<QuizBuilderPage />)
}

describe('the draft editor follows the prototype', () => {
  it('has the six numbered sections in order, each in the jump nav', () => {
    const html = render()
    const order = ['Details', 'Who Takes It', 'When It&#x27;s Open', 'Attempts &amp; Rules', 'Results', 'Questions']
    const at = order.map((t) => html.indexOf(`>${t}</h2>`))
    at.forEach((i) => expect(i).toBeGreaterThan(-1))
    expect([...at].sort((x, y) => x - y)).toEqual(at)
    expect(html).toContain('aria-label="Quiz editor sections"')
    expect(html).toContain('6 · Questions')
  })

  it('puts Preview, Save Draft and Publish Quiz in the header, with the counts', () => {
    const html = render()
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
    for (const b of ['Preview', 'Save Draft', 'Publish Quiz']) expect(header).toMatch(new RegExp(`<button[^>]*>${b}</button>`))
    expect(header).toContain('>Draft</span>')
    expect(header).toMatch(/>3<\/strong> Questions/)
    expect(header).toMatch(/>4<\/strong> Points/)
    expect(header).toContain('>Quizzes</a>')
  })

  it('shows each class as a card, and the attempts as a stepper with switches', () => {
    const html = render()
    expect(html).toMatch(/aria-pressed="true"[^>]*>[\s\S]*?Newton[\s\S]*?Science 9 · 3 students/)
    expect(html).toContain('>1 Attempt</div>')
    expect(html).toContain('aria-label="More Attempts"')
    for (const s of ['Shuffle Questions', 'Shuffle Options', 'Prevent Going Back', 'Draw Random Subset']) {
      expect(html).toContain(`role="switch" aria-checked="false" aria-label="${s}"`)
    }
  })

  it('offers the release choices as tiles and keeps the two selects', () => {
    const html = render()
    for (const t of ['As Soon as They Submit', 'When the Quiz Closes', 'After Their Last Attempt', 'Never']) {
      expect(html).toMatch(new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*><strong[^>]*>${t}</strong>`))
    }
    expect(html).toMatch(/They See<select/)
    expect(html).toMatch(/Score That Counts<select/)
  })

  it('keeps every field it had', () => {
    const html = render()
    for (const label of ['Title<input', 'Syllabus Topic<select', 'Time Limit<select', 'Instructions (Optional)<textarea', 'Opens<input', 'Closes<input']) {
      expect(html).toContain(label)
    }
    expect(html).toContain('Unlimited Until It Closes')
    expect(html).toContain('Quiz Password')
  })
})

describe("the Bloom's panel and the question rows", () => {
  it('counts the tagged questions and offers each level as a filter', () => {
    const html = render()
    expect(html).toContain('2 of 3 Tagged')
    expect(html).toContain('No Creating question yet.')
    expect(html).toMatch(/aria-pressed="false"[^>]*>[\s\S]*?Level 3[\s\S]*?Applying/)
  })

  it('folds each question to a row with its type, level and points', () => {
    const html = render()
    expect(html).toContain('L1 · Remembering</span>')
    expect(html).toContain('L3 · Applying</span>')
    expect(html).toMatch(/dashed[^>]*>Untagged<\/span>/)
    expect(html).toContain('>2 pts</span>')
    expect(html).toContain('aria-expanded="false"')
  })

  it('shows four questions, then Show All', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ ...QUESTIONS[0], id: `q${i}`, text: `Question number ${i + 1}` }))
    const html = render({ questions: many })
    expect(html).toContain('Question number 4')
    expect(html).not.toContain('Question number 5')
    expect(html).toContain('Show All 6 Questions')
  })
})

describe('the side panel', () => {
  it('ticks the checks on a quiz Publish accepts', () => {
    const html = render({ questions: QUESTIONS.slice(0, 2) })
    expect(html).toContain('Ready to Publish?')
    expect(html).toContain('Done: </span>Title set')
    expect(html).toContain('Done: </span>2 questions, every one with points')
    expect(html).toContain('Done: </span>Assigned to 1 class')
    expect(html).not.toContain('To do: ')
  })

  it('names what is missing, without repeating the blocker sentence', () => {
    const html = render({ title: '', class_ids: [] })
    expect(html).toContain('To do: </span>Add a title')
    expect(html).toContain('To do: </span>Assign at least one class')
    expect(html).toContain('To do: </span>1 question has no Bloom level')
    // The blocker sentence shows once, under Publish Quiz.
    expect(html.split('Give this quiz a title before publishing.').length - 1).toBe(1)
  })

  it('shows the quiz as a student meets it, and the settings at a glance', () => {
    const html = render({ time_limit_minutes: 20, attempts_allowed: 2 })
    expect(html).toContain('What a Student Sees')
    expect(html).toContain('20 min · 2 Attempts')
    expect(html).toContain('Science 9 · Newton')
    expect(html).toContain('At a Glance')
    expect(html).toMatch(/>For<\/dt><dd[^>]*>Everyone in 1 Class</)
    expect(html).toMatch(/>Bloom&#x27;s<\/dt><dd[^>]*>Levels 1–3 · No Creating</)
  })
})
