import { describe, expect, it } from 'vitest'
import { classTopicMastery, masteryThreshold, studentBand } from './mastery'

describe('masteryThreshold — the class pass mark', () => {
  it('is 75 for DepEd K-12 whatever passing_percent says', () => {
    expect(masteryThreshold({ grading_mode: 'deped_k12', passing_percent: 60 })).toBe(75)
    expect(masteryThreshold(null)).toBe(75)
  })
  it('follows a CHED pass mark, from a gradebook or a student entry', () => {
    expect(masteryThreshold({ grading_mode: 'ched_percentage', passing_percent: 60 })).toBe(60)
    expect(masteryThreshold({ mode: 'ched_point', passing_percent: 80 })).toBe(80)
  })
})

describe('studentBand', () => {
  it('bands around the threshold with a 15-point developing band', () => {
    expect(studentBand(null, 75)).toBe('none')
    expect(studentBand(75, 75)).toBe('mastered')
    expect(studentBand(74, 75)).toBe('developing')
    expect(studentBand(60, 75)).toBe('developing')
    expect(studentBand(59, 75)).toBe('needs')
  })
  it('a 70 masters a class passing at 60 but not one passing at 75', () => {
    expect(studentBand(70, 60)).toBe('mastered')
    expect(studentBand(70, 75)).toBe('developing')
  })
})

describe('classTopicMastery — share of students, not the average', () => {
  it('does not let a split class average its way to mastered', () => {
    const r = classTopicMastery({ a: 100, b: 100, c: 50, d: 50 }, 75)
    expect(r.average).toBe(75)
    expect(r.share).toBe(50)
    expect(r.band).toBe('developing')
    expect(r.belowIds.sort()).toEqual(['c', 'd'])
  })
  it('masters at 75% of assessed students', () => {
    expect(classTopicMastery({ a: 80, b: 90, c: 75, d: 40 }, 75)).toMatchObject({ assessed: 4, mastered: 3, share: 75, band: 'mastered' })
  })
  it('needs scaffolding under half', () => {
    expect(classTopicMastery({ a: 80, b: 40, c: 30 }, 75).band).toBe('needs')
  })
  it('ignores students without a score and reports none when nobody has one', () => {
    expect(classTopicMastery({ a: null, b: 90 }, 75)).toMatchObject({ assessed: 1, share: 100 })
    expect(classTopicMastery({}, 75)).toMatchObject({ assessed: 0, band: 'none', share: null })
  })
})
