/**
 * The quiz editor lets a teacher give a quiz to specific students, before and
 * after publishing. The helpers are tested in lib/quizAssignment.test.js; this
 * pins that the two save paths and the record sync use them -- the screen is
 * a 3,000-line page, so the wiring is read from its source, as
 * quizUnlimitedAttempts.test.js does.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
const page = read('./quizzes.$quizId.jsx')
const sync = read('../../hooks/useQuizRecordSync.js')

const body = (name) => {
  const at = page.indexOf(`function ${name}(`)
  return at < 0 ? '' : page.slice(at, page.indexOf('\n}\n', at))
}

describe('Assign To in the quiz editor', () => {
  it('is offered in the draft builder and in the published Quiz Settings panel', () => {
    expect(body('BuilderForm')).toMatch(/<AssignToField/)
    expect(body('LiveSettings')).toMatch(/<AssignToField/)
  })

  it('the draft save writes assigned_to from the choice', () => {
    expect(body('BuilderForm')).toMatch(/assigned_to: assignmentPayload\(settings\.assign_mode, settings\.assigned_students, assignedRoster\)/)
  })

  it('publishing refuses specific students with nobody chosen', () => {
    expect(body('BuilderForm')).toMatch(/if \(assignWarning\) \{\s*\n\s*refusePublish\(assignWarning\)/)
  })

  it('a published quiz can change who it is for, and tells newly added students', () => {
    const live = body('LiveSettings')
    expect(live).toMatch(/assigned_to: nextAssignedTo/)
    expect(live).toMatch(/assignmentProblem\(assignMode, assignedStudents, liveRoster\)/)
    expect(live).toMatch(/notifyQuizPublished\(quiz\.id\)/)
  })

  it('offers both choices', () => {
    const field = body('AssignToField')
    // Title Case since the 2026-12-12 redesign (owner: "Specific Students Only").
    expect(field).toMatch(/Everyone in These Classes/)
    expect(field).toMatch(/Specific Students Only/)
  })
})

describe('the class record', () => {
  it('scores and counts as not taken only the students the quiz was given to', () => {
    expect(sync).toMatch(/students: students\.filter\(\(s\) => assignedToStudent\(quiz, s\.student_id \?\? s\.id\)\)/)
  })
})

describe('deadlines: one Closes date, or one per class, never both', () => {
  it('both save paths write through deadlineFields', () => {
    expect(body('BuilderForm')).toMatch(/\.\.\.deadlineWrite,/)
    expect(body('LiveSettings')).toMatch(/\.\.\.nextDeadlines,/)
  })

  it('the per-class rows replace Closes rather than sitting under it', () => {
    // The draft editor says it in the 2026-12-12 redesign's words, in place
    // of the Closes box; the live panel keeps its sentence.
    expect(body('BuilderForm')).toMatch(/perClassActive \? \([\s\S]{0,400}?>Set for Each Class Below<\/p>/)
    expect(body('LiveSettings')).toMatch(/perClassActive \? \(\s*\n\s*<p[^>]*>Set per class below\.<\/p>/)
    for (const name of ['BuilderForm', 'LiveSettings']) expect(body(name)).toMatch(/<PerClassToggle/)
    expect(body('ClassDeadlines')).not.toMatch(/Uses Closes date/)
  })
})
