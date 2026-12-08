import { describe, expect, it } from 'vitest'
import { recordItems, riskTier, shortReasons } from './riskPanel'

describe('riskTier -- the badge a scored student gets, from the score', () => {
  const scored = (score, atRisk = false) => ({ status: 'scored', score, atRisk })

  it('High from 50% (the backend flag), Moderate from 35%, Low below', () => {
    expect(riskTier(scored(0.81, true))).toBe('high')
    expect(riskTier(scored(0.5))).toBe('high')
    expect(riskTier(scored(0.4999))).toBe('medium')
    expect(riskTier(scored(0.35))).toBe('medium')
    expect(riskTier(scored(0.3499))).toBe('low')
    expect(riskTier(scored(0))).toBe('low')
  })

  it('a student the backend flagged is High whatever the number says', () => {
    expect(riskTier(scored(0.2, true))).toBe('high')
  })

  it('a student the model could not score gets no badge at all', () => {
    expect(riskTier({ status: 'insufficient_data', score: 0.75, atRisk: true })).toBeNull()
    expect(riskTier(null)).toBeNull()
  })
})

describe('shortReasons -- the one plain line under a name', () => {
  const evidence = { work: { missing: 4, submitted: 2 } }

  it('words each factor plainly, in the order the backend ranked them, at most three', () => {
    const signals = [
      { code: 'attendance_low', value: 0.44 },
      { code: 'work_not_submitted', value: 0.66 },
      { code: 'quiz_scores_falling', value: -25 },
      { code: 'quiz_average_low', value: 18 },
    ]
    expect(shortReasons(signals, evidence)).toEqual(['Attendance 44%', '4 missing items', 'Quiz scores dropping'])
  })

  it('leaves the grade out -- the popup shows it beside the reasons', () => {
    const signals = [{ code: 'grade_low', value: 65 }, { code: 'attendance_falling', value: -0.25 }]
    expect(shortReasons(signals, evidence)).toEqual(['Attendance dropping'])
  })

  it('counts missing work from the record, and falls back to the share when there is no count', () => {
    expect(shortReasons([{ code: 'work_not_submitted', value: 0.5 }], { work: { missing: 1 } })).toEqual(['1 missing item'])
    expect(shortReasons([{ code: 'work_not_submitted', value: 0.5 }], null)).toEqual(['50% of work not submitted'])
  })

  it('quiz average reads as a percentage', () => {
    expect(shortReasons([{ code: 'quiz_average_low', value: 39.6 }], null)).toEqual(['Quiz average 40%'])
  })

  it('ignores a factor it has no words for, and gives nothing for no factors', () => {
    expect(shortReasons([{ code: 'something_new', value: 1 }], null)).toEqual([])
    expect(shortReasons(undefined, null)).toEqual([])
  })
})

describe('recordItems -- the records behind a score, one per list line', () => {
  it('splits the records sentence into its parts', () => {
    const evidence = {
      attendance: { marks: 8, held_sessions: 8 },
      quizzes: { gradedQuizzes: 3 },
      work: { missing: 0, attempted: 3, submitted: 3 },
    }
    expect(recordItems(evidence)).toEqual([
      '8 attendance marks of 8 held sessions',
      '3 graded quizzes',
      '0 of 6 due items missing (3 quizzes attempted; may be ungraded)',
    ])
  })

  it('keeps the qualifiers on the part they belong to', () => {
    const evidence = { attendance: { marks: 4, held_sessions: 5, not_recorded: 1 }, quizzes: { gradedQuizzes: 1, awaitingGrading: 2 }, work: {} }
    expect(recordItems(evidence)).toEqual([
      '4 attendance marks of 5 held sessions (1 not recorded)',
      '1 graded quiz (2 awaiting grading)',
      'no work due yet',
    ])
  })

  it('is empty when there is no record to describe', () => {
    expect(recordItems(null)).toEqual([])
  })
})
