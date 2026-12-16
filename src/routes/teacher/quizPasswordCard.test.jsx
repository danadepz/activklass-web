/**
 * T-259: the teacher's Quiz password card. It shows whether protection is on
 * from the quiz document, and it is the only place the password appears -- it
 * is fetched from the server when the teacher opens the card, never read from
 * the quiz document a student can also read.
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
vi.mock('@/lib/api', () => ({ api: vi.fn(async () => ({})) }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), deleteDoc: vi.fn(), doc: vi.fn(), getDoc: vi.fn(), getDocs: vi.fn(),
  onSnapshot: vi.fn(), query: vi.fn(), serverTimestamp: vi.fn(), updateDoc: vi.fn(), where: vi.fn(),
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
  removeQuizFromAllRecords: vi.fn(),
  useAutoPostScores: () => ({ status: 'idle', written: 0, skipped: [] }),
}))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true) }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/ui/useAsyncAction', () => ({ useAsyncAction: (fn) => [fn, false] }))
vi.mock('@/components/ui/useDialogBehavior', () => ({
  useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }),
}))


import QuizBuilderPage, { QuizPasswordCard } from './quizzes.$quizId.jsx'
import { PasswordDisplay, QuizPasswordBody } from './QuizPasswordCard.jsx'
import { settingsForm, settingsProblems } from '@/lib/quizPassword'

const QUIZ = { id: 'q1', title: 'Respiratory Quiz', status: 'published', class_ids: ['c1'], questions: [], _keyLoaded: true }

describe('Quiz password card (T-259)', () => {
  it('is on the quiz page, closed until the teacher opens it', () => {
    state.quiz = QUIZ
    const html = renderToStaticMarkup(<QuizBuilderPage />)
    expect(html).toContain('Quiz Password')
    // 2026-12-12 mockup: a chevron opens it (was a "Manage" button).
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Show Password Settings"/)
  })
  it('reads ON or OFF from the quiz document', () => {
    expect(renderToStaticMarkup(<QuizPasswordCard quiz={{ ...QUIZ, password_required: true }} refetch={() => {}} />)).toContain('>ON<')
    expect(renderToStaticMarkup(<QuizPasswordCard quiz={QUIZ} refetch={() => {}} />)).toContain('>OFF<')
  })
  it('says what ON and OFF mean for a student before it is opened (2026-12-12)', () => {
    expect(renderToStaticMarkup(<QuizPasswordCard quiz={{ ...QUIZ, password_required: true }} refetch={() => {}} />)).toContain('Students type it once before they start.')
    const off = renderToStaticMarkup(<QuizPasswordCard quiz={QUIZ} refetch={() => {}} />)
    expect(off).toContain('Anyone assigned can start without a password.')
    // Closed, it shows nothing it would have to fetch: no field, no password.
    expect(off).not.toContain('aria-label="Quiz password"')
  })
  it('a draft quiz has it too (set the password before publishing)', () => {
    state.quiz = { ...QUIZ, status: 'draft' }
    expect(renderToStaticMarkup(<QuizBuilderPage />)).toContain('Quiz Password')
  })
})

describe('Quiz Password card, built to the mockup (2026-12-12)', () => {
  const NOW = new Date('2026-12-12T10:00:00Z').getTime()
  const at = (minutes) => new Date(NOW - minutes * 60000).toISOString()
  const CLASSES = [{ id: 'c1', section: '7-A', subject: 'Science' }, { id: 'c2', section: '7-B', subject: 'Science' }]
  const SAVED = {
    required: true, password: 'Mango42', every_attempt: false, per_class: false, class_passwords: {},
    expire_minutes: null, expires_at: null,
    log: [
      { student_id: 's1', class_id: 'c1', ok: false, at: at(9) },
      { student_id: 's1', class_id: 'c1', ok: true, at: at(8) },
      { student_id: 's2', class_id: 'c2', ok: false, at: at(3) },
    ],
  }
  const classLabel = (id) => { const c = CLASSES.find((x) => x.id === id); return `${c.section} · ${c.subject}` }
  const body = (saved = SAVED, formChanges = {}, extra = {}) => {
    const form = { ...settingsForm(saved), ...formChanges }
    const problems = settingsProblems(form, { saved, required: saved.required, classIds: ['c1', 'c2'] })
    return renderToStaticMarkup(
      <QuizPasswordBody
        saved={saved} form={form} setForm={() => {}} problems={problems} classIds={['c1', 'c2']}
        classLabel={classLabel} names={{ s1: 'Ana Cruz', s2: 'Ben Reyes' }} loadedAt={NOW}
        canDisplay {...extra}
      />,
    )
  }

  it('the header shows the status pill and an ON/OFF switch', () => {
    const on = renderToStaticMarkup(<QuizPasswordCard quiz={{ ...QUIZ, password_required: true }} refetch={() => {}} />)
    expect(on).toMatch(/data-testid="password-status"[^>]*>Active</)
    expect(on).toMatch(/role="switch" aria-checked="true"/)
    const off = renderToStaticMarkup(<QuizPasswordCard quiz={QUIZ} refetch={() => {}} />)
    expect(off).toMatch(/data-testid="password-status"[^>]*>Off</)
    expect(off).toMatch(/role="switch" aria-checked="false"/)
  })
  it('the header says when a password is asked on every attempt, or per class', () => {
    expect(renderToStaticMarkup(<QuizPasswordCard quiz={{ ...QUIZ, password_required: true, password_every_attempt: true }} refetch={() => {}} />))
      .toContain('Students type it before every attempt.')
    expect(renderToStaticMarkup(<QuizPasswordCard quiz={{ ...QUIZ, password_required: true, password_per_class: true }} refetch={() => {}} />))
      .toContain('Each class has its own password.')
  })
  it('opened: the password with Copy, Generate New and Display Fullscreen', () => {
    const html = body()
    expect(html).toContain('aria-label="Quiz password"')
    expect(html).toContain('value="Mango42"')
    expect(html).toMatch(/type="password"/)
    for (const label of ['Copy', 'Generate New', 'Display Fullscreen']) expect(html).toContain(label)
  })
  it('the three settings, in Security & Class Settings', () => {
    const html = body()
    expect(html).toContain('Security &amp; Class Settings')
    expect(html).toContain('Require Password for Every Attempt')
    expect(html).toContain('Set a Unique Password per Class Section')
    expect(html).toContain('Auto-Expire Password After')
    // Expiry off: the minutes select is disabled and reads Never.
    expect(html).toMatch(/<select[^>]*aria-label="Close password entry after"[^>]*disabled=""/)
    expect(html).toMatch(/<option value="never" selected="">Never<\/option>/)
  })
  it('per class: one password row per assigned class; one without its own uses the shared password', () => {
    // Review of #54/#81: a class assigned later has no password of its own and
    // enters with the shared one, so the card says so instead of blocking Save.
    const html = body({ ...SAVED, per_class: true, class_passwords: { c1: 'AlphaA1' } })
    expect(html).toContain('Class Passwords')
    expect(html).toContain('aria-label="Password for 7-A · Science"')
    expect(html).toMatch(/aria-label="Password for 7-B · Science"[^>]*placeholder="Uses the shared password"/)
    expect(html).toContain('Shared Password')
    expect(html).toContain('aria-label="Quiz password"')
    expect(html).not.toContain('This class needs a password')
  })
  it('per class with no shared password: a class without its own is named', () => {
    const html = body({ ...SAVED, password: null, per_class: true, class_passwords: { c1: 'AlphaA1' } })
    expect(html).toContain('This class needs a password, or set a shared one.')
  })
  it('a running clock says when entry closes; a passed one says it closed', () => {
    const open = body({ ...SAVED, expire_minutes: 30, expires_at: new Date(NOW + 20 * 60000).toISOString() })
    expect(open).toMatch(/Entry closes [^<]+\./)
    expect(open).toContain('Restart Clock')
    const closed = body({ ...SAVED, expire_minutes: 30, expires_at: new Date(NOW - 60000).toISOString() })
    expect(closed).toMatch(/Entry closed [^<]+\./)
  })
  it('Access Tracking: unlocked and failed counts, one card per student, and the full log', () => {
    const html = body()
    expect(html).toMatch(/<strong[^>]*>1<\/strong> unlocked · <strong[^>]*>2<\/strong> failed attempts/)
    expect(html.match(/data-testid="access-entry"/g)).toHaveLength(2)
    expect(html).toContain('Ana Cruz')
    expect(html).toMatch(/>Unlocked</)
    expect(html).toMatch(/>Failed</)
    expect(html).toContain('View Full Log (3)')
  })
  it('the footer: Save and Cancel wait for a change; Display to Class needs a saved password', () => {
    const clean = body()
    expect(clean).toMatch(/<button[^>]*disabled=""[^>]*>Cancel Changes<\/button>/)
    expect(clean).toMatch(/<button[^>]*disabled=""[^>]*>Save Password Settings<\/button>/)
    expect(clean).not.toMatch(/<button[^>]*disabled=""[^>]*>Display to Class<\/button>/)
    const changed = body(SAVED, { every_attempt: true }, { dirty: true })
    expect(changed).not.toMatch(/<button[^>]*disabled=""[^>]*>Save Password Settings<\/button>/)
    // A change the server would refuse keeps Save off.
    const bad = body(SAVED, { password: 'ab' }, { dirty: true })
    expect(bad).toMatch(/<button[^>]*disabled=""[^>]*>Save Password Settings<\/button>/)
    expect(bad).toContain('A quiz password needs 4 to 64 characters.')
    expect(body({ ...SAVED, password: null }, {}, { canDisplay: false })).toMatch(/<button[^>]*disabled=""[^>]*>Display to Class<\/button>/)
  })
  it('Display to Class shows the saved password large, or each class with its own', () => {
    const one = renderToStaticMarkup(<PasswordDisplay title="Midterm" entries={[{ label: null, password: 'Mango42' }]} onClose={() => {}} />)
    expect(one).toContain('Mango42')
    expect(one).toContain('aria-label="Close"')
    const each = renderToStaticMarkup(<PasswordDisplay title="Midterm" entries={[{ label: '7-A · Science', password: 'AlphaA1' }, { label: '7-B · Science', password: 'BetaB22' }]} onClose={() => {}} />)
    expect(each).toContain('7-A · Science')
    expect(each).toContain('BetaB22')
  })
})
