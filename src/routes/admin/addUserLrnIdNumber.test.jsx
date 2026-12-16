/**
 * Add User → Individual → Student: one "Student Number/LRN" field replaces the
 * separate Student Number and LRN fields. First built 2026-11-15 (owner
 * request, labelled "LRN/ID Number"), split back into two by f5a5c24 on
 * 2026-11-19 with this file left failing, restored 2026-12-04 under the
 * owner's label. UI only -- the payload keys and server rules are unchanged:
 *
 * - Grade 12 & below: the value must be a 12-digit LRN and is sent as both
 *   `lrn` and `student_number` (the server requires a student number on every
 *   student).
 * - College: the value needs 6+ digits and is sent as `student_number` only.
 * - The issued-login preview reads the same field.
 *
 * Render harness as in addUser.test.jsx: the first two useState('') calls are
 * AddUserSection's mode and role, seeded so CreateUserForm mounts; `level`
 * seeds CreateUserForm's own form object for the College view.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const seed = vi.hoisted(() => ({ mode: '', role: '', level: '', calls: 0 }))

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    useState: (init) => {
      // AddUserSection's own two states: bulk (false) then role ('teacher').
        // seed.calls is a bitmask so each is taken once per render.
        if (init === false && !(seed.calls & 1)) { seed.calls |= 1; return real.useState(seed.mode === 'bulk') }
        if (init === 'teacher' && !(seed.calls & 2)) { seed.calls |= 2; return real.useState(seed.role || 'teacher') }
      if (seed.level && init && typeof init === 'object' && 'employeeNumber' in init) {
        return real.useState({ ...init, level: seed.level })
      }
      return real.useState(init)
    },
  }
})

vi.mock('@/lib/firebase', () => ({ db: {}, auth: {} }))
vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('@/lib/admin', () => ({
  createUser: vi.fn(), bulkCreateUsers: vi.fn(),
  adminSchoolKey: ['fs-admin-school'], fetchSchoolSettings: vi.fn(), saveSchoolSettings: vi.fn(),
}))
vi.mock('@/lib/roster', () => ({ parseCsv: vi.fn() }))
vi.mock('@/lib/xlsx', () => ({ downloadXlsx: vi.fn(), readXlsxRows: vi.fn() }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(async () => true), promptDialog: vi.fn() }))

import { AddUserSection } from './UsersTab.jsx'

const SETTINGS = { school: { name: 'Tabor Hill College', login_prefix: 'thc' } }

function render(role, level = '') {
  seed.mode = 'individual'
  seed.role = role
  seed.level = level
  seed.calls = 0
  return renderToStaticMarkup(<AddUserSection onCreated={() => {}} settings={SETTINGS} users={[]} />)
}

beforeEach(() => { seed.mode = ''; seed.role = ''; seed.level = ''; seed.calls = 0 })

const src = readFileSync(fileURLToPath(new URL('./UsersTab.jsx', import.meta.url)), 'utf8')

describe('Add student: one Student Number/LRN field', () => {
  it('shows one Student Number/LRN field and no separate Student Number or LRN field', () => {
    const html = render('student')
    expect(html.match(/Student Number\/LRN/g)).toHaveLength(1)
    expect(html).not.toMatch(/>\s*Student Number\s*</)
    expect(html).not.toMatch(/<label[^>]*>\s*LRN\s*<input/)
    expect(html).not.toContain('LRN/ID Number')
  })

  it('defaults to Grade 12 & below: 12-digit LRN placeholder, numeric, capped at 12', () => {
    const html = render('student')
    expect(html).toContain('placeholder="12-digit LRN"')
    expect(html).toContain('inputMode="numeric"')
    expect(html).toContain('maxLength="12"')
    expect(html).toContain('12-digit DepEd LRN.')
  })

  it('College: the same field asks for the student number, uncapped', () => {
    const html = render('student', 'college')
    expect(html.match(/Student Number\/LRN/g)).toHaveLength(1)
    expect(html).toContain('placeholder="e.g. 2024-00123"')
    expect(html).not.toContain('maxLength="12"')
    expect(html).toContain('At least 6 digits. The last 6 become their login.')
    expect(html).not.toContain('12-digit DepEd LRN.')
  })

  it('teacher form is unchanged (Employee Number, no Student Number/LRN)', () => {
    const html = render('teacher')
    expect(html).toContain('Employee Number')
    expect(html).not.toContain('Student Number/LRN')
  })
})

describe('Add student: same rules and same payload keys, from one field', () => {
  it('binds the one input to form.studentNumber; the old LRN input is gone', () => {
    expect(src).toContain("onChange={set('studentNumber')}")
    expect(src).not.toContain("set('lrn')")
    expect(src).not.toContain('form.lrn')
  })

  it('validates Grade 12 & below as a 12-digit LRN and College as 6+ digits', () => {
    expect(src).toContain("idNumberError(form.studentNumber, { label: 'Student number/LRN' })")
    expect(src).toContain("lrnError(form.studentNumber, { collegePath: 'set Level to College' })")
    expect(src).toContain('The student number needs at least 6 digits')
  })

  it('sends student_number always and lrn for Grade 12 & below, both from the one field', () => {
    expect(src).toContain('student_number: form.studentNumber.trim(),')
    expect(src).toContain('...(isG12 ? { lrn: form.studentNumber.trim() } : {}),')
  })

  it('issues the login preview from the same field', () => {
    expect(src).toContain("const idSource = role === 'student' ? form.studentNumber : form.employeeNumber")
  })

  it('the Users table labels an LRN that repeats the ID number instead of printing it twice', () => {
    expect(src).toContain("{user.lrn === idNumber ? 'LRN' : `LRN ${user.lrn}`}")
  })
})

describe('Personal Email stays optional and says what it is for (owner, 2026-12-04)', () => {
  it('is still marked Optional, with the reset-link helper under it', () => {
    for (const role of ['student', 'teacher']) {
      const html = render(role)
      expect(html).toMatch(/Personal Email <span[^>]*>\(Optional\)<\/span>/)
      expect(html).toContain('Gets their password reset link. Leave blank if they have none.')
    }
  })
})
