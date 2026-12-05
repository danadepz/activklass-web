import ExcelJS from 'exceljs'
import { describe, expect, it, vi } from 'vitest'
import { downloadXlsx, readXlsxRows } from './xlsx'
import { parseCsv } from './roster'
import {
  rosterFileKind, ROSTER_ID_COLUMN, ROSTER_TEMPLATE_COLUMNS, entryLabel, findAccountByIds, normalizeHeader, parseRosterRows,
} from './rosterUpload'

const saved = vi.hoisted(() => ({ blob: null, name: '' }))
vi.mock('./csv', async (importOriginal) => ({
  ...(await importOriginal()),
  saveBlob: (name, blob) => { saved.name = name; saved.blob = blob },
}))

describe('the template is one column', () => {
  it('is the Student Number/LRN column and nothing else', () => {
    expect(ROSTER_ID_COLUMN).toBe('student_number/lrn')
    expect(ROSTER_TEMPLATE_COLUMNS).toEqual(['student_number/lrn'])
  })

  it('reads the header however it was typed or downloaded', () => {
    for (const h of ['student_number/lrn', 'STUDENT_NUMBER/LRN', ' Student Number/LRN ', 'student number / lrn', '﻿student_number/lrn']) {
      expect(normalizeHeader(h)).toBe('student_number/lrn')
    }
  })
})

describe('parseRosterRows: only the ID is needed', () => {
  it('a one-column file gives one ID per row', () => {
    const { entries } = parseRosterRows([['STUDENT_NUMBER/LRN'], ['2024-00187'], ['123456789012']])
    expect(entries.map((e) => e.ids)).toEqual([['2024-00187'], ['123456789012']])
  })

  it('extra columns are ignored: names, email and anything else', () => {
    const { entries } = parseRosterRows([
      ['student_number/lrn', 'whatever', 'grade'],
      ['2024-00187', 'x', '9'],
    ])
    expect(entries).toHaveLength(1)
    expect(entries[0].ids).toEqual(['2024-00187'])
  })

  it('an older file with separate columns still works, and keeps its names for the label', () => {
    const { entries } = parseRosterRows([
      ['student_number', 'first_name', 'middle_name', 'last_name', 'lrn'],
      ['2024-00187', 'Juan', 'Reyes', 'Dela Cruz', '123456789012'],
    ])
    expect(entries[0]).toMatchObject({ first_name: 'Juan', middle_name: 'Reyes', last_name: 'Dela Cruz' })
    expect(entryLabel(entries[0])).toBe('Dela Cruz, Juan')
  })

  it('a row that fills both columns keeps BOTH ids, combined column first, no repeats', () => {
    const { entries } = parseRosterRows([
      ['student_number', 'lrn'],
      ['2024-00187', '123456789012'],
      ['136428222222', '136428222222'],
    ])
    expect(entries[0].ids).toEqual(['2024-00187', '123456789012'])
    expect(entries[1].ids).toEqual(['136428222222'])
  })

  it('a row with only an email is kept (older files); a wholly blank row is skipped', () => {
    const { entries, blankRows } = parseRosterRows([
      ['student_number/lrn', 'email'],
      ['', 'Kid@Home.test'],
      ['', ''],
      ['2024-1', ''],
    ])
    expect(entries.map((e) => [e.ids, e.email])).toEqual([[[], 'kid@home.test'], [['2024-1'], '']])
    expect(blankRows).toBe(1)
  })

  it('an ID-only row is labelled by its ID', () => {
    const { entries } = parseRosterRows([['student_number/lrn'], ['2024-00187']])
    expect(entryLabel(entries[0])).toBe('2024-00187')
  })

  it('refuses a file with no ID column, naming the one it wants', () => {
    expect(() => parseRosterRows([['name', 'grade'], ['Ana', '9']])).toThrow(/"STUDENT_NUMBER\/LRN" column/)
  })

  it('refuses a file with no rows, or only blank ones', () => {
    expect(() => parseRosterRows([['student_number/lrn']])).toThrow(/header row plus at least one/)
    expect(() => parseRosterRows([['student_number/lrn'], [''], ['']])).toThrow(/No student IDs found/)
    expect(() => parseRosterRows([])).toThrow(/header row/)
  })

  it('a number Excel turned into 1.2E+11 is named, not reported as "no account"', () => {
    const { entries } = parseRosterRows([['student_number/lrn'], ['1.20413E+11'], ['2024-00187']])
    expect(entries[0]).toMatchObject({ ids: [], garbled: ['1.20413E+11'] })
    expect(entryLabel(entries[0])).toBe('1.20413E+11')
    expect(entries[1]).toMatchObject({ ids: ['2024-00187'], garbled: [] })
  })

  it('a school ID that merely contains an E is not mistaken for that', () => {
    const { entries } = parseRosterRows([['student_number/lrn'], ['2024E1'], ['E+12']])
    expect(entries.map((e) => e.garbled)).toEqual([[], []])
  })
})

