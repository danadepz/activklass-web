import { describe, expect, it } from 'vitest'
import { missingText, popupReasons, recordItems, riskTier, shortReasons, summarizeRisk } from './riskPanel'

const scored = (score, atRisk = score >= 0.5) => ({ status: 'scored', score, atRisk })

describe('riskTier -- the layout guide bands: flagged from 50%, then Low / Moderate / High', () => {
  it('Low 50-64%, Moderate 65-79%, High 80% and up', () => {
    expect(riskTier(scored(0.5))).toBe('low')
    expect(riskTier(scored(0.6499))).toBe('low')
    expect(riskTier(scored(0.65))).toBe('medium')
    expect(riskTier(scored(0.7999))).toBe('medium')
    expect(riskTier(scored(0.8))).toBe('high')
    expect(riskTier(scored(0.97))).toBe('high')
  })

  it('a scored student under 50% is not flagged and gets no level', () => {
    expect(riskTier(scored(0.4999))).toBeNull()
    expect(riskTier(scored(0.2))).toBeNull()
  })

  it('a student the backend flagged is at least Low, whatever the number says', () => {
    expect(riskTier({ status: 'scored', score: 0.42, atRisk: true })).toBe('low')
    expect(riskTier({ status: 'scored', score: null, atRisk: true })).toBe('low')
  })

  it('a student without enough records gets no level at all', () => {
    expect(riskTier({ status: 'insufficient_data', score: 0.9, atRisk: true })).toBeNull()
    expect(riskTier(null)).toBeNull()
  })
})

describe('summarizeRisk -- the one reading the card, the chips and the list share', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ student_id: id }))
  const data = {
    a: scored(0.55),
    b: scored(0.9),
    c: scored(0.7),
    d: scored(0.85),
    e: scored(0.3), // scored, not flagged
    f: { status: 'insufficient_data', score: null, atRisk: false },
    // g: no result at all
  }
  const out = summarizeRisk(rows, data)

  it('counts each level; All is every flagged student', () => {
    expect(out.counts).toEqual({ all: 4, high: 2, medium: 1, low: 1 })
  })

  it('lists High first, then Moderate, then Low, highest score first within a level', () => {
    expect(out.flagged.map((x) => x.row.student_id)).toEqual(['b', 'd', 'c', 'a'])
    expect(out.flagged.map((x) => x.tier)).toEqual(['high', 'high', 'medium', 'low'])
  })

  it('keeps not-flagged and not-scored students out of the counts; not-scored are listed apart', () => {
    expect(out.flagged.some((x) => x.row.student_id === 'e')).toBe(false)
    expect(out.notScored.map((x) => x.row.student_id)).toEqual(['f'])
  })

  it('copes with no data yet', () => {
    expect(summarizeRisk(rows, undefined).counts).toEqual({ all: 0, high: 0, medium: 0, low: 0 })
  })
})

describe('shortReasons -- the plain line under a name', () => {
  const evidence = { attendance: { held_sessions: 5, absent: 3 }, work: { missing: 4, submitted: 2 } }

  it('says absences in sessions when the record has them, at most three reasons', () => {
    const signals = [
      { code: 'attendance_low', value: 0.4 },
      { code: 'work_not_submitted', value: 0.66 },
      { code: 'quiz_scores_falling', value: -25 },
      { code: 'quiz_average_low', value: 18 },
    ]
    expect(shortReasons(signals, evidence)).toEqual(['Absent 3 of 5 sessions', '4 missing items', 'Quiz scores dropping'])
  })

  it('falls back to the attendance rate when absences are not known or there are none', () => {
    expect(shortReasons([{ code: 'attendance_low', value: 0.44 }], null)).toEqual(['Attendance 44%'])
    expect(shortReasons([{ code: 'attendance_low', value: 0.7 }], { attendance: { held_sessions: 5, absent: 0 } }))
      .toEqual(['Attendance 70%'])
  })

  it('leaves the grade out -- the popup shows it', () => {
    expect(shortReasons([{ code: 'grade_low', value: 65 }, { code: 'attendance_falling', value: -0.25 }], evidence))
      .toEqual(['Attendance dropping'])
  })

  it('counts one missing item in the singular, and falls back to the share with no count', () => {
    expect(shortReasons([{ code: 'work_not_submitted', value: 0.5 }], { work: { missing: 1 } })).toEqual(['1 missing item'])
    expect(shortReasons([{ code: 'work_not_submitted', value: 0.5 }], null)).toEqual(['50% of work not turned in'])
  })

  it('ignores a factor it has no words for', () => {
    expect(shortReasons([{ code: 'something_new', value: 1 }], null)).toEqual([])
    expect(shortReasons(undefined, null)).toEqual([])
  })
})

