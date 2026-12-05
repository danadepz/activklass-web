/**
 * Score & attendance contests (tester report): the student was never told a
 * contest was decided, and an attached file never uploaded.
 *
 * 1. firestore.rules refuses every client create on `notifications`
 *    (FINDING-12), so the contest screens' notifyStudents() call was refused
 *    every time and swallowed. The decision is now announced through Flask,
 *    which owns the write. Pinned here: the helper's request, and that the
 *    three resolve paths use it rather than a browser write.
 *
 * 2. storage.rules matches contest_files/{classId}/{studentId}/{fileName} and
 *    excuse_letters/{classId}/{studentId}/{fileName} -- ONE segment below the
 *    uid. AttachmentField appends `/{time}-{name}` to the path it is given, so
 *    a form that adds its own folder (the assessment id, the date) writes two
 *    segments below and is refused. Read from source, in the suite that runs
 *    on every change; the rules suite needs the emulator.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const mockApi = vi.fn()
vi.mock('./api', () => ({ api: (...a) => mockApi(...a) }))

import { notifyContestResolved } from './contestNotifications'

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('notifyContestResolved', () => {
  it('asks the server to announce a decided score contest', async () => {
    mockApi.mockResolvedValue({ ok: true })
    await notifyContestResolved('grade', 'c1_asm-1_s1')
    expect(mockApi).toHaveBeenCalledWith('/api/contests/grade/c1_asm-1_s1/notify', { method: 'POST' })
  })

  it('and an attendance contest', async () => {
    mockApi.mockResolvedValue({ ok: true })
    await notifyContestResolved('attendance', 'c1_2026-11-03_s1')
    expect(mockApi).toHaveBeenCalledWith('/api/contests/attendance/c1_2026-11-03_s1/notify', { method: 'POST' })
  })

  it('never throws: the decision already stands when the announcement fails', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockApi.mockImplementation(async () => { throw new Error('offline') })
    await expect(notifyContestResolved('grade', 'x')).resolves.toBeUndefined()
    quiet.mockRestore()
  })
})

describe('the contest screens announce through the server, not a browser write', () => {
  const record = read('../routes/teacher/classes/$classId/record.jsx')
  const attendance = read('../routes/teacher/classes/$classId/attendance.jsx')

  it('score contests', () => {
    expect(record).toMatch(/notifyContestResolved\(\s*'grade'\s*,\s*c\.id\s*\)/)
    expect(record).not.toMatch(/type:\s*'grade_contest'/)
  })

  it('attendance contests, both approve and reject', () => {
    expect(attendance.match(/notifyContestResolved\(\s*'attendance'\s*,\s*c\.id\s*\)/g) ?? []).toHaveLength(2)
    expect(attendance).not.toMatch(/type:\s*'attendance_contest'/)
  })
})

describe('contest evidence uploads where storage.rules lets a student write', () => {
  const page = read('../routes/student/classes/$classId/index.jsx')
  const paths = [...page.matchAll(/storagePath=\{`((?:contest_files|excuse_letters)\/[^`]*)`\}/g)].map((m) => m[1])

  it('has both contest forms', () => {
    expect(paths.some((p) => p.startsWith('contest_files/'))).toBe(true)
    expect(paths.some((p) => p.startsWith('excuse_letters/'))).toBe(true)
  })

  it('stops at the student uid, so the file lands one level below it', () => {
    for (const p of paths) {
      expect(p, p).toMatch(/^(contest_files|excuse_letters)\/\$\{classId\}\/\$\{studentId\}$/)
    }
  })
})