describe('findAccountByIds: each ID in the row is tried', () => {
  const pick = (students) => (students.length > 1 ? { match: null, ambiguous: true } : { match: students[0] ?? null, ambiguous: false })
  const lookupOf = (table, seen = []) => async (id) => {
    seen.push(id)
    return table[id] ?? { students: [], teacherMatch: false }
  }

  it('a wrong student number beside a right LRN still finds the student', async () => {
    const seen = []
    const found = await findAccountByIds(['WRONG-1', '123456789012'], lookupOf({ 123456789012: { students: [{ id: 's1' }], teacherMatch: false } }, seen), pick)
    expect(found.account).toEqual({ id: 's1' })
    expect(seen).toEqual(['WRONG-1', '123456789012'])
  })

  it('stops at the first ID that finds an account', async () => {
    const seen = []
    const table = { A: { students: [{ id: 's1' }] }, B: { students: [{ id: 's2' }] } }
    const found = await findAccountByIds(['A', 'B'], lookupOf(table, seen), pick)
    expect(found.account).toEqual({ id: 's1' })
    expect(seen).toEqual(['A'])
  })

  it('no ID finds anyone -> no account', async () => {
    expect(await findAccountByIds(['X', 'Y'], lookupOf({}), pick)).toEqual({ account: null, ambiguous: false, teacherMatch: false })
  })

  it('"more than one account" stands only when no other ID gave a clean match', async () => {
    const two = { students: [{ id: 'a' }, { id: 'b' }] }
    expect((await findAccountByIds(['D'], lookupOf({ D: two }), pick)).ambiguous).toBe(true)
    const rescued = await findAccountByIds(['D', 'E'], lookupOf({ D: two, E: { students: [{ id: 's9' }] } }), pick)
    expect(rescued).toMatchObject({ account: { id: 's9' }, ambiguous: false })
  })

  it('an ID that also names a teacher is reported even beside a student match (the caller refuses it)', async () => {
    const found = await findAccountByIds(['T'], lookupOf({ T: { students: [{ id: 's1' }], teacherMatch: true } }), pick)
    expect(found).toMatchObject({ account: { id: 's1' }, teacherMatch: true })
  })

  it('a row with no IDs makes no lookup at all', async () => {
    const seen = []
    expect(await findAccountByIds([], lookupOf({}, seen), pick)).toEqual({ account: null, ambiguous: false, teacherMatch: false })
    expect(seen).toEqual([])
  })
})

describe('the Excel template and reading it back', () => {
  it('downloads one bold STUDENT_NUMBER/LRN header on a Roster sheet, the column formatted as Text', async () => {
    await downloadXlsx('roster-template.xlsx', ROSTER_TEMPLATE_COLUMNS, [], { sheetName: 'Roster', textColumns: [0] })
    expect(saved.name).toBe('roster-template.xlsx')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await saved.blob.arrayBuffer())
    const ws = wb.getWorksheet('Roster')
    expect(ws).toBeTruthy()
    expect(ws.getRow(1).getCell(1).value).toBe('STUDENT_NUMBER/LRN')
    expect(ws.getRow(1).font.bold).toBe(true)
    expect(ws.getColumn(1).numFmt).toBe('@')
    expect(ws.columnCount).toBe(1)
  })

  it('without options it is the same download the admin templates always made', async () => {
    await downloadXlsx('t.xlsx', ['first_name', 'lrn'])
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await saved.blob.arrayBuffer())
    expect(wb.getWorksheet('Template')).toBeTruthy()
    expect(wb.getWorksheet('Template').getColumn(2).numFmt).toBeUndefined()
  })

  it('a filled-in sheet reads back to the same IDs: a numeric LRN cell and a text school ID', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Roster')
    ws.addRow(['STUDENT_NUMBER/LRN'])
    ws.addRow([120412260027])
    ws.addRow(['2024-00187'])
    const buffer = await wb.xlsx.writeBuffer()
    const rows = await readXlsxRows({ name: 'roster.xlsx', arrayBuffer: async () => buffer })
    const { entries } = parseRosterRows(rows)
    expect(entries.map((e) => e.ids)).toEqual([['120412260027'], ['2024-00187']])
  })
})

describe('rosterFileKind: the teacher uploads Excel or CSV', () => {
  it('reads .xlsx and .csv in any case', () => {
    expect(rosterFileKind('roster.xlsx')).toBe('xlsx')
    expect(rosterFileKind('ROSTER.XLSX')).toBe('xlsx')
    expect(rosterFileKind('roster.csv')).toBe('csv')
    expect(rosterFileKind('Roster.CSV')).toBe('csv')
  })

  it('refuses anything else', () => {
    for (const name of ['roster.xls', 'roster.txt', 'roster', '', null]) {
      expect(() => rosterFileKind(name)).toThrow('Upload an Excel (.xlsx) or CSV (.csv) file.')
    }
  })
})

describe('a CSV roster reads like the Excel one', () => {
  it('an ID-only CSV saved by Excel (BOM, CRLF) gives the same IDs', () => {
    const text = '﻿STUDENT_NUMBER/LRN\r\n120412260027\r\n2024-00187\r\n'
    const { entries } = parseRosterRows(parseCsv(text))
    expect(entries.map((e) => e.ids)).toEqual([['120412260027'], ['2024-00187']])
  })

  it('an older two-column CSV still matches on both IDs', () => {
    const { entries } = parseRosterRows(parseCsv('student_number,first_name,last_name,lrn\n2024-00187,Juan,Dela Cruz,123456789012\n'))
    expect(entries[0].ids).toEqual(['2024-00187', '123456789012'])
    expect(entries[0].last_name).toBe('Dela Cruz')
  })

  it('a CSV LRN that Excel turned into 1.2E+11 is flagged, not matched', () => {
    const { entries } = parseRosterRows(parseCsv('student_number/lrn\n1.20412E+11\n'))
    expect(entries[0].ids).toEqual([])
    expect(entries[0].garbled).toEqual(['1.20412E+11'])
  })

  it('a CSV with no ID column is refused with the same message', () => {
    expect(() => parseRosterRows(parseCsv('first_name,last_name\nJuan,Dela Cruz\n'))).toThrow(/STUDENT_NUMBER\/LRN/)
  })
})
