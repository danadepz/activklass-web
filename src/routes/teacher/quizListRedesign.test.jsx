/**
 * The Quizzes list after the 2026-12-12 redesign: each card shows its
 * submissions, average and essays waiting, tags a quiz given to specific
 * students, and the page counts what needs attention. Rendered to static
 * markup with the data hooks stubbed, the way quizzes.test.jsx does it.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = { quizzes: [], classes: [], attempts: undefined }

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }) => (queryKey[0] === 'fs-quiz-list-attempts'
    ? { data: state.attempts }
    : { data: undefined, isLoading: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('react-router-dom', () => ({
  Link: ({ children }) => children,
  useNavigate: () => () => {},
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(), query: vi.fn(), where: vi.fn(),
  serverTimestamp: vi.fn(), setDoc: vi.fn(), deleteDoc: vi.fn(),
}))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'T1', role: 'teacher' } }) }))
vi.mock('@/hooks/useQuizzes', () => ({
  quizzesKey: () => ['fs-quizzes'],
  useQuizzes: () => ({ data: state.quizzes, isLoading: false, refetch: vi.fn() }),
}))
vi.mock('@/hooks/useTeacherClasses', () => ({ useTeacherClasses: () => ({ data: state.classes }) }))
vi.mock('@/hooks/useSyllabi', () => ({ useSyllabi: () => ({ data: [] }) }))
vi.mock('@/hooks/useMySubscription', () => ({ useMySubscription: () => ({ locks: {} }) }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true) }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ui/useDialogBehavior', () => ({ useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }) }))
vi.mock('@/lib/ai', () => ({ draftToQuestions: vi.fn(), generateQuiz: vi.fn(), QUIZ_TYPES: [] }))

import QuizzesIndexPage, { QuizCard } from './quizzes.jsx'

const NOW = new Date(2026, 11, 12, 10, 0)
const render = () => renderToStaticMarkup(<QuizzesIndexPage />)
const card = (q, progress) => renderToStaticMarkup(<QuizCard quiz={q} classes={state.classes} onDelete={() => {}} progress={progress} />)
const quiz = (over = {}) => ({
  id: 'q1', title: 'Quadratics', status: 'published', class_ids: ['A'],
  opens_at: '2026-12-10T08:00', closes_at: '2026-12-13T17:00', ...over,
})
const att = (student_id, over = {}) => ({
  quiz_id: 'q1', class_id: 'A', student_id, status: 'graded', attempt_number: 1, total_score: 8, total_possible: 10, ...over,
})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  state.classes = [{ id: 'A', section: 'Block A', subject: 'Mathematics 10', student_ids: ['s1', 's2', 's3', 's4'] }]
  state.quizzes = [quiz()]
  state.attempts = [att('s1'), att('s2', { total_score: 6 }), att('s3', { status: 'submitted', total_score: 2 })]
})

describe('quiz card progress', () => {
  it('shows submitted of expected and attempts to mark while it is open', () => {
    const html = render()
    expect(html).toMatch(/>Submitted<[\s\S]*?>3 of 4</)
    expect(html).toContain('3 of 4 students submitted')
    expect(html).toContain('1 to Mark')
  })

  it('shows the class average once it is over', () => {
    const html = card(quiz({ status: 'closed' }), { expected: 4, submitted: 3, toMark: 1, average: 70 })
    expect(html).toMatch(/>Class Average<[\s\S]*?>70%</)
    expect(html).not.toContain('Submitted')
  })

  it('shows how ready a draft is, and when it opens if it is scheduled', () => {
    const draft = card(quiz({ status: 'draft', title: '', questions: [{ points: 1 }] }))
    // Questions, points and a class are there; the title is not.
    expect(draft).toMatch(/>Ready to Publish<[\s\S]*?>3 of 4</)
    expect(draft).toContain('>Continue<')
    expect(draft).toContain('>Delete<')
    const soon = card(quiz({ opens_at: '2026-12-14T10:00', closes_at: '2026-12-20T17:00' }))
    expect(soon).toMatch(/>Opens In<[\s\S]*?>2 days</)
    expect(soon).toContain('>Opens Soon<')
  })

  it('says it is loading rather than showing zeros before the attempts arrive', () => {
    state.attempts = undefined
    const html = render()
    expect(html).toContain('Loading progress…')
    expect(html).not.toMatch(/>0 of 4</)
  })

  it('never shows progress on a draft', () => {
    state.quizzes = [quiz({ status: 'draft' })]
    const html = renderToStaticMarkup(<QuizzesIndexPage />)
    expect(html).not.toContain('Submitted')
  })
})

describe('quiz card tags', () => {
  it('says how many students a quiz given to specific students is for', () => {
    state.quizzes = [quiz({ assigned_to: ['s1', 's2'] })]
    const html = render()
    expect(html).toContain('2 Students Only')
    expect(html).toMatch(/>Submitted<[\s\S]*?>2 of 2</)
  })

  it('a whole-class quiz carries no such tag', () => {
    expect(render()).not.toMatch(/Students? Only/)
  })
})

describe('page counts', () => {
  it('counts open, closing within 48 hours, attempts to mark and drafts', () => {
    state.quizzes = [quiz(), quiz({ id: 'q2', closes_at: '2026-12-30T17:00' }), quiz({ id: 'q3', status: 'draft' })]
    const html = render()
    const tile = (label) => html.match(new RegExp(`>${label}</div><div[^>]*>([^<]*)</div>`))?.[1]
    expect(tile('Open Now')).toBe('2')
    expect(tile('Closing in 48 Hours')).toBe('1')
    expect(tile('Essays to Mark')).toBe('1')
    expect(tile('Drafts')).toBe('1')
  })

  it('shows a dash for Essays to Mark until attempts have loaded', () => {
    state.attempts = undefined
    const html = render()
    expect(html.match(/>Essays to Mark<\/div><div[^>]*>([^<]*)<\/div>/)?.[1]).toBe('—')
  })
})
