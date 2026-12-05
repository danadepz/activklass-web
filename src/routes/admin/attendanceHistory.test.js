import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { describeAuditEvent } from '@/lib/attendanceAudit'
import { inkMuted, navy, violetDeep } from '@/theme'
import {
  ACTION_LABEL, MARK_TONE, PAGE_SIZE, actionTone, filterOptions, filterRows, formatChangedAt, historyRows, markLabel, pageOf,
} from './attendanceHistory'

const at = (...parts) => ({ toDate: () => new Date(...parts) })
const NAMES = {
  s1: 'Pangan, Wagas', s2: 'Balingit, Amihan', s3: 'Lacsamana, Yumi', s4: 'Mendoza, Diwa', t1: 'Alcantara, Tadhana',
}
const nameOf = (id) => NAMES[id] ?? 'a former student'
const actorName = (id) => NAMES[id] ?? 'the class teacher'
const rowsOf = (events) => historyRows(events, nameOf, actorName)

const marks = (map) => Object.fromEntries(Object.entries(map).map(([id, status]) => [id, { status }]))

describe('historyRows: one row per change, with its own columns', () => {
  it('groups a whole-class recording under one change, names sorted', () => {
    const [row] = rowsOf([{
      id: 'e1', date: '2026-11-25', kind: 'record', actor_uid: 't1', at: at(2026, 10, 25, 17, 19, 18),
      student_ids: ['s1', 's2', 's3'], before_records: {}, after_records: marks({ s1: 'absent', s2: 'absent', s3: 'absent' }),
      reason: '  absent kA ',
    }])
    expect(row).toMatchObject({
      dayLabel: '11-25-2026', changedAt: '11-25-2026 5:19 PM', action: 'Recorded', related: '',
      reason: 'absent kA', by: 'Alcantara, Tadhana',
    })
    expect(row.groups).toHaveLength(1)
    expect(row.groups[0]).toMatchObject({ from: 'Not marked', to: 'Absent' })
    expect(row.groups[0].students.map((s) => s.name)).toEqual(['Balingit, Amihan', 'Lacsamana, Yumi', 'Pangan, Wagas'])
  })

  it('keeps different changes in one event apart, in the order they first appear', () => {
    const [row] = rowsOf([{
      id: 'e2', date: '2026-11-16', kind: 'correction', actor_uid: 't1', at: at(2026, 10, 25, 16, 58),
      student_ids: ['s1', 's2', 's4'],
      before_records: marks({ s1: 'excused', s2: 'absent', s4: 'excused' }),
      after_records: marks({ s1: 'late', s2: 'excused', s4: 'late' }),
    }])
    expect(row.groups.map((g) => `${g.from}→${g.to}:${g.students.length}`)).toEqual(['Excused→Late:2', 'Absent→Excused:1'])
  })

  it('a cancel or restore with no marks has no students, and an unknown account is named plainly', () => {
    const [row] = rowsOf([{ id: 'e3', date: '2026-11-16', kind: 'cancel', actor_uid: 'gone', reason: 'wwssw', student_ids: [] }])
    expect(row.groups).toEqual([])
    expect(row.reason).toBe('wwssw')
    expect(row.by).toBe('the class teacher')
    expect(row.changedAt).toBe('')
  })

  it('a move says where it went, and a make-up says what it is for', () => {
    const [out, back] = rowsOf([
      { id: 'o', date: '2026-11-25', kind: 'reschedule_out', related_date: '2026-11-30', student_ids: [] },
      { id: 'i', date: '2026-11-30', kind: 'reschedule_in', related_date: '2026-11-25', student_ids: [] },
    ])
    expect([out.action, out.related]).toEqual(['Moved away', 'to 11-30-2026'])
    expect([back.action, back.related]).toEqual(['Make-up created', 'for 11-25-2026'])
  })

  it('a student no longer on the roster is still listed', () => {
    const [row] = rowsOf([{ id: 'e4', date: '2026-11-23', kind: 'record', student_ids: ['x9'], after_records: marks({ x9: 'present' }) }])
    expect(row.groups[0].students).toEqual([{ id: 'x9', name: 'a former student' }])
  })
})

describe('labels', () => {
  it('marks read as words, and no mark as "Not marked"', () => {
    expect(markLabel('absent')).toBe('Absent')
    expect(markLabel('late')).toBe('Late')
    expect(markLabel('none')).toBe('Not marked')
    expect(markLabel(undefined)).toBe('Not marked')
  })

  it('the time of a change reads MM-DD-YYYY h:mm AM/PM, like every academic date', () => {
    expect(formatChangedAt(at(2026, 10, 25, 17, 19, 18))).toBe('11-25-2026 5:19 PM')
    expect(formatChangedAt(at(2026, 0, 5, 0, 7))).toBe('01-05-2026 12:07 AM')
    expect(formatChangedAt(at(2026, 0, 5, 12, 0))).toBe('01-05-2026 12:00 PM')
    expect(formatChangedAt(null)).toBe('')
  })

  it('action names are the words the teacher’s own history uses', () => {
    for (const [kind, label] of Object.entries(ACTION_LABEL)) {
      expect(describeAuditEvent({ kind, student_ids: [] })).toBe(label)
    }
  })
})

