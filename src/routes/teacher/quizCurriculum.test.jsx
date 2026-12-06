/**
 * A quiz question shows the teacher-confirmed curriculum competency for the
 * objective it names (lib/topicCurriculum.js). Looked up, never stored on the
 * quiz. Synthetic fixtures only.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ quiz: null }))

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
  query: vi.fn(), serverTimestamp: vi.fn(), updateDoc: vi.fn(), where: vi.fn(),
}))
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: { id: 'T1', role: 'teacher' } }) }))
vi.mock('@/lib/roster', () => ({ fetchUsersByIds: vi.fn(async () => []) }))
vi.mock('@/hooks/useTeacherClasses', () => ({ useTeacherClasses: () => ({ data: [] }) }))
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
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/components/ui/useAsyncAction', () => ({ useAsyncAction: (fn) => [fn, false] }))
vi.mock('@/components/ui/useDialogBehavior', () => ({
  useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }),
}))

import { QuestionCard } from './quizzes.$quizId.jsx'

const REF = {
  objective: 'Count to twenty', decision: 'confirmed', reference_id: 'syn-a',
  original_text: 'Count objects up to twenty.', document_title: 'Synthetic Standards',
}
const question = (over = {}) => ({
  _key: 'k1', id: 'q1', qtype: 'mcq', text: 'How many?', points: 1, ai_generated: true,
  objective: 'Count to twenty', off_objective: false,
  options: [{ id: 'o1', text: 'Twenty', is_correct: true }], ...over,
})
const card = (q, refs) => renderToStaticMarkup(
  <QuestionCard q={q} index={0} update={() => {}} remove={() => {}} moveUp={() => {}} moveDown={() => {}} saveToBank={() => {}} curriculumRefs={refs} />,
)

describe('QuestionCard curriculum line', () => {
  it('shows the confirmed competency for the objective the question assesses', () => {
    const html = card(question(), [REF])
    expect(html).toContain('Assesses: Count to twenty')
    expect(html).toContain('Curriculum (teacher-confirmed): Count objects up to twenty. (Synthetic Standards)')
  })

  it('shows nothing when the objective has no confirmed match', () => {
    expect(card(question({ objective: 'Compare two groups' }), [REF])).not.toContain('Curriculum (teacher-confirmed)')
    expect(card(question(), [])).not.toContain('Curriculum (teacher-confirmed)')
    expect(card(question(), [{ ...REF, decision: 'rejected' }])).not.toContain('Curriculum (teacher-confirmed)')
  })

  it('a hand-written question without an objective is unchanged', () => {
    expect(card(question({ ai_generated: false, objective: '' }), [REF])).not.toContain('Curriculum')
  })
})
