import { describe, expect, it } from 'vitest'
import { closingSoon, expectedStudents, nextDeadlineMs, quizListNotes, quizListSummary, quizProgress } from './quizListStats.js'

const NOW = new Date(2026, 11, 12, 10, 0).getTime() // Sat 12 Dec 2026, 10:00 local

const classes = [
  { id: 'A', student_ids: ['s1', 's2', 's3'], dropped_student_ids: ['s3'] },
  { id: 'B', student_ids: ['s4', 's5'] },
  { id: 'C', student_ids: ['s9'] },
]
const quiz = (over = {}) => ({ id: 'q1', status: 'published', class_ids: ['A', 'B'], ...over })
const att = (student_id, over = {}) => ({
  quiz_id: 'q1', student_id, status: 'graded', attempt_number: 1, total_score: 8, total_possible: 10, ...over,
})

describe('expectedStudents', () => {
  it('is the assigned classes without dropped students', () => {
    expect(expectedStudents(quiz(), classes).sort()).toEqual(['s1', 's2', 's4', 's5'])
  })
  it('narrows to the quiz\'s own list when it was given to specific students', () => {
    expect(expectedStudents(quiz({ assigned_to: ['s2', 's5', 's9'] }), classes).sort()).toEqual(['s2', 's5'])
  })
  it('is empty for a quiz with no class', () => {
    expect(expectedStudents(quiz({ class_ids: [] }), classes)).toEqual([])
  })
  it('reads a quiz saved with only the legacy class_id', () => {
    const legacy = { id: 'q1', status: 'published', class_id: 'B' }
    expect(expectedStudents(legacy, classes).sort()).toEqual(['s4', 's5'])
  })
})

describe('quizProgress', () => {
  it('counts students, not attempts, and ignores attempts still in progress', () => {
    const p = quizProgress({
      quiz: quiz(),
      classes,
      attempts: [
        att('s1'), att('s1', { attempt_number: 2, total_score: 10 }),
        att('s2', { status: 'in_progress', total_score: null }),
        att('s4', { total_score: 5 }),
      ],
    })
    expect(p).toMatchObject({ expected: 4, submitted: 2 })
  })

  it('averages each student\'s mark under the quiz\'s scoring policy', () => {
    const attempts = [att('s1', { total_score: 6 }), att('s1', { attempt_number: 2, total_score: 10 }), att('s4', { total_score: 5 })]
    // Best: s1 10/10, s4 5/10 -> 75. First: s1 6/10, s4 5/10 -> 55.
    expect(quizProgress({ quiz: quiz(), classes, attempts }).average).toBe(75)
    expect(quizProgress({ quiz: quiz({ scoring_attempt: 'first' }), classes, attempts }).average).toBe(55)
  })

  it('counts attempts waiting on essay marking and leaves them out of the average', () => {
    const p = quizProgress({
      quiz: quiz(),
      classes,
      attempts: [att('s1', { status: 'submitted', total_score: 3 }), att('s4', { has_essays_pending: true }), att('s5', { total_score: 9 })],
    })
    expect(p).toEqual({ expected: 4, submitted: 3, toMark: 2, average: 90 })
  })

  it('ignores attempts from another quiz, a dropped student or a student not on the list', () => {
    const p = quizProgress({
      quiz: quiz({ assigned_to: ['s1'] }),
      classes,
      attempts: [att('s1'), att('s3'), att('s4'), att('s1', { quiz_id: 'other' })],
    })
    expect(p).toEqual({ expected: 1, submitted: 1, toMark: 0, average: 80 })
  })

  it('has no average before anyone has a mark', () => {
    expect(quizProgress({ quiz: quiz(), classes, attempts: [] })).toEqual({ expected: 4, submitted: 0, toMark: 0, average: null })
  })
})

describe('closing soon', () => {
  it('takes the earliest class deadline still ahead', () => {
    const q = quiz({ class_deadlines: { A: '2026-12-13T17:00', B: '2026-12-20T17:00' } })
    expect(nextDeadlineMs(q, NOW)).toBe(new Date('2026-12-13T17:00').getTime())
  })
  it('flags an open quiz due within 48 hours, and not one due later', () => {
    expect(closingSoon(quiz({ closes_at: '2026-12-14T09:00' }), NOW)).toBe(true)
    expect(closingSoon(quiz({ closes_at: '2026-12-14T11:00' }), NOW)).toBe(false)
  })
  it('never flags a draft or a quiz with no deadline', () => {
    expect(closingSoon(quiz({ status: 'draft', closes_at: '2026-12-13T09:00' }), NOW)).toBe(false)
    expect(closingSoon(quiz(), NOW)).toBe(false)
  })
})

describe('quizListSummary', () => {
  const quizzes = [
    quiz({ id: 'a', closes_at: '2026-12-13T09:00' }),
    quiz({ id: 'b' }),
    quiz({ id: 'c', status: 'draft' }),
    quiz({ id: 'd', status: 'closed' }),
  ]
  it('counts open, closing soon and drafts', () => {
    expect(quizListSummary({ quizzes, now: NOW })).toEqual({ openNow: 2, closingSoon: 1, drafts: 1, toMark: null })
  })
  it('adds up attempts to mark across published quizzes once attempts are known', () => {
    const progressById = { a: { toMark: 2 }, d: { toMark: 3 }, c: { toMark: 9 } }
    expect(quizListSummary({ quizzes, progressById, now: NOW }).toMark).toBe(5)
  })
})

describe('quizListNotes', () => {
  const quizzes = [
    quiz({ id: 'a', class_ids: ['A', 'B'], class_deadlines: { A: '2026-12-13T09:00', B: '2026-12-13T17:00' } }),
    quiz({ id: 'b', class_ids: ['B', 'C'], closes_at: '2026-12-12T15:00' }),
    quiz({ id: 'c', status: 'draft', class_ids: ['D'], closes_at: '2026-12-12T11:00' }),
    quiz({ id: 'd', status: 'closed', class_ids: ['E'] }),
  ]
  it('counts the classes open quizzes reach, each once, and leaves drafts and closed ones out', () => {
    expect(quizListNotes({ quizzes, now: NOW }).openClasses).toBe(3)
  })
  it('names the soonest deadline among quizzes closing within 48 hours', () => {
    expect(quizListNotes({ quizzes, now: NOW }).nextClosingMs).toBe(new Date('2026-12-12T15:00').getTime())
    expect(quizListNotes({ quizzes: [quiz({ closes_at: '2026-12-20T09:00' })], now: NOW }).nextClosingMs).toBeNull()
  })
  it('counts quizzes with something to mark, never a draft, and nothing before attempts load', () => {
    expect(quizListNotes({ quizzes, now: NOW }).toMarkQuizzes).toBeNull()
    const progressById = { a: { toMark: 2 }, b: { toMark: 0 }, c: { toMark: 4 }, d: { toMark: 1 } }
    expect(quizListNotes({ quizzes, progressById, now: NOW }).toMarkQuizzes).toBe(2)
  })
})