describe('colours', () => {
  const source = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

  it('each mark has the tint it has on the student’s class page and the teacher’s register', () => {
    const studentPage = source('../student/classes/$classId/index.jsx')
    const register = source('../teacher/classes/$classId/attendance.jsx')
    for (const [status, tone] of Object.entries(MARK_TONE)) {
      const pair = `bg: '${tone.bg}', border: '${tone.border}'`
      for (const page of [studentPage, register]) {
        expect(page).toContain(`${status}: {`)
        expect(page).toContain(pair)
      }
    }
  })

  it('a group carries its raw marks so each can be coloured; no mark has no colour', () => {
    const [row] = rowsOf([{
      id: 'g', date: '2026-11-24', kind: 'correction', student_ids: ['s1', 's2'],
      before_records: marks({ s1: 'late' }), after_records: marks({ s1: 'excused', s2: 'present' }),
    }])
    expect(row.groups.map((g) => [g.fromStatus, g.toStatus])).toEqual([['late', 'excused'], ['', 'present']])
    expect(MARK_TONE['']).toBeUndefined()
  })

  it('actions: navy for a recording, violet for a correction, slate for session events', () => {
    expect(actionTone('record').fg).toBe(navy)
    expect(actionTone('correction').fg).toBe(violetDeep)
    for (const kind of ['cancel', 'restore', 'reschedule_out', 'reschedule_in']) expect(actionTone(kind).fg).toBe(inkMuted)
    // never one of the four mark colours, so an action is not read as a mark
    const markColours = Object.values(MARK_TONE).map((t) => t.fg)
    for (const kind of Object.keys(ACTION_LABEL)) expect(markColours).not.toContain(actionTone(kind).fg)
  })
})

const SAMPLE = rowsOf([
  { id: 'a', date: '2026-11-25', kind: 'record', student_ids: ['s1', 's2'], after_records: marks({ s1: 'absent', s2: 'absent' }) },
  { id: 'b', date: '2026-11-16', kind: 'cancel', student_ids: [] },
  { id: 'c', date: '2026-11-25', kind: 'correction', student_ids: ['s2'], before_records: marks({ s2: 'absent' }), after_records: marks({ s2: 'excused' }) },
  { id: 'd', date: '2026-11-23', kind: 'record', student_ids: ['s3'], after_records: marks({ s3: 'late' }) },
])

describe('filters', () => {
  it('offer only what occurs: days newest first, actions in a fixed order, students by name', () => {
    const o = filterOptions(SAMPLE)
    expect(o.days).toEqual([
      { value: '2026-11-25', label: '11-25-2026' },
      { value: '2026-11-23', label: '11-23-2026' },
      { value: '2026-11-16', label: '11-16-2026' },
    ])
    expect(o.actions.map((a) => a.label)).toEqual(['Recorded', 'Corrected', 'Cancelled'])
    expect(o.students.map((s) => s.label)).toEqual(['Balingit, Amihan', 'Lacsamana, Yumi', 'Pangan, Wagas'])
  })

  it('narrow by class day and by action, together or apart', () => {
    expect(filterRows(SAMPLE, { day: '2026-11-25' }).map((r) => r.id)).toEqual(['a', 'c'])
    expect(filterRows(SAMPLE, { kind: 'record' }).map((r) => r.id)).toEqual(['a', 'd'])
    expect(filterRows(SAMPLE, { day: '2026-11-25', kind: 'record' }).map((r) => r.id)).toEqual(['a'])
    expect(filterRows(SAMPLE, {}).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('a student filter keeps only rows that touched them, and shows only them in the row', () => {
    const rows = filterRows(SAMPLE, { student: 's2' })
    expect(rows.map((r) => r.id)).toEqual(['a', 'c'])
    expect(rows[0].groups[0].students).toEqual([{ id: 's2', name: 'Balingit, Amihan' }])
    // the unfiltered row is untouched
    expect(SAMPLE[0].groups[0].students).toHaveLength(2)
  })

  it('a combination that matches nothing is an empty list, not an error', () => {
    expect(filterRows(SAMPLE, { day: '2026-11-16', student: 's1' })).toEqual([])
  })
})

describe('pages of PAGE_SIZE rows', () => {
  const many = Array.from({ length: 23 }, (_, i) => ({ id: `r${i}` }))

  it('holds ten rows a page', () => {
    expect(PAGE_SIZE).toBe(10)
    const p = pageOf(many, 0)
    expect(p).toMatchObject({ page: 0, pageCount: 3, first: 1, last: 10, total: 23 })
    expect(p.pageRows.map((r) => r.id)).toEqual(many.slice(0, 10).map((r) => r.id))
  })

  it('the last page holds what is left', () => {
    expect(pageOf(many, 2)).toMatchObject({ page: 2, first: 21, last: 23 })
    expect(pageOf(many, 2).pageRows).toHaveLength(3)
  })

  it('a page past the end (after a filter shrinks the list) lands on the last page', () => {
    expect(pageOf(many, 9).page).toBe(2)
    expect(pageOf(many.slice(0, 4), 2)).toMatchObject({ page: 0, pageCount: 1, first: 1, last: 4 })
    expect(pageOf(many, -1).page).toBe(0)
  })

  it('an empty list is one empty page', () => {
    expect(pageOf([], 0)).toMatchObject({ pageRows: [], page: 0, pageCount: 1, first: 0, last: 0, total: 0 })
  })
})
