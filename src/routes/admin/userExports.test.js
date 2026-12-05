import ExcelJS from 'exceljs'
import { describe, expect, it, vi } from 'vitest'
import { stampedName, toCsv } from '@/lib/csv'
import { downloadXlsx, readXlsxRows } from '@/lib/xlsx'
import { ROSTER_TEMPLATE_COLUMNS, parseRosterRows } from '@/lib/rosterUpload'
import {
  STUDENT_ID_EXPORT_COLUMNS, STUDENT_ID_TEXT_COLUMNS, USER_EXPORT_COLUMNS, USER_EXPORT_TEXT_COLUMNS,
  studentIdOf, studentIdRows, userExportRows,
} from './userExports'

const saved = vi.hoisted(() => ({ blob: null, name: '' }))
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal()),
  saveBlob: (name, blob) => { saved.name = name; saved.blob = blob },
}))

const student = (over) => ({ id: over.id ?? over.last_name, role: 'student', status: 'active', first_name: 'Ana', ...over })

describe('the file names end in .xlsx', () => {
  it('stampedName takes an extension and keeps .csv as its default', () => {
    expect(stampedName('users', 'xlsx')).toMatch(/^activklass-users-\d{4}-\d{2}-\d{2}\.xlsx$/)
    expect(stampedName('users')).toMatch(/\.csv$/)
  })
})

describe('the users list', () => {
  it('keeps the columns the CSV had, with Login, ID number and LRN written as Text', () => {
    expect(USER_EXPORT_COLUMNS).toEqual(['Last name', 'First name', 'Login', 'ID number', 'LRN', 'Role', 'Status'])
    expect(USER_EXPORT_TEXT_COLUMNS.map((i) => USER_EXPORT_COLUMNS[i])).toEqual(['Login', 'ID number', 'LRN'])
  })

  it('one row per user: login falls back to email, ID to the employee number, status to active', () => {
    const rows = userExportRows([
      { last_name: 'Cruz', first_name: 'Juan', login_id: 'oad-260027', student_number: '120412260027', lrn: '120412260027', role: 'student', status: 'inactive' },
      { last_name: 'Reyes', first_name: 'Mia', email: 'mia@school.test', employee_number: 'T-2026-05', role: 'teacher' },
    ])
    expect(rows).toEqual([
      ['Cruz', 'Juan', 'oad-260027', '120412260027', '120412260027', 'student', 'inactive'],
      ['Reyes', 'Mia', 'mia@school.test', 'T-2026-05', '', 'teacher', 'active'],
    ])
  })
})

describe('the Student Number/LRN list', () => {
  it('starts with the roster upload’s own column, then the names', () => {
    expect(STUDENT_ID_EXPORT_COLUMNS[0]).toBe(ROSTER_TEMPLATE_COLUMNS[0])
    expect(STUDENT_ID_EXPORT_COLUMNS).toEqual(['student_number/lrn', 'last_name', 'first_name'])
    expect(STUDENT_ID_TEXT_COLUMNS).toEqual([0])
  })

  it('uses the LRN when there is one, else the student number', () => {
    expect(studentIdOf({ lrn: '136428222222', student_number: '2024-00187' })).toBe('136428222222')
    expect(studentIdOf({ student_number: '2024-500001' })).toBe('2024-500001')
    expect(studentIdOf({ lrn: '136428222222', student_number: '136428222222' })).toBe('136428222222')
    expect(studentIdOf({})).toBe('')
  })

  it('leaves out deactivated students, anyone with no ID, and a repeated ID; sorted by name', () => {
    const rows = studentIdRows([
      student({ last_name: 'Zamora', lrn: '300000000003' }),
      student({ last_name: 'Alcala', student_number: '2024-00001' }),
      student({ last_name: 'Gone', lrn: '300000000009', status: 'inactive' }),
      student({ last_name: 'NoId' }),
      student({ last_name: 'Alcala', first_name: 'Ben', lrn: '300000000001' }),
      student({ last_name: 'Twin', lrn: '300000000001' }),
    ])
    expect(rows).toEqual([
      ['2024-00001', 'Alcala', 'Ana'],
      ['300000000001', 'Alcala', 'Ben'],
      ['300000000003', 'Zamora', 'Ana'],
    ])
  })

  it('an empty list gives no rows', () => {
    expect(studentIdRows([])).toEqual([])
  })
})

describe('what the admin downloads is what the teacher uploads', () => {
  it('the Student Number/LRN file reads straight into the roster upload, IDs intact', async () => {
    const rows = studentIdRows([
      student({ last_name: 'Balingit', first_name: 'Amihan', lrn: '120412260027', student_number: '120412260027' }),
      student({ last_name: 'Cruz', first_name: 'Juan', student_number: '2024-500001' }),
    ])
    await downloadXlsx('students.xlsx', STUDENT_ID_EXPORT_COLUMNS, rows, { sheetName: 'Students', textColumns: STUDENT_ID_TEXT_COLUMNS })

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await saved.blob.arrayBuffer())
    expect(wb.getWorksheet('Students')).toBeTruthy()
    expect(wb.getWorksheet('Students').getColumn(1).numFmt).toBe('@')
    expect(wb.getWorksheet('Students').getRow(1).getCell(1).value).toBe('STUDENT_NUMBER/LRN')

    const sheet = await readXlsxRows({ name: 'students.xlsx', arrayBuffer: async () => saved.blob.arrayBuffer() })
    const { entries } = parseRosterRows(sheet)
    expect(entries.map((e) => e.ids)).toEqual([['120412260027'], ['2024-500001']])
    expect(entries.map((e) => [e.last_name, e.first_name])).toEqual([['Balingit', 'Amihan'], ['Cruz', 'Juan']])
  })

  it('the users list is stored as text, so a formula-looking name stays a name', async () => {
    await downloadXlsx('users.xlsx', USER_EXPORT_COLUMNS, userExportRows([
      { last_name: '=cmd|calc', first_name: '+1', login_id: 'oad-1', student_number: '000123', lrn: '120412260027', role: 'student' },
    ]), { sheetName: 'Users', textColumns: USER_EXPORT_TEXT_COLUMNS })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await saved.blob.arrayBuffer())
    const ws = wb.getWorksheet('Users')
    expect(ws.getRow(2).getCell(1).value).toBe('=cmd|calc')
    expect(typeof ws.getRow(2).getCell(1).value).toBe('string')
    expect(ws.getRow(2).getCell(4).value).toBe('000123') // leading zeros kept
    expect(ws.getRow(2).getCell(5).value).toBe('120412260027')
  })
})

describe('the Users CSV export, kept beside Excel', () => {
  it('writes the same header and row values as the CSV export had before Excel was added', () => {
    const users = [{ last_name: 'Cruz', first_name: 'Ana', login_id: 'ucb-000123', student_number: '000123', lrn: '120412260027', role: 'student' }]
    // The rows UsersTab's exportCsv hands to downloadCsv.
    const text = toCsv([USER_EXPORT_COLUMNS, ...userExportRows(users)])
    expect(text.split('\n')).toEqual([
      'Last name,First name,Login,ID number,LRN,Role,Status',
      'Cruz,Ana,ucb-000123,000123,120412260027,student,active',
    ])
    expect(stampedName('users')).toMatch(/^activklass-users-\d{4}-\d{2}-\d{2}\.csv$/)
  })
})
