/**
 * Render tests for the solo teacher's Students page and its Student accounts
 * tab, with every hook hard-coded. Static markup only (the house pattern,
 * see components/AnalyticsBand.test.jsx) — there is no DOM library in this
 * repo — so these pin what the screen shows for each account shape, not what
 * a click does. The submit path is exercised against the real endpoint by
 * the backend script instead.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const state = vi.hoisted(() => ({
  profile: { id: 'T1', role: 'teacher', teaching_school_id: 'ucb', first_name: 'Maria' },
  sub: { kind: 'active', label: 'Subscribed', detail: 'Plus plan', isSolo: true, isLoading: false, locks: { quizBank: false, teacherGroups: false } },
  classes: [],
  rows: [],
}))

vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile: state.profile }) }))
vi.mock('@/hooks/useMySubscription', () => ({ useMySubscription: () => state.sub }))
vi.mock('@/hooks/useTeacherClasses', () => ({ useTeacherClasses: () => ({ data: state.classes, isLoading: false }) }))
vi.mock('@/hooks/useTeacherStudents', () => ({ useTeacherStudents: () => ({ data: { rows: state.rows, failed: [] }, isLoading: false, isError: false }) }))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/lib/api', () => ({ api: vi.fn() }))
vi.mock('@/lib/admin', () => ({ resetPassword: vi.fn(), setAccountDisabled: vi.fn() }))
vi.mock('@/lib/roster', () => ({ fetchUsersByIds: vi.fn(async () => []), parseCsv: vi.fn() }))
vi.mock('@/lib/xlsx', () => ({ downloadXlsx: vi.fn(), readXlsxRows: vi.fn() }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import StudentAccounts, { AccountRow, AddStudentModal, BulkCreate, signInConfirm, resetCopy, rowProblem, rowLogin, REQUIRED } from './StudentAccounts.jsx'
import StudentsPage from './students.jsx'
import { SubscriptionChip, SubscriptionBox } from '@/components/SubscriptionBadge.jsx'

const HS = { id: 'c-hs', education_level: 'High School', grade_level: 'Grade 10', section: 'Rizal', subject_code: 'MATH10', student_ids: ['s1'] }
const COLLEGE = { id: 'c-col', education_level: 'College', grade_level: '2nd', section: 'BSIT-2A', subject_code: 'IT201', student_ids: [] }

function render(el) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{el}</MemoryRouter>
    </QueryClientProvider>,
  )
}

/* T-136 (triplecookiemonster-184): the always-open create form is gone --
   one Add Student button opens a modal offering Bulk | Individual, matching
   T-119's control. The card's two forms (ManualCreate via the Individual
   tab, BulkCreate via the Bulk tab) are unchanged underneath, so they are
   pinned directly through AddStudentModal rather than through a click the
   static-markup harness cannot simulate. */
