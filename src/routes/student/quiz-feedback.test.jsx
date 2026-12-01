import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ data: null }))

vi.mock('react-router-dom', () => ({
  Link: ({ children, ...props }) => <a {...props}>{children}</a>,
  useParams: () => ({ attemptId: 'attempt-1' }),
}))
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: state.data, isLoading: false, isError: false }) }))
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(), query: vi.fn(), where: vi.fn() }))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'student-1' } }) }))
vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import QuizFeedback from './quiz-feedback.jsx'

describe('student attempt review workflow', () => {
  beforeEach(() => {
    state.data = {
      attempt: {
        id: 'attempt-1', student_id: 'student-1', class_id: 'class-1', quiz_id: 'quiz-1',
        score_ratio: 0.5, has_essays_pending: false,
        answers: { matching: { 0: '2 rods' }, wrong: 'not four' },
        per_question: [
          { id: 'matching', earned: 1, possible: 2, correct: false, pending: false },
          { id: 'blank', earned: 0, possible: 2, correct: false, pending: false },
          { id: 'wrong', earned: 0, possible: 2, correct: false, pending: false },
        ],
      },
      quiz: {
        id: 'quiz-1', title: 'Place Value', feedback_release: 'immediate', feedback_detail: 'rationale',
        questions: [
          { id: 'matching', qtype: 'matching', text: 'Match each block.', points: 2, matching: { lefts: ['Hundreds', 'Tens'] }, answer_key: { pairs: [{ left: 'Hundreds', right: '4 flats' }, { left: 'Tens', right: '2 rods' }] } },
          { id: 'blank', qtype: 'short_answer', text: 'Name the unit.', points: 2, answer_key: { answers: ['ones'] } },
          { id: 'wrong', qtype: 'short_answer', text: 'What is the value?', points: 2, answer_key: { answers: ['400'] }, explanation: 'A four in the hundreds place is worth 400.' },
        ],
      },
      attemptCount: 1,
      correctAnswers: {},
    }
  })

  it('renders status labels, filters, navigation and pair-by-pair answers in the actual student review', () => {
    const html = renderToStaticMarkup(<QuizFeedback />)
    expect(html).toContain('Filter review questions by status')
    expect(html).toContain('Question navigation')
    expect(html).toContain('href="#student-review-question-wrong"')
    expect(html).toContain('Partially Correct')
    expect(html).toContain('No Answer')
    expect(html).toContain('Incorrect')
    expect(html).toContain('Hundreds')
    expect(html).toContain('4 flats')
    expect(html).toMatch(/<strong[^>]*>Hundreds<\/strong><span>2 rods<\/span>/)
  })

  it('distinguishes quiz-provided explanation from static fallback and on-demand AI affordance', () => {
    const html = renderToStaticMarkup(<QuizFeedback />)
    expect(html).toContain('Quiz explanation:')
    expect(html).toContain('Review suggestion:')
    expect(html).toContain('Explain my answer')
    expect(html).not.toContain('AI explanation</strong>')
  })
})
