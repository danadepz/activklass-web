/**
 * Assigning a quiz to specific students (lib/quizAssignment.js), and that the
 * readers already honour what it stores.
 */
import { describe, expect, it } from 'vitest'
import {
  ASSIGN_ALL,
  ASSIGN_STUDENTS,
  assignedStudentIds,
  assignmentMode,
  assignmentPayload,
  assignmentProblem,
  describeAssignedTo,
  rosterIds,
  toggleStudent,
} from './quizAssignment.js'
import { canStart } from './quizAttempts.js'
import { assignedToStudent } from './deliverables.js'

const classes = [
  { id: 'A', student_ids: ['s1', 's2', 's3'], dropped_student_ids: ['s3'] },
  { id: 'B', student_ids: ['s4', 's2'] },
]

describe('reading the stored value', () => {
  it('everyone when absent or "all", specific students for a list', () => {
    expect(assignmentMode(undefined)).toBe(ASSIGN_ALL)
    expect(assignmentMode('all')).toBe(ASSIGN_ALL)
    expect(assignmentMode(['s1'])).toBe(ASSIGN_STUDENTS)
    expect(assignmentMode([])).toBe(ASSIGN_STUDENTS)
  })

  it('the chosen ids, sorted and without repeats or blanks', () => {
    expect(assignedStudentIds(['s2', 's1', 's2', '', null])).toEqual(['s1', 's2'])
    expect(assignedStudentIds('all')).toEqual([])
  })
})

describe('editing', () => {
  it('ticks and unticks one student', () => {
    expect(toggleStudent(['s2'], 's1')).toEqual(['s1', 's2'])
    expect(toggleStudent(['s1', 's2'], 's1')).toEqual(['s2'])
  })

  it('the roster is every class, dropped students left out', () => {
    expect([...rosterIds(classes)].sort()).toEqual(['s1', 's2', 's4'])
  })
})

describe('saving', () => {
  const roster = rosterIds(classes)

  it('"everyone" stores all, whatever was ticked before', () => {
    expect(assignmentPayload(ASSIGN_ALL, ['s1'], roster)).toBe('all')
  })

  it('specific students store the list', () => {
    expect(assignmentPayload(ASSIGN_STUDENTS, ['s4', 's1'], roster)).toEqual(['s1', 's4'])
  })

  it('drops a student no longer on any assigned class', () => {
    // s9 left with a class that was unticked; s3 was dropped from A.
    expect(assignmentPayload(ASSIGN_STUDENTS, ['s1', 's9', 's3'], roster)).toEqual(['s1'])
    expect(assignmentPayload(ASSIGN_STUDENTS, ['s9'], null)).toEqual(['s9'])
  })

  it('refuses specific students with nobody chosen', () => {
    expect(assignmentProblem(ASSIGN_STUDENTS, [], roster)).toMatch(/at least one student/)
    expect(assignmentProblem(ASSIGN_STUDENTS, ['s9'], roster)).toMatch(/at least one student/)
    expect(assignmentProblem(ASSIGN_STUDENTS, ['s1'], roster)).toBeNull()
    expect(assignmentProblem(ASSIGN_ALL, [], roster)).toBeNull()
  })

  it('describes the choice', () => {
    expect(describeAssignedTo('all', 2)).toBe('Everyone in 2 classes')
    expect(describeAssignedTo(undefined)).toBe('Everyone in the class')
    expect(describeAssignedTo(['s1'])).toBe('1 student')
    expect(describeAssignedTo(['s1', 's2'])).toBe('2 students')
  })
})

describe('what the stored list does', () => {
  const quiz = { status: 'published', class_ids: ['A'], assigned_to: assignmentPayload(ASSIGN_STUDENTS, ['s1'], rosterIds(classes)) }

  it('only a chosen student may start it', () => {
    expect(canStart({ quiz, studentId: 's1' }).ok).toBe(true)
    expect(canStart({ quiz, studentId: 's2' })).toEqual({ ok: false, reason: 'not_assigned' })
  })

  it('only a chosen student sees it in Up next', () => {
    expect(assignedToStudent(quiz, 's1')).toBe(true)
    expect(assignedToStudent(quiz, 's2')).toBe(false)
  })

  it('switching back to everyone opens it to the class again', () => {
    const all = { ...quiz, assigned_to: assignmentPayload(ASSIGN_ALL, ['s1']) }
    expect(canStart({ quiz: all, studentId: 's2' }).ok).toBe(true)
  })
})