describe('Student accounts tab', () => {
  it('shows only the Add Student button and the search bar -- no inline form, no second action', () => {
    state.classes = [HS]
    const html = render(<StudentAccounts classes={[HS]} rows={[]} />)
    expect(html).toContain('Add Student')
    expect(html).toContain('Search by name or login')
    expect(html).not.toContain('Into Class')
    expect(html).not.toContain('Download template')
    expect(html).not.toContain('Create accounts from a file')
    // Only one button renders at the top level -- the trigger, not a form.
    expect((html.match(/<button/g) ?? []).length).toBe(1)
  })

  it('with no accounts yet, points at the Add Student button instead of a form that is no longer there', () => {
    const html = render(<StudentAccounts classes={[HS]} rows={[]} />)
    expect(html).toContain('No student accounts yet')
    expect(html).toContain('click Add Student above')
    expect(html).not.toContain('with the form above')
  })

  it("Add Student's modal offers Bulk | Individual, defaulting to Individual, and derives the level from a school class", () => {
    const html = render(<AddStudentModal classes={[HS]} prefix="ucb" onClose={() => {}} onDone={() => {}} />)
    expect(html).toContain('Add Student')
    expect(html).toContain('>Bulk<')
    expect(html).toContain('>Individual<')
    expect(html).toContain('Into Class')
    expect(html).toContain('MATH10 · Rizal')
    expect(html).toContain('High School · Grade 10 · Rizal')
    // One identifier for every level (2026-12-09): no LRN field, even for K-12.
    expect(html).toContain('the login comes from the Student ID Number')
    expect(html).toContain('>Student ID Number<')
    expect(html).not.toContain('>LRN<')
    expect(html).not.toContain('Student Number<')
    expect(html).toContain('Add Student')
    // the pattern line, before any digits are typed
    expect(html).toContain('ucb-&lt;last 6 digits of their Student ID Number&gt;')
    expect(html).not.toContain('Level') // no level dropdown: the class decides
    // Download template and the file path live in Bulk now, not here.
    expect(html).not.toContain('Download template')
  })

  it('a College class asks for the same one Student ID Number field', () => {
    const html = render(<AddStudentModal classes={[COLLEGE]} prefix="ucb" onClose={() => {}} onDone={() => {}} />)
    expect(html).toContain('College · 2nd · BSIT-2A')
    expect(html).toContain('the login comes from the Student ID Number')
    expect(html).toContain('>Student ID Number<')
    expect(html).not.toContain('>LRN<')
    expect(html).toContain('ucb-&lt;last 6 digits of their Student ID Number&gt;')
  })

  it('the upload uses the same identifier: student_number, no LRN, at every level', () => {
    const src = readFileSync(fileURLToPath(new URL('./StudentAccounts.jsx', import.meta.url)), 'utf8')
    const template = src.match(/const TEMPLATE_COLUMNS = \[([^\]]*)\]/)[1]
    expect(template).toContain("'student_number'")
    expect(template).not.toContain('lrn')
    const row = { first_name: 'Ana', last_name: 'Cruz', student_number: '2024-123456', birthdate: '2010-03-14' }
    // K-12 no longer needs an LRN; the login comes from the Student ID Number.
    expect(rowProblem(row, 'ucb', 'k12')).toBe('')
    expect(rowLogin(row, 'ucb', 'k12')).toBe('ucb-123456')
    expect(rowLogin(row, 'ucb', 'college')).toBe('ucb-123456')
    // A stray LRN never becomes the login.
    expect(rowLogin({ ...row, lrn: '136428299999' }, 'ucb', 'k12')).toBe('ucb-123456')
    expect(rowProblem({ ...row, student_number: '12' }, 'ucb', 'k12')).toMatch(/Student ID Number needs 6\+ digits/)
    expect(rowProblem({ ...row, student_number: '' }, 'ucb', 'k12')).toMatch(/missing Student ID Number/)
  })

  it('with no class yet the Individual form stays on screen and points to My Classes', () => {
    const html = render(<AddStudentModal classes={[]} prefix="ucb" onClose={() => {}} onDone={() => {}} />)
    expect(html).toContain('No class yet')
    expect(html).toContain('href="/teacher/classes"')
    expect(html).toContain('Add Student')
    expect(html).toContain('First Name')
  })

  it('without a school prefix the email becomes the login', () => {
    const html = render(<AddStudentModal classes={[HS]} prefix="" onClose={() => {}} onDone={() => {}} />)
    expect(html).toContain('becomes their login')
    expect(html).toContain('No school abbreviation is on your account')
  })

  it('counts nothing on the card any more -- the account total moved off the removed header', () => {
    const rows = [{ studentId: 's1', classId: 'c-hs' }, { studentId: 's1', classId: 'c-col' }, { studentId: 's2', classId: 'c-hs' }]
    const html = render(<StudentAccounts classes={[HS, COLLEGE]} rows={rows} />)
    expect(html).toContain('Loading accounts')
    expect(html).not.toContain('accounts</span>')
  })
})

/* T-48: Deactivate is the whole-account switch, and the row has to say so.
   A tester read the old confirm ("hidden from your rosters") as "this class
   goes away" and was surprised the student could not sign in anywhere. */