describe('popupReasons -- the Why list in the popup, in full sentences', () => {
  it('grade and quiz first, then the rest in the backend order, with no abbreviations', () => {
    const signals = [
      { code: 'attendance_falling', value: -0.25 },
      { code: 'attendance_low', value: 0.44 },
      { code: 'work_not_submitted', value: 0.35 },
      { code: 'quiz_scores_falling', value: -30 },
      { code: 'quiz_average_low', value: 18 },
      { code: 'grade_low', value: 65 },
    ]
    const evidence = { attendance: { held_sessions: 8, absent: 4 }, work: { missing: 3 } }
    expect(popupReasons(signals, evidence)).toEqual([
      'Low current grade (65)',
      'Quiz average is 18%',
      'Recent quiz scores are about 30 points lower than earlier ones',
      'Attendance has dropped about 25 points recently',
      'Attendance is 44% (absent 4 of 8 sessions)',
      '3 items not turned in (35% of due work)',
    ])
  })

  it('never uses the terse model wording', () => {
    const text = popupReasons([{ code: 'attendance_falling', value: -0.3 }, { code: 'quiz_scores_falling', value: -10 }], null).join(' ')
    expect(text).not.toMatch(/pts|~/)
  })
})

describe('recordItems -- the records behind a level, in plain lines', () => {
  it('splits attendance into present, late and absent', () => {
    const evidence = {
      attendance: { held_sessions: 8, marks: 8, present: 3, late: 1, absent: 4 },
      quizzes: { gradedQuizzes: 3 },
      work: { missing: 0, attempted: 3 },
    }
    expect(recordItems(evidence)).toEqual([
      '8 sessions held: 3 present, 1 late, 4 absent',
      '3 quizzes graded',
      '0 of 3 due items missing',
    ])
  })

  it('names unmarked sessions, excused days, quizzes waiting to be graded and ungraded work', () => {
    const evidence = {
      attendance: { held_sessions: 5, marks: 3, present: 3, late: 0, absent: 0, excused: 1, not_recorded: 1 },
      quizzes: { gradedQuizzes: 1, awaitingGrading: 2 },
      work: { missing: 1, submitted: 1, ungraded: 1 },
    }
    expect(recordItems(evidence)).toEqual([
      '5 sessions held: 3 present, 1 excused, 1 not marked',
      '1 quiz graded, 2 waiting to be graded',
      '1 of 3 due items missing, 1 not graded yet',
    ])
  })

  it('never says "attempted" or "may be ungraded"', () => {
    const text = recordItems({ attendance: { held_sessions: 1, present: 1 }, quizzes: { gradedQuizzes: 3 }, work: { attempted: 3 } }).join(' ')
    expect(text).not.toMatch(/attempted|may be ungraded/)
  })

  it('reads an older record without the present / late / absent split', () => {
    expect(recordItems({ attendance: { held_sessions: 8, marks: 8 }, quizzes: {}, work: {} })[0])
      .toBe('8 of 8 sessions marked')
  })

  it('says when nothing is due or no session was held, and is empty with no record', () => {
    expect(recordItems({ attendance: { held_sessions: 0 }, quizzes: { gradedQuizzes: 0 }, work: {} }))
      .toEqual(['No sessions held yet', '0 quizzes graded', 'No work due yet'])
    expect(recordItems(null)).toEqual([])
  })
})

describe('missingText -- what a not-scored student still needs, without model terms', () => {
  it('names each missing input plainly', () => {
    expect(missingText(['quiz_trend', 'prior_average_grade'])).toBe('more graded quizzes with due dates, a grade for this period')
    expect(missingText(['attendance_rate', 'attendance_trend', 'quiz_average', 'missing_work_rate']))
      .toBe('attendance marks, more attendance days, a graded quiz, work that is due')
  })

  it('never shows a raw field name', () => {
    expect(missingText(['some_new_field'])).toBe('some new field')
    expect(missingText([])).toBe('')
  })
})
