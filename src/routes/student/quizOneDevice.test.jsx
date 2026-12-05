/**
 * Quiz taking (tester report):
 *   - a show/hide toggle on the quiz password;
 *   - one device per sitting: an attempt opened on the phone is finished on
 *     the phone, and the web turns the student away instead of resuming it.
 * Rules side: quizAttemptMetadataRules.test.js (the device is frozen once set).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ data: undefined }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 's1', role: 'student' } }) }))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/lib/api', () => ({ api: vi.fn() }))
vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(), arrayUnion: vi.fn(), collection: vi.fn(), deleteField: vi.fn(), doc: vi.fn(),
  getDoc: vi.fn(), getDocs: vi.fn(async () => ({ docs: [] })), increment: vi.fn(),
  onSnapshot: vi.fn(() => () => {}), query: vi.fn(), serverTimestamp: vi.fn(), updateDoc: vi.fn(), where: vi.fn(),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: state.data, isLoading: !state.data, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))

const { default: QuizPlayer, StartCard } = await import('./quiz-player.jsx')
const { getDeviceId } = await import('@/lib/deviceId')

const quiz = (extra = {}) => ({
  id: 'quiz-1', title: 'Midterm', status: 'published', class_ids: ['c1'], attempts_allowed: 1,
  questions: [{ id: 'q1', qtype: 'true_false', text: 'First?' }], ...extra,
})
const openAttempt = (extra = {}) => ({
  id: 'att-1', quiz_id: 'quiz-1', student_id: 's1', class_id: 'c1', status: 'in_progress',
  attempt_number: 1, question_ids: ['q1'], ...extra,
})
const player = () => renderToStaticMarkup(
  <MemoryRouter initialEntries={['/student/classes/c1/quizzes/quiz-1']}>
    <Routes><Route path="/student/classes/:classId/quizzes/:quizId" element={<QuizPlayer />} /></Routes>
  </MemoryRouter>,
)

beforeEach(() => { state.data = undefined })

describe('quiz password visibility', () => {
  it('starts hidden, with a Show password control beside it', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter><StartCard quiz={quiz({ password_required: true })} attempts={[]} classId="c1" onStarted={() => {}} /></MemoryRouter>,
    )
    expect(html).toMatch(/type="password"/)
    expect(html).toMatch(/aria-label="Show password"/)
  })
})

describe('one device per sitting', () => {
  it('turns the web away from an attempt opened on the phone', () => {
    state.data = { quiz: quiz(), attempts: [openAttempt({ device_id: 'm-phone', device_kind: 'mobile' })] }
    const html = player()
    expect(html).toMatch(/Open on Another Device/)
    expect(html).toMatch(/the ActivKlass app on your phone/)
    expect(html).not.toMatch(/First\?/)
  })

  it('lets this browser continue the attempt it opened', () => {
    state.data = { quiz: quiz(), attempts: [openAttempt({ device_id: getDeviceId(), device_kind: 'web' })] }
    expect(player()).not.toMatch(/Open on Another Device/)
  })

  it('an attempt from before devices were recorded is not blocked', () => {
    state.data = { quiz: quiz(), attempts: [openAttempt()] }
    expect(player()).not.toMatch(/Open on Another Device/)
  })

  it('this browser keeps one id between visits', () => {
    expect(getDeviceId()).toBe(getDeviceId())
    expect(getDeviceId()).toMatch(/^w-[0-9a-f]{24}$/)
  })
})