describe('Deactivate / Reactivate on an account row', () => {
  const skittle = { id: 's9', first_name: 'Skittle', last_name: 'Reyes', login_id: 'slcsflu-231525' }
  const renderRow = (user) => render(<table><tbody><AccountRow user={user} classes={[HS]} onChanged={() => {}} /></tbody></table>)

  it('an active account shows "active" and offers Deactivate', () => {
    const html = renderRow({ ...skittle, status: 'active' })
    expect(html).toContain('>active<')
    expect(html).toContain('Deactivate')
    expect(html).not.toContain('inactive')
  })

  it('a deactivated account reads "sign-in off", never "inactive", and offers Reactivate', () => {
    const html = renderRow({ ...skittle, status: 'inactive' })
    expect(html).toContain('>sign-in off<')
    expect(html).not.toContain('>inactive<')
    expect(html).toContain('Reactivate')
  })

  it('the Deactivate confirm names the consequence and the per-class alternative', () => {
    const spec = signInConfirm.off('Skittle Reyes')
    expect(spec.message).toMatch(/stops Skittle Reyes signing in to ActivKlass at all/)
    expect(spec.message).toMatch(/stay on your rosters/)
    expect(spec.message).toMatch(/remove them from that class's roster/)
    expect(spec.message).not.toMatch(/hidden from your rosters/)
    expect(spec.tone).toBe('danger')
  })

  it('the Reactivate confirm says they can sign in again', () => {
    const spec = signInConfirm.on('Skittle Reyes')
    expect(spec.message).toMatch(/Skittle Reyes can sign in again/)
    expect(spec.confirmLabel).toBe('Turn Sign-In On')
  })
})

/* T-46: a teacher-set password is a starting password again (the endpoint
   stamps is_temp_password on every reset), and the teacher has to hear that
   before handing it over -- "should change it" read as optional. */
describe('Reset password copy', () => {
  it('the dialog says the student will be asked to choose a new password, not that they should', () => {
    const msg = resetCopy.prompt('slcsflu-231525')
    expect(msg).toContain('replaces the password for slcsflu-231525 immediately')
    expect(msg).toMatch(/will be asked to choose a new password the next time they sign in/)
    expect(msg).not.toMatch(/should change/)
  })

  it('the toast repeats it after the reset', () => {
    const msg = resetCopy.done('slcsflu-231525')
    expect(msg).toContain('Password set for slcsflu-231525')
    expect(msg).toContain('nothing is emailed')
    expect(msg).toMatch(/pick their own the next time they sign in/)
  })
})

/* Verification pass 15 (T-46): the two sentences above are what the dialog and
   the toast actually show only while the screen reaches for resetCopy. An old
   string inlined back into promptDialog would pass the two tests above and
   put "should change" in front of a teacher again. */
describe('Reset password copy is what the screen shows (T-46)', () => {
  const src = readFileSync(fileURLToPath(new URL('./StudentAccounts.jsx', import.meta.url)), 'utf8')

  it('the dialog message and the success toast both come from resetCopy', () => {
    expect(src).toMatch(/message:\s*resetCopy\.prompt\(/)
    expect(src).toMatch(/toast\.success\(resetCopy\.done\(/)
  })

  it('the old optional-sounding sentence is nowhere in the screen', () => {
    expect(src).not.toMatch(/should change it after signing in/)
  })
})

/* T-55: the file picker is a button bound to a hidden input, not the
   browser's bare "Choose File  No file chosen" text. */
describe('Create accounts from a file', () => {
  it('shows a Choose a file… button whose label opens the (still real) file input', () => {
    const html = render(<BulkCreate classes={[HS]} prefix="ucb" onDone={() => {}} />)
    expect(html).toContain('Choose a file…')
    expect(html).toContain('for="student-accounts-file"')
    expect(html).toMatch(/<input[^>]*id="student-accounts-file"[^>]*type="file"[^>]*accept=".csv,.xlsx"/)
    expect(html).toMatch(/<input[^>]*class="peer sr-only"/)
    expect(html).toContain('No file chosen')
    expect(html).toContain('Create accounts')
    // T-136 (triplecookiemonster-184): Download template moved into the
    // bulk branch, beside the file it's meant to be filled out and reuploaded as.
    expect(html).toContain('Download template')
  })
})

describe('Birthdate is required to create a student (T-50)', () => {
  /* The guardian-access gate on the student's profile reads the birthdate
     and the student cannot set it themselves, so every creation path asks
     for it and says why. The endpoint refuses the row too (smoke_classes.py). */
  const row = { first_name: 'Ana', last_name: 'Cruz', student_number: '24231525', birthdate: '2008-03-14' }

  it('the Add-one form says under Birthdate what it is needed for', () => {
    state.classes = [HS]
    const html = render(<AddStudentModal classes={[HS]} prefix="ucb" onClose={() => {}} onDone={() => {}} />)
    expect(html).toContain('Needed before the student can set up guardian access.')
  })
  it('a file must carry the birthdate column, and the Columns line says so', () => {
    expect(REQUIRED).toContain('birthdate')
    const html = render(<BulkCreate classes={[HS]} prefix="ucb" onDone={() => {}} />)
    expect(html).toMatch(/first_name, last_name, student_number, birthdate/)
    expect(html).toContain('needed for guardian access')
  })
  it('a row without a birthdate is not ready; one with a bad or future date is told why', () => {
    expect(rowProblem(row, 'ucb')).toBe('')
    expect(rowProblem({ ...row, birthdate: '' }, 'ucb')).toMatch(/missing birthdate/)
    expect(rowProblem({ ...row, birthdate: undefined }, 'ucb')).toMatch(/missing birthdate/)
    expect(rowProblem({ ...row, birthdate: '14/03/2008' }, 'ucb')).toMatch(/YYYY-MM-DD/)
    expect(rowProblem({ ...row, birthdate: '2999-01-01' }, 'ucb')).toMatch(/future/)
  })
  it('an account made before the rule shows a "no birthdate" pill that points at its class', () => {
    const user = { id: 's1', first_name: 'Ana', last_name: 'Cruz', login_id: 'ucb-231525', status: 'active' }
    const without = render(<table><tbody><AccountRow user={user} classes={[HS]} onChanged={() => {}} /></tbody></table>)
    expect(without).toContain('no birthdate')
    expect(without).toContain('/teacher/classes/c-hs')
    const withOne = render(<table><tbody><AccountRow user={{ ...user, birthdate: '2008-03-14' }} classes={[HS]} onChanged={() => {}} /></tbody></table>)
    expect(withOne).not.toContain('no birthdate')
  })
})

describe('Students page', () => {
  // T-136: 182 shortens the Directory subtitle, 183 shortens the Accounts
  // tab label, 186 shortens the per-class footnote.
  it('a solo subscriber gets the Directory / Accounts tabs, on the Directory first', () => {
    state.classes = [HS]
    state.rows = [{ studentId: 's1', classId: 'c-hs', firstName: 'Juan', lastName: 'Dela Cruz', classLabel: 'MATH10 · Rizal', configured: false }]
    state.sub = { ...state.sub, isSolo: true }
    const html = render(<StudentsPage />)
    expect(html).toContain('Directory')
    expect(html).toContain('Accounts')
    expect(html).toContain('Dela Cruz, Juan')
    expect(html).toContain('Create and manage student accounts.')
    // T-148 (andecobs-213): plain-English pass, no bands, nothing longer.
    expect(html).toContain('A student in multiple classes appears once per class, each with its own grade and risk.')
  })

  it('a school-issued teacher sees no tabs at all', () => {
    state.sub = { ...state.sub, kind: 'school', isSolo: false }
    const html = render(<StudentsPage />)
    expect(html).not.toContain('>Accounts<')
    expect(html).toContain('Dela Cruz, Juan')
    state.sub = { ...state.sub, kind: 'active', isSolo: true }
  })

  it('with no classes a solo teacher still gets the tabs and the empty state', () => {
    state.classes = []
    const html = render(<StudentsPage />)
    expect(html).toContain('>Accounts<')
    expect(html).toContain('No Classes Yet')
  })

  /* T-147 (andecobs-211, andecobs-212): "Students" -> "List of Students".
     The <h1> sits outside the tab === 'accounts' ternary (only the subtitle
     <p> below it branches on tab), so it reads the same over both tabs --
     checked here on the solo (tabs present) and school-issued (no tabs)
     renders, rather than needing to click into the Accounts tab itself. */
  it('the heading reads "List of Students", identically with and without the Accounts tab', () => {
    state.classes = [HS]
    const withTabs = render(<StudentsPage />)
    expect(withTabs).toContain('List of Students')
    expect(withTabs).not.toContain('>Students<')

    state.sub = { ...state.sub, kind: 'school', isSolo: false }
    const withoutTabs = render(<StudentsPage />)
    expect(withoutTabs).toContain('List of Students')
    state.sub = { ...state.sub, kind: 'active', isSolo: true }
  })

  /* T-147: the placeholder promises nothing specific ("Search"), so it can't
     mislead -- the search still matches first name, last name AND lrn
     (students.jsx:116-122, untouched by this ticket). The static-markup
     harness can't simulate typing into the box, so the haystack itself is
     pinned by reading the source, the same way the reset-password copy test
     above pins its strings against the live file rather than a click. */
  it('the search box just says "Search", and still matches name and LRN under the hood', () => {
    const html = render(<StudentsPage />)
    expect(html).toContain('placeholder="Search"')
    expect(html).not.toContain('Search name or LRN')
    expect(html).not.toContain('Search ID Number')

    const src = readFileSync(fileURLToPath(new URL('./students.jsx', import.meta.url)), 'utf8')
    expect(src).toMatch(/\$\{r\.firstName\} \$\{r\.lastName\} \$\{r\.lrn \?\? ''\}/)
  })

  /* T-251: the synthetic-data caution sits by the risk labels and uses the
     same short wording as the Performance risk panel. */
  it('the risk caution is plain, consistent, and free of model-training jargon', () => {
    state.rows = [{
      studentId: 's1', classId: 'c-hs', firstName: 'Juan', lastName: 'Dela Cruz', classLabel: 'MATH10 · Rizal',
      configured: false, riskTraining: { real_data: false },
    }]
    const html = render(<StudentsPage />)
    expect(html).toContain('Risk is an early guide only. Use it as a reminder')
    expect(html).toContain('Use it as a reminder to check on the student, not as a final result.')
    expect(html).not.toContain('trajectories')
    expect(html).not.toContain('ActivKlass history')
    state.rows = [{ studentId: 's1', classId: 'c-hs', firstName: 'Juan', lastName: 'Dela Cruz', classLabel: 'MATH10 · Rizal', configured: false }]
  })
})

describe('Subscription indicator', () => {
  const show = (sub) => { state.sub = { ...state.sub, ...sub }; return render(<><SubscriptionChip /><SubscriptionBox /></>) }

  it('paid solo teacher: Subscribed / Plus plan, linking to the Account page', () => {
    const html = show({ kind: 'active', label: 'Subscribed', detail: 'Plus plan', isLoading: false })
    expect(html).toContain('Subscribed')
    expect(html).toContain('Plus plan')
    expect(html).toContain('href="/teacher/account"')
  })

  it('trial: the chip counts the days', () => {
    const html = show({ kind: 'trial', label: 'Free trial', detail: '12 days left' })
    expect(html).toContain('Trial · 12 days left')
    expect(html).toContain('Free trial')
  })

  it('school-issued: the institution subscription, with the school named', () => {
    const html = show({ kind: 'school', label: 'Institution subscription', detail: 'San Nicolas High School' })
    expect(html).toContain('Institution subscription')
    expect(html).toContain('San Nicolas High School')
  })

  it('no record, or still loading: nothing at all', () => {
    expect(show({ kind: 'none', label: 'No subscription', detail: 'Individual account' })).toBe('')
    expect(show({ kind: 'active', isLoading: true })).toBe('')
  })
})
