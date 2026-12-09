/**
 * T-161 (maykel_64440-236): Bulk Upload Roster modal enhancements.
 *
 * Requirements:
 * 1. Title names the target class ("Bulk upload roster to <class>").
 * 2. Account notice placed at the top (above instructions) with visible treatment,
 *    keeping both school-issued and solo teacher branches.
 * 3. Column instructions formatted as a Column / Required / Notes table.
 * 4. Example table captioned "Example" and paired with a "Download Excel template"
 *    action (was "Download CSV template" until 2026-12-05, when the upload
 *    became one Student Number/LRN column and took .xlsx; CSV is still accepted).
 * 5. The template is the same column as the example table.
 * 6. Preview includes counts for matched, not found, AND duplicates
 *    (distinguishing already-enrolled vs duplicate-in-file).
 * 7. Header includes a reachable close button (X).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({ preview: null, seeded: false }))

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    useState: (init) => {
      if (init === null && state.preview && !state.seeded) {
        state.seeded = true
        return real.useState(state.preview)
      }
      return real.useState(init)
    },
  }
})

let profile = { id: 'T1', role: 'teacher', subscription_status: 'active' }
vi.mock('@/context/useAuth', () => ({ useAuth: () => ({ profile, school: null }) }))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), updateDoc: vi.fn() }))
vi.mock('@/lib/roster', async (importOriginal) => ({
  ...(await importOriginal()),
  findStudentsByNumber: vi.fn(),
  findStudentByEmail: vi.fn(),
  addToRoster: vi.fn(),
}))
vi.mock('@/components/ui/useDialogBehavior', () => ({
  useDialogBehavior: () => ({ overlayProps: {}, panelProps: {} }),
}))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const mockDownloadCsv = vi.fn()
vi.mock('@/lib/csv', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    downloadCsv: (...args) => mockDownloadCsv(...args),
  }
})

import { CsvUploadModal, ROSTER_TEMPLATE_ROWS, SOLO_ROSTER_TEMPLATE_ROWS } from './index.jsx'
import { parseRosterRows } from '@/lib/rosterUpload'
import { rowProblem } from '@/routes/teacher/StudentAccounts'

const SCHOOL_TEACHER = { id: 'T1', role: 'teacher', school_id: 'S1', subscription_status: 'active' }
const SOLO_TEACHER = { id: 'T1', role: 'teacher', subscription_status: 'active', teaching_school_id: 'ucb' }

describe('T-161 — Bulk Upload Roster modal', () => {
  beforeEach(() => {
    state.preview = null
    state.seeded = false
    mockDownloadCsv.mockClear()
    // The one-column layout below is a school-issued teacher's; the solo
    // layout has its own tests further down.
    profile = SCHOOL_TEACHER
  })

  it('renders the title naming the class', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toContain('Bulk upload roster to MATH101')
  })

  it('renders the account requirement notice at the top above instructions table', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    const noticeIdx = html.indexOf('This upload only enrolls students who already have an account')
    const instructionsIdx = html.indexOf('>Column</th>')
    expect(noticeIdx).toBeGreaterThan(-1)
    expect(instructionsIdx).toBeGreaterThan(-1)
    expect(noticeIdx).toBeLessThan(instructionsIdx)
  })

  it('renders column instructions as a Column / Required / Notes table', () => {
    profile = SCHOOL_TEACHER
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toContain('>Column</th>')
    expect(html).toContain('>Required</th>')
    expect(html).toContain('>Notes</th>')
    // 2026-12-05: one column is all a file needs -- the ID. The old six rows
    // (student_number, lrn, names, middle_name, email) are gone from the table;
    // older files with those columns still upload, and a note says so.
    expect(html).toContain('student_number/lrn')
    expect(html.match(/<tr>/g)?.length).toBeLessThan(5) // header + the one column + example rows
    expect(html).not.toContain('>middle_name<')
    expect(html).not.toContain('>first_name<')
    expect(html).toContain('Names are not read')
    expect(html).toContain('still work')
  })

  it('provides the example table captioned "Example" and a Download Excel template action', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toContain('Example')
    expect(html).toContain('Download Excel template')
    expect(html).not.toContain('Download CSV template')
  })

  it('takes an Excel file or a CSV file', () => {
    profile = SCHOOL_TEACHER
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toMatch(/accept="\.xlsx,application\/vnd[^"]*,\.csv,text\/csv"/)
    expect(html).toContain('Prepare an Excel or CSV file with one column')
  })

  it('tells a school-issued teacher their admin can download the list; a solo teacher is never told of an admin', () => {
    const render = () => renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    profile = { id: 'T1', role: 'teacher', school_id: 'S1', subscription_status: 'active' }
    expect(render()).toContain('Your school admin can download the list of your students')
    profile = { id: 'T1', role: 'teacher', subscription_status: 'active' }
    expect(render()).not.toMatch(/school admin/i)
  })

  // 2026-12-09 (owner): only a school-issued teacher uploads the one
  // Student Number/LRN column; a solo teacher makes their own students'
  // accounts, so their file carries the details a new account needs, keyed
  // on the Student ID Number, with no LRN.
  it('asks a solo teacher for the student details, keyed on the Student ID Number, with no LRN', () => {
    profile = SOLO_TEACHER
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toContain('Prepare an Excel or CSV file with these columns')
    expect(html).toContain('gets one, created from the row')
    expect(html).not.toContain('it never creates one')
    for (const col of ['student_number', 'first_name', 'middle_name', 'last_name', 'birthdate', 'email']) {
      expect(html).toContain(`>${col}</td>`)
      expect(html).toContain(`>${col}</th>`)
    }
    expect(html).toContain('Student ID Number')
    expect(html).not.toContain('student_number/lrn')
    expect(html).not.toContain('>lrn<')
    expect(html).not.toContain('with one column')
    expect(html).toContain('Download Excel template')
  })

  it('keeps the one Student Number/LRN column for a school-issued teacher', () => {
    profile = SCHOOL_TEACHER
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toContain('>student_number/lrn</td>')
    expect(html).not.toContain('>first_name</td>')
  })

  it('exports SOLO_ROSTER_TEMPLATE_ROWS: the details columns, no LRN, every example row the same width', () => {
    expect(SOLO_ROSTER_TEMPLATE_ROWS[0]).toEqual(['student_number', 'first_name', 'middle_name', 'last_name', 'birthdate', 'email'])
    expect(SOLO_ROSTER_TEMPLATE_ROWS.length).toBeGreaterThanOrEqual(3)
    expect(SOLO_ROSTER_TEMPLATE_ROWS.slice(1).every((row) => row.length === 6)).toBe(true)
    // The parser the upload uses reads this file's ID, names and birthdate,
    // and each example row is complete enough to create an account.
    const { entries } = parseRosterRows(SOLO_ROSTER_TEMPLATE_ROWS)
    expect(entries[0]).toMatchObject({ ids: ['2024-00187'], first_name: 'Maria', middle_name: 'Santos', last_name: 'Dela Cruz', birthdate: '2012-05-14' })
    for (const e of entries) {
      const row = { student_number: e.ids[0], first_name: e.first_name, last_name: e.last_name, birthdate: e.birthdate, email: e.email }
      expect(rowProblem(row, 'ucb', 'k12')).toBe('')
    }
  })

  it('previews a solo row with no account as a new account, and counts it in the Add button', () => {
    profile = SOLO_TEACHER
    state.preview = {
      matched: [{ label: 'Santos, Maria', account: { id: 's1', last_name: 'Santos', first_name: 'Maria' } }],
      already: [],
      unmatched: [{ label: 'Reyes, Pedro', id: '2024-00999', reason: 'missing birthdate — needed for guardian access' }],
      toCreate: [{ label: 'Dela Cruz, Juan', id: '2024-00188', row: { student_number: '2024-00188' } }],
    }
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={[]} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toContain('1 new account')
    expect(html).toContain('new account, will be added')
    expect(html).toContain('1 cannot be added')
    expect(html).toContain('missing birthdate')
    expect(html).toContain('Add 2 students to class')
    expect(html).not.toContain('no student account')
  })

  it('exports ROSTER_TEMPLATE_ROWS: the one ID column and two example IDs', () => {
    expect(ROSTER_TEMPLATE_ROWS).toBeDefined()
    expect(ROSTER_TEMPLATE_ROWS[0]).toEqual(['student_number/lrn'])
    expect(ROSTER_TEMPLATE_ROWS.length).toBeGreaterThanOrEqual(3)
    expect(ROSTER_TEMPLATE_ROWS.slice(1).every((row) => row.length === 1)).toBe(true)
  })

  it('renders duplicate count breakdown when preview contains duplicates', () => {
    state.preview = {
      matched: [{ label: 'Santos, Maria', account: { id: 's1', last_name: 'Santos', first_name: 'Maria' } }],
      already: [
        { label: 'Dela Cruz, Juan', account: { id: 's2', student_number: '2024-001' }, reason: 'already enrolled in this class' },
        { label: 'Dela Cruz, Juan', account: { id: 's2', student_number: '2024-001' }, reason: 'duplicate row in file' },
      ],
      unmatched: [{ label: 'Reyes, Pedro', id: '2024-002', reason: 'no student account' }],
      duplicateCounts: { alreadyEnrolled: 1, duplicateInFile: 1, total: 2 },
    }
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <CsvUploadModal classId="MATH101" classTitle="MATH101" enrolledIds={['s2']} maxStudents={0} onClose={() => {}} onDone={() => {}} />
      </MemoryRouter>,
    )
    expect(html).toContain('1 to add')
    expect(html).toContain('1 not found')
    expect(html).toContain('2 duplicates')
    expect(html).toContain('1 already enrolled')
    expect(html).toContain('1 in file')
  })
})
