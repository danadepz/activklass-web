import { describe, expect, it } from 'vitest'
import { accountPayload, parseBulkUploadRows, STUDENT_ACCOUNT_TEMPLATE_COLUMNS } from '@/lib/bulkStudentAccounts'
import { rowLogin, rowProblem } from './BulkUpload.jsx'

describe('student account upload columns and legacy files', () => {
  it('keeps grade and section out of the new student template', () => {
    expect(STUDENT_ACCOUNT_TEMPLATE_COLUMNS).not.toContain('grade')
    expect(STUDENT_ACCOUNT_TEMPLATE_COLUMNS).not.toContain('section')
    expect(STUDENT_ACCOUNT_TEMPLATE_COLUMNS).toContain('student_level')
  })

  it('offers one Student Number/LRN column instead of two (2026-12-04)', () => {
    expect(STUDENT_ACCOUNT_TEMPLATE_COLUMNS).toContain('student_number/lrn')
    expect(STUDENT_ACCOUNT_TEMPLATE_COLUMNS).not.toContain('student_number')
    expect(STUDENT_ACCOUNT_TEMPLATE_COLUMNS).not.toContain('lrn')
  })

  it('accepts an older Grade/Section template and uses LRN to retain K-12 identification', () => {
    const [row] = parseBulkUploadRows([
      ['first_name', 'last_name', 'student_number', 'lrn', 'grade', 'section'],
      ['Ana', 'Santos', 'S-123456', '123456789012', 'Grade 8', 'Rizal'],
    ])
    expect(accountPayload({ ...row, role: 'student' }, 'student')).toEqual({
      first_name: 'Ana', last_name: 'Santos', student_number: 'S-123456',
      lrn: '123456789012', role: 'student', student_level: 'k12',
    })
  })

  it('uses a legacy grade only to infer level and never sends grade, year level, or section to account creation', () => {
    const [row] = parseBulkUploadRows([
      ['first_name', 'last_name', 'student_number', 'grade', 'year_level', 'section'],
      ['Leo', 'Cruz', '2026-123456', 'Grade 11', '', 'STEM'],
    ])
    const payload = accountPayload({ ...row, role: 'student' }, 'student')
    expect(payload.student_level).toBe('k12')
    expect(payload).not.toHaveProperty('grade')
    expect(payload).not.toHaveProperty('year_level')
    expect(payload).not.toHaveProperty('section')
  })

  it('keeps the six-digit college student-number policy when the older file omits LRN and grade', () => {
    const [row] = parseBulkUploadRows([
      ['first_name', 'last_name', 'student_number', 'lrn', 'grade', 'section'],
      ['Mia', 'Reyes', '2024-123456', '', '', ''],
    ])
    expect(accountPayload({ ...row, role: 'student' }, 'student').student_level).toBe('college')
  })

  it('builds a valid new K-12 account payload from the current template', () => {
    const [row] = parseBulkUploadRows([
      STUDENT_ACCOUNT_TEMPLATE_COLUMNS,
      ['Ana', '', 'Santos', 'k12', '123456789012', '', '2012-04-10', '', ''],
    ])
    const payload = accountPayload({ ...row, role: 'student' }, 'student')
    expect(payload).toMatchObject({ role: 'student', student_level: 'k12', student_number: '123456789012', lrn: '123456789012' })
    expect(payload).not.toHaveProperty('student_number/lrn')
    expect(rowProblem(payload, 'sample-school')).toBe('')
  })
})

/* The one student_number/lrn column is read the way the Add User form reads
   its one field: student_level decides what the value is. */
describe('the one Student Number/LRN column', () => {
  const HEAD = ['FIRST_NAME', 'LAST_NAME', 'STUDENT_LEVEL', 'STUDENT_NUMBER/LRN', 'BIRTHDATE']
  const read = (level, id) => {
    const [row] = parseBulkUploadRows([HEAD, ['Ana', 'Santos', level, id, '2012-04-10']])
    return accountPayload({ ...row, role: 'student' }, 'student')
  }

  it('reads the template header as downloaded (UPPERCASE)', () => {
    expect(read('k12', '136428222222').student_number).toBe('136428222222')
  })

  it('k12: the value is the LRN, sent as both lrn and student_number, and is the login', () => {
    const p = read('k12', '136428222222')
    expect(p).toMatchObject({ student_level: 'k12', student_number: '136428222222', lrn: '136428222222' })
    expect(rowProblem(p, 'snhs')).toBe('')
    expect(rowLogin(p, 'snhs')).toBe('snhs-222222')
  })

  it('k12: a value that is not 12 digits is refused as an LRN typo before upload', () => {
    expect(rowProblem(read('k12', '1364282222'), 'snhs')).toBe('LRN must be 12 digits')
  })

  it('college: the value is the student number only, and is the login', () => {
    const p = read('college', '2024-500001')
    expect(p).toMatchObject({ student_level: 'college', student_number: '2024-500001' })
    expect(p).not.toHaveProperty('lrn')
    expect(rowProblem(p, 'snhs')).toBe('')
    expect(rowLogin(p, 'snhs')).toBe('snhs-500001')
  })

  it('college: fewer than 6 digits is refused, since the last six become the login', () => {
    expect(rowProblem(read('college', '2024-1'), 'snhs')).toMatch(/college students need a student number with 6\+ digits/)
  })

  it('no student_level: a 12-digit value is read as an LRN (k12), anything else as a student number', () => {
    expect(read('', '136428222222')).toMatchObject({ student_level: 'k12', lrn: '136428222222' })
    const college = read('', '2024-500001')
    expect(college.student_level).toBe('college')
    expect(college).not.toHaveProperty('lrn')
  })

  it('a blank value is named as missing', () => {
    expect(rowProblem(read('k12', ''), 'snhs')).toBe('missing student number/LRN')
  })
})
