/**
 * The Performance tab took 20-22 seconds to open. Nearly all of it was the
 * automatic score post: for EVERY mapped quiz, one after another, it read the
 * gradebook, the class, the roster, the assessment and the attempts, wrote the
 * assessment even when nothing had changed, and then re-ran `syncEntries`
 * (which reads the gradebook, class, roster and assessments again and rewrites
 * every student's entry). About 17 round trips per quiz, in sequence, on every
 * visit -- and because `written` counted every student with an attempt, the
 * page then refetched its own data as well.
 *
 * `syncClassQuizScores` is the one-pass version for a whole class. Pinned
 * here: the shared documents are read once, `syncEntries` runs once and only
 * when something was written, a quiz whose record already matches is not
 * rewritten, and `written` counts only scores that actually changed. The
 * rules each sync applies -- locked periods, kept manual scores, per-quiz
 * failures -- are unchanged and pinned too.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fs = vi.hoisted(() => ({ docs: {}, attempts: [], reads: [], writes: [], failAttemptsFor: null }))

vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/lib/roster', () => ({ fetchUsersByIds: vi.fn() }))
vi.mock('@/lib/gradebook', () => ({ syncEntries: vi.fn() }))
vi.mock('firebase/firestore', () => ({
  doc: (_db, ...path) => path.join('/'),
  collection: (_db, name) => name,
  where: (field, _op, value) => ({ field, value }),
  query: (name, ...filters) => ({ name, filters }),
  serverTimestamp: () => 'SERVER_TS',
  getDoc: async (path) => {
    fs.reads.push(path)
    const data = fs.docs[path]
    return { exists: () => data !== undefined, data: () => data }
  },
  getDocs: async (q) => {
    const quizId = q.filters.find((f) => f.field === 'quiz_id').value
    const classId = q.filters.find((f) => f.field === 'class_id').value
    fs.reads.push(`quiz_attempts?quiz_id=${quizId}`)
    if (fs.failAttemptsFor === quizId) throw new Error('The attempts could not be read.')
    const docs = fs.attempts.filter((a) => a.quiz_id === quizId && a.class_id === classId)
    return { docs: docs.map((a) => ({ data: () => a })) }
  },
  setDoc: async (path, data) => {
    fs.writes.push(path)
    const prev = fs.docs[path] ?? {}
    fs.docs[path] = { ...prev, ...data, scores: { ...(prev.scores ?? {}), ...(data.scores ?? {}) } }
  },
  deleteDoc: async () => {},
}))

const { syncClassQuizScores, recentAutoPost, rememberAutoPost, AUTO_POST_FRESH_MS } =
  await import('./useQuizRecordSync.js')

const CLASS = 'C1'
const students = ['s1', 's2', 's3']

function quiz(id, overrides = {}) {
  return {
    id,
    title: `Quiz ${id}`,
    status: 'published',
    scoring_attempt: 'best',
    questions: [{ id: 'q', points: 10 }],
    class_ids: [CLASS],
    class_mappings: { [CLASS]: { grading_period_id: 'p1', component_id: 'ww' } },
    ...overrides,
  }
}

function attempt(quizId, studentId, score) {
  return {
    quiz_id: quizId, class_id: CLASS, student_id: studentId,
    attempt_number: 1, status: 'graded', total_score: score, total_possible: 10,
  }
}

let updateEntries
const loadStudents = vi.fn(async (ids) => ids.map((id) => ({ id })))

function run(quizzes) {
  return syncClassQuizScores({ classId: CLASS, quizzes, loadStudents, updateEntries })
}

beforeEach(() => {
  fs.docs = {
    [`gradebooks/${CLASS}`]: {
      configured: true,
      periods: [{ id: 'p1', name: 'Quarter 1', locked: false }, { id: 'p2', name: 'Quarter 2', locked: true }],
      components: [{ id: 'ww', name: 'Written Works' }],
    },
    [`classes/${CLASS}`]: { student_ids: students },
  }
  fs.attempts = []
  fs.reads = []
  fs.writes = []
  fs.failAttemptsFor = null
  loadStudents.mockClear()
  updateEntries = vi.fn(async () => {})
})

describe('syncClassQuizScores: one pass for the whole class', () => {
  it('reads the gradebook, the class and the roster once, however many quizzes there are', async () => {
    fs.attempts = [attempt('A', 's1', 8), attempt('B', 's2', 7), attempt('C', 's3', 9)]
    await run([quiz('A'), quiz('B'), quiz('C')])

    expect(fs.reads.filter((p) => p === `gradebooks/${CLASS}`)).toHaveLength(1)
    expect(fs.reads.filter((p) => p === `classes/${CLASS}`)).toHaveLength(1)
    expect(loadStudents).toHaveBeenCalledTimes(1)
  })

  it('re-syncs the students\' entries once at the end, not once per quiz', async () => {
    fs.attempts = [attempt('A', 's1', 8), attempt('B', 's2', 7), attempt('C', 's3', 9)]
    const result = await run([quiz('A'), quiz('B'), quiz('C')])

    expect(updateEntries).toHaveBeenCalledTimes(1)
    expect(updateEntries).toHaveBeenCalledWith(CLASS)
    expect(result.written).toBe(3)
    expect(fs.docs[`gradebooks/${CLASS}/assessments/quiz-A`].scores.s1).toEqual({ status: 'graded', raw_score: 8 })
  })

  it('writes nothing, re-syncs nothing and reports nothing posted when the record already matches', async () => {
    fs.attempts = [attempt('A', 's1', 8), attempt('B', 's2', 7)]
    await run([quiz('A'), quiz('B')])
    fs.writes = []
    updateEntries.mockClear()

    const second = await run([quiz('A'), quiz('B')])

    expect(fs.writes).toEqual([])
    expect(updateEntries).not.toHaveBeenCalled()
    expect(second.written).toBe(0)
    expect(second.wrote).toBe(false)
  })

  it('counts only the scores that changed as posted', async () => {
    fs.attempts = [attempt('A', 's1', 8), attempt('A', 's2', 6)]
    await run([quiz('A')])
    fs.attempts.push(attempt('A', 's3', 9))

    const result = await run([quiz('A')])

    expect(result.written).toBe(1)
    expect(fs.docs[`gradebooks/${CLASS}/assessments/quiz-A`].scores.s3).toEqual({ status: 'graded', raw_score: 9 })
    expect(updateEntries).toHaveBeenCalledTimes(2)
  })

  it('rewrites only the quiz that changed', async () => {
    fs.attempts = [attempt('A', 's1', 8), attempt('B', 's2', 7)]
    await run([quiz('A'), quiz('B')])
    fs.writes = []
    fs.attempts.push(attempt('B', 's3', 5))

    await run([quiz('A'), quiz('B')])

    expect(fs.writes).toEqual([`gradebooks/${CLASS}/assessments/quiz-B`])
  })

  it('still creates the record column for a quiz nobody has taken yet', async () => {
    const result = await run([quiz('A')])

    expect(fs.writes).toEqual([`gradebooks/${CLASS}/assessments/quiz-A`])
    expect(result.written).toBe(0)
    expect(result.wrote).toBe(true)
    expect(updateEntries).toHaveBeenCalledTimes(1)
  })

  it('rewrites the column when the quiz itself changed, even with the same scores', async () => {
    fs.attempts = [attempt('A', 's1', 8)]
    await run([quiz('A')])
    fs.writes = []

    const result = await run([quiz('A', { title: 'Renamed quiz' })])

    expect(fs.writes).toEqual([`gradebooks/${CLASS}/assessments/quiz-A`])
    expect(fs.docs[`gradebooks/${CLASS}/assessments/quiz-A`].title).toBe('Renamed quiz')
    expect(result.wrote).toBe(true)
  })

  it('leaves a score a teacher typed alone and reports it as kept', async () => {
    fs.docs[`gradebooks/${CLASS}/assessments/quiz-A`] = {
      title: 'Quiz A', component_id: 'ww', period_id: 'p1', kind: 'quiz', total_points: 10,
      date_given: null, source_quiz_id: 'A',
      scores: { s1: { status: 'graded', raw_score: 6, manual: true } },
    }
    fs.attempts = [attempt('A', 's1', 9)]

    const result = await run([quiz('A')])

    expect(result.kept).toBe(1)
    expect(result.written).toBe(0)
    expect(fs.writes).toEqual([])
    expect(fs.docs[`gradebooks/${CLASS}/assessments/quiz-A`].scores.s1).toEqual({ status: 'graded', raw_score: 6, manual: true })
  })

  it('skips a quiz mapped to a locked period, names it, and still posts the others', async () => {
    fs.attempts = [attempt('A', 's1', 8), attempt('B', 's1', 7)]
    const locked = quiz('B', { class_mappings: { [CLASS]: { grading_period_id: 'p2', component_id: 'ww' } } })

    const result = await run([quiz('A'), locked])

    expect(result.skipped).toEqual(['Quiz B: Quarter 2 is locked — unlock it to post these scores.'])
    expect(fs.writes).toEqual([`gradebooks/${CLASS}/assessments/quiz-A`])
    expect(result.written).toBe(1)
  })

  it('a quiz that fails does not cost the others their scores', async () => {
    fs.attempts = [attempt('A', 's1', 8), attempt('B', 's1', 7)]
    fs.failAttemptsFor = 'B'

    const result = await run([quiz('A'), quiz('B')])

    expect(result.skipped).toEqual(['Quiz B: The attempts could not be read.'])
    expect(fs.writes).toEqual([`gradebooks/${CLASS}/assessments/quiz-A`])
    expect(updateEntries).toHaveBeenCalledTimes(1)
  })

  it('skips every quiz, by name, when the class has no Grade Config', async () => {
    fs.docs[`gradebooks/${CLASS}`] = { configured: false }

    const result = await run([quiz('A'), quiz('B')])

    expect(result.skipped).toEqual([
      'Quiz A: This class has no Grade Config yet.',
      'Quiz B: This class has no Grade Config yet.',
    ])
    expect(fs.writes).toEqual([])
    expect(updateEntries).not.toHaveBeenCalled()
  })

  it('a failed entries re-sync does not fail the post', async () => {
    fs.attempts = [attempt('A', 's1', 8)]
    updateEntries = vi.fn(async () => { throw new Error('offline') })

    const result = await run([quiz('A')])

    expect(result.written).toBe(1)
    expect(result.skipped).toEqual([])
  })
})

describe('a class that was just synced is not synced again straight away', () => {
  it('remembers a result for a short while, then forgets it', () => {
    const key = 'class-memo|A,B'
    const result = { written: 2, kept: 1, skipped: ['Quiz B: locked'] }
    rememberAutoPost(key, result, 1_000)

    expect(recentAutoPost(key, 1_000 + AUTO_POST_FRESH_MS - 1)).toEqual(result)
    expect(recentAutoPost(key, 1_000 + AUTO_POST_FRESH_MS)).toBeNull()
    expect(recentAutoPost('another-class|A', 1_000)).toBeNull()
  })

  it('keeps the window short, so a new submission is still picked up on a later visit', () => {
    expect(AUTO_POST_FRESH_MS).toBeGreaterThan(0)
    expect(AUTO_POST_FRESH_MS).toBeLessThanOrEqual(5 * 60 * 1000)
  })
})

describe('useAutoPostScores runs the one-pass sync', () => {
  // The hook's effect does not run under static rendering, so its wiring is
  // pinned from the source; the behaviour it relies on is pinned above.
  const source = readFileSync(new URL('./useQuizRecordSync.js', import.meta.url), 'utf8')
  const hook = source.slice(source.indexOf('export function useAutoPostScores'))

  it('posts the whole class in one call instead of one quiz at a time', () => {
    expect(hook).toContain('await syncClassQuizScores({ classId, quizzes })')
    expect(hook).not.toContain('syncQuizToClassRecord(')
  })

  it('checks for a recent run before syncing and records the run after', () => {
    expect(hook.indexOf('recentAutoPost(key)')).toBeGreaterThan(-1)
    expect(hook.indexOf('recentAutoPost(key)')).toBeLessThan(hook.indexOf('syncClassQuizScores('))
    expect(hook).toContain('rememberAutoPost(key, result)')
  })

  it('refreshes the page data only when the sync wrote something', () => {
    expect(hook).toContain('if (result.wrote)')
    expect(hook).not.toContain('if (written > 0)')
  })
})
