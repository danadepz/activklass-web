/**
 * Per-class quiz deadlines: one quiz, several classes, each with its own
 * closing date. The reading side lives in ./quizAttempts.js (shared with
 * mobile), the editing side in ./classDeadlines.js (teacher screen only).
 */
import { describe, expect, it } from 'vitest'
import {
  canStart,
  classDeadline,
  hasClassDeadlines,
  latestDeadline,
  lifecycleOf,
  quizForClass,
  studentAccessStatus,
} from './quizAttempts.js'
import {
  classDeadlinesForForm,
  classDeadlinesPayload,
  classDeadlinesProblem,
  deadlineFields,
  setClassDeadline,
  startPerClass,
  usesPerClassDeadlines,
  withoutPassedDeadlines,
} from './classDeadlines.js'
import { feedbackProblem, feedbackVisibility, RELEASE_AFTER_CLOSE } from './quizFeedback.js'
import { fromQuiz } from './deliverables.js'

const NOW = new Date('2026-12-10T12:00').getTime()

// Section A closed yesterday, section B has until next week, C uses the shared date.
const quiz = {
  id: 'q1',
  status: 'published',
  class_ids: ['A', 'B', 'C'],
  closes_at: '2026-12-11T17:00',
  class_deadlines: { A: '2026-12-09T17:00', B: '2026-12-17T17:00' },
}

describe('classDeadline', () => {
  it("returns the class's own deadline, else the quiz-wide one", () => {
    expect(classDeadline(quiz, 'A')).toBe('2026-12-09T17:00')
    expect(classDeadline(quiz, 'B')).toBe('2026-12-17T17:00')
    expect(classDeadline(quiz, 'C')).toBe('2026-12-11T17:00')
    expect(classDeadline(quiz, null)).toBe('2026-12-11T17:00')
  })

  it('reads a quiz saved before the map existed exactly as before', () => {
    const old = { closes_at: '2026-12-11T17:00', class_ids: ['A'] }
    expect(classDeadline(old, 'A')).toBe('2026-12-11T17:00')
    expect(classDeadline({ class_ids: ['A'] }, 'A')).toBeNull()
    expect(quizForClass(old, 'A')).toBe(old)
  })

  it('quizForClass swaps in the class deadline and leaves the rest alone', () => {
    const forA = quizForClass(quiz, 'A')
    expect(forA.closes_at).toBe('2026-12-09T17:00')
    expect(forA.id).toBe('q1')
    expect(quiz.closes_at).toBe('2026-12-11T17:00')
  })
})

describe('the student gate follows their own class', () => {
  it('canStart refuses a class whose deadline has passed and lets the others in', () => {
    expect(canStart({ quiz, studentId: 's1', classId: 'A', now: NOW })).toEqual({ ok: false, reason: 'closed' })
    expect(canStart({ quiz, studentId: 's1', classId: 'B', now: NOW }).ok).toBe(true)
    expect(canStart({ quiz, studentId: 's1', classId: 'C', now: NOW }).ok).toBe(true)
  })

  it('a later class deadline keeps that class open after the shared date', () => {
    const after = new Date('2026-12-12T12:00').getTime()
    expect(canStart({ quiz, studentId: 's1', classId: 'B', now: after }).ok).toBe(true)
    expect(canStart({ quiz, studentId: 's1', classId: 'C', now: after }).reason).toBe('closed')
  })

  it('studentAccessStatus agrees with canStart', () => {
    expect(studentAccessStatus({ quiz, studentId: 's1', classId: 'A', now: NOW })).toBe('closed')
    expect(studentAccessStatus({ quiz, studentId: 's1', classId: 'B', now: NOW })).toBe('open')
  })

  it("the deliverable's due date is the class's own", () => {
    expect(fromQuiz(quiz, { classId: 'A', now: NOW }).state).toBe('closed')
    expect(fromQuiz(quiz, { classId: 'B', now: NOW }).dueAt.getTime()).toBe(new Date('2026-12-17T17:00').getTime())
  })
})

describe("the teacher's view of the whole quiz", () => {
  it('latestDeadline is the last class to close, or null if any class never closes', () => {
    expect(latestDeadline(quiz)).toBe('2026-12-17T17:00')
    expect(latestDeadline({ ...quiz, closes_at: null })).toBeNull()
    expect(latestDeadline({ ...quiz, closes_at: null, class_deadlines: { A: '2026-12-09T17:00', B: '2026-12-17T17:00', C: '2026-12-12T17:00' } }))
      .toBe('2026-12-17T17:00')
  })

  it('lifecycleOf stays ongoing until the last class has closed', () => {
    expect(lifecycleOf(quiz, NOW)).toBe('ongoing')
    expect(lifecycleOf(quiz, new Date('2026-12-18T00:00').getTime())).toBe('past')
  })

  it('hasClassDeadlines only when a class differs from the shared date', () => {
    expect(hasClassDeadlines(quiz)).toBe(true)
    expect(hasClassDeadlines({ ...quiz, class_deadlines: {} })).toBe(false)
    expect(hasClassDeadlines({ ...quiz, class_deadlines: { A: quiz.closes_at } })).toBe(false)
    // A class no longer assigned does not count.
    expect(hasClassDeadlines({ ...quiz, class_ids: ['C'] })).toBe(false)
  })
})

describe('results released when the quiz closes', () => {
  const afterClose = { ...quiz, feedback_release: RELEASE_AFTER_CLOSE }

  it("open on the student's own class deadline", () => {
    expect(feedbackVisibility({ quiz: quizForClass(afterClose, 'A'), now: NOW }).released).toBe(true)
    expect(feedbackVisibility({ quiz: quizForClass(afterClose, 'B'), now: NOW }).released).toBe(false)
  })

  it('need a deadline for every assigned class', () => {
    expect(feedbackProblem(afterClose)).toBeNull()
    expect(feedbackProblem({ ...afterClose, closes_at: null })).toMatch(/closing date/)
    expect(feedbackProblem({ ...afterClose, closes_at: null, class_deadlines: { A: '2026-12-09T17:00', B: '2026-12-17T17:00', C: '2026-12-12T17:00' } })).toBeNull()
  })
})

