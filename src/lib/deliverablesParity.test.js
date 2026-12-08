/**
 * Cross-repo parity for "Up next": the mobile dashboard now shows the same
 * panel (activklass-mobile src/components/upnext/), built on a TypeScript port
 * of this repo's lib/deliverables.js -- tasks, sorting and bucket() as well as
 * the quiz half portParity.test.js already holds. One item must land in the
 * same section with the same chip sentence on both clients.
 */
import { describe, expect, it } from 'vitest'
import * as web from './deliverables'
import * as mobile from '../../../activklass-mobile/src/lib/deliverables.ts'

const NOW = new Date(2026, 10, 4, 10, 0).getTime() // Wed 4 Nov 2026, 10:00 local
const at = (d, h = 23, m = 59) => {
  const x = new Date(2026, 10, d, h, m)
  const p = (n) => String(n).padStart(2, '0')
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`
}

const TASKS = [
  { id: 't1', class_id: 'c1', kind: 'assignment', title: 'Essay', due_at: at(4) },
  { id: 't2', class_id: 'c1', kind: 'activity', title: 'Lab', due_at: at(2) },
  { id: 't3', class_id: 'c1', kind: 'exam', title: 'Paper exam', opens_at: at(9, 8, 0), due_at: at(9) },
  { id: 't4', class_id: 'c1', kind: 'homework', title: 'Odd kind' },
  { id: 't5', class_id: 'c1', kind: 'assignment', title: 'Next week', due_at: at(8) },
  { id: 't6', class_id: 'c1', kind: 'assignment', title: 'Far', due_at: at(28) },
]
const SUBMISSIONS = [
  null,
  { submitted_at: new Date(2026, 10, 3, 9, 0) },
  { submitted_at: new Date(2026, 10, 5, 9, 0) }, // after t1's deadline: late
]
const QUIZZES = [
  { id: 'q1', title: 'Open', status: 'published', closes_at: at(6) },
  { id: 'q2', title: 'Closed by date', status: 'published', closes_at: at(1) },
  { id: 'q3', title: 'Closed by hand', status: 'closed', closes_at: at(20) },
  { id: 'q4', title: 'Undated', status: 'published' },
  { id: 'q5', title: 'Not yet', status: 'published', opens_at: at(10, 8, 0), closes_at: at(12) },
]

describe('tasks read the same on both clients', () => {
  for (const task of TASKS) {
    for (const submission of SUBMISSIONS) {
      it(`${task.title} with ${submission ? 'a submission' : 'none'}`, () => {
        const w = web.fromTask(task, { className: 'X', now: NOW, submission })
        const m = mobile.fromTask(task, { className: 'X', now: NOW, submission })
        expect(m.kind).toBe(w.kind)
        expect(m.title).toBe(w.title)
        expect(m.state).toBe(w.state)
        expect(mobile.describeWindow(m, NOW)).toBe(web.describeWindow(w, NOW))
      })
    }
  }
})

describe('Up next sections are the same on both clients', () => {
  it('bucket() puts every item in the same section, in the same order', () => {
    const w = [
      ...TASKS.map((t) => web.fromTask(t, { now: NOW })),
      ...QUIZZES.map((q) => web.fromQuiz(q, { classId: 'c1', now: NOW })),
      web.fromQuiz({ id: 'q6', title: 'Done', status: 'published' }, { classId: 'c1', attempts: [{ status: 'graded', attempt_number: 1 }], now: NOW }),
    ]
    const m = [
      ...TASKS.map((t) => mobile.fromTask(t, { now: NOW })),
      ...QUIZZES.map((q) => mobile.fromQuiz(q, { classId: 'c1', now: NOW })),
      mobile.fromQuiz({ id: 'q6', title: 'Done', status: 'published' }, { classId: 'c1', attempts: [{ status: 'graded', attempt_number: 1 }], now: NOW }),
    ]
    const ids = (b) => Object.fromEntries(Object.entries(b).map(([k, list]) => [k, list.map((d) => `${d.source}:${d.id}`)]))
    expect(ids(mobile.bucket(m, NOW))).toEqual(ids(web.bucket(w, NOW)))
  })

  it('assignedToStudent agrees', () => {
    for (const assigned_to of [undefined, 'all', ['s1'], ['s2'], []]) {
      expect(mobile.assignedToStudent({ assigned_to }, 's1')).toBe(web.assignedToStudent({ assigned_to }, 's1'))
    }
  })

  it('the kind labels match', () => {
    expect(mobile.KIND_LABEL).toEqual({ ...web.KIND_LABEL })
  })
})