describe('editing the map', () => {
  it('setting one class never touches another', () => {
    const before = { A: '2026-12-09T17:00', B: '2026-12-17T17:00' }
    const after = setClassDeadline(before, 'A', '2026-12-20T08:00')
    expect(after).toEqual({ A: '2026-12-20T08:00', B: '2026-12-17T17:00' })
    expect(before.A).toBe('2026-12-09T17:00')
  })

  it('clearing a class removes its entry so it uses the shared date again', () => {
    expect(setClassDeadline({ A: 'x', B: 'y' }, 'A', '')).toEqual({ B: 'y' })
  })

  it('the form copy trims seconds and drops blanks', () => {
    expect(classDeadlinesForForm({ class_deadlines: { A: '2026-12-09T17:00:00', B: '', C: null } }))
      .toEqual({ A: '2026-12-09T17:00' })
    expect(classDeadlinesForForm({})).toEqual({})
  })

  it('the payload keeps only classes still assigned', () => {
    expect(classDeadlinesPayload({ A: 'x', B: 'y', Z: 'z' }, ['A', 'B'])).toEqual({ A: 'x', B: 'y' })
    expect(classDeadlinesPayload(undefined, ['A'])).toEqual({})
  })

  it('reopening drops only the class deadlines already behind us', () => {
    expect(withoutPassedDeadlines(quiz.class_deadlines, NOW)).toEqual({ B: '2026-12-17T17:00' })
  })

  it('a class deadline must come after the quiz opens', () => {
    const map = { A: '2026-12-01T08:00' }
    expect(classDeadlinesProblem({ opensAt: '2026-12-02T08:00', map, classIds: ['A'] })).toMatch(/after the quiz opens/)
    expect(classDeadlinesProblem({ opensAt: '2026-11-30T08:00', map, classIds: ['A'] })).toBeNull()
    expect(classDeadlinesProblem({ opensAt: '', map, classIds: ['A'] })).toBeNull()
    // An unassigned class's leftover entry is not judged.
    expect(classDeadlinesProblem({ opensAt: '2026-12-02T08:00', map, classIds: ['B'] })).toBeNull()
  })
})

describe('one deadline, or one per class -- never both', () => {
  const ids = ['A', 'B']

  it('one deadline writes closes_at and clears any per-class dates', () => {
    expect(deadlineFields({ perClass: false, closesAt: '2026-12-11T17:00', map: { A: 'x' }, classIds: ids }))
      .toEqual({ closes_at: '2026-12-11T17:00', class_deadlines: {} })
    expect(deadlineFields({ perClass: false, closesAt: '', map: {}, classIds: ids }))
      .toEqual({ closes_at: null, class_deadlines: {} })
  })

  it('per class writes each class, and the last of them as closes_at for clients that read only that', () => {
    expect(deadlineFields({ perClass: true, closesAt: '2026-12-11T17:00', map: { A: '2026-12-09T17:00', B: '2026-12-17T17:00', Z: 'z' }, classIds: ids }))
      .toEqual({ closes_at: '2026-12-17T17:00', class_deadlines: { A: '2026-12-09T17:00', B: '2026-12-17T17:00' } })
  })

  it('a client reading only closes_at is refused after the last class closes', () => {
    const quiz = { status: 'published', class_ids: ids, ...deadlineFields({ perClass: true, closesAt: '', map: { A: '2026-12-09T17:00', B: '2026-12-17T17:00' }, classIds: ids }) }
    const { class_deadlines: _ignored, ...oldClientView } = quiz
    expect(canStart({ quiz: oldClientView, attempts: [], studentId: 's1', now: new Date('2026-12-20T00:00').getTime() }).ok).toBe(false)
  })

  it('a blank class row under per class means no deadline for that class', () => {
    const fields = deadlineFields({ perClass: true, closesAt: '2026-12-11T17:00', map: { A: '2026-12-09T17:00' }, classIds: ids })
    const quiz = { class_ids: ids, ...fields }
    expect(classDeadline(quiz, 'A')).toBe('2026-12-09T17:00')
    expect(classDeadline(quiz, 'B')).toBeNull()
    expect(latestDeadline(quiz)).toBeNull()
  })

  it('per class falls back to one deadline when only one class is left', () => {
    expect(deadlineFields({ perClass: true, closesAt: '2026-12-11T17:00', map: { A: 'x' }, classIds: ['A'] }))
      .toEqual({ closes_at: '2026-12-11T17:00', class_deadlines: {} })
  })

  it('ticking the box starts every class on the Closes date already typed', () => {
    expect(startPerClass({ B: '2026-12-17T17:00' }, ids, '2026-12-11T17:00'))
      .toEqual({ A: '2026-12-11T17:00', B: '2026-12-17T17:00' })
    expect(startPerClass({}, ids, '')).toEqual({})
  })

  it('the editor opens in per-class mode only for a shared quiz with class dates', () => {
    expect(usesPerClassDeadlines({ class_ids: ids, class_deadlines: { A: 'x' } })).toBe(true)
    expect(usesPerClassDeadlines({ class_ids: ids, class_deadlines: {} })).toBe(false)
    expect(usesPerClassDeadlines({ class_ids: ['A'], class_deadlines: { A: 'x' } })).toBe(false)
    expect(usesPerClassDeadlines({ class_ids: ids })).toBe(false)
  })
})
