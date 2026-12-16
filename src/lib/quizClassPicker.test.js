import { describe, expect, it } from 'vitest'
import { classLabel, groupClassesBySubject } from './quizClassPicker.js'

const classes = [
  { id: 'b', section: 'Block B', subject: 'Mathematics 10', subject_code: 'MATH10' },
  { id: 'r', section: 'Rizal', subject: 'Science 9', grade_level: 'Grade 9' },
  { id: 'a', section: 'Block A', subject: 'Mathematics 10', subject_code: 'MATH10' },
  { id: 'x', section: 'Homeroom' },
]

describe('groupClassesBySubject', () => {
  it('groups by subject in first-seen order, sections sorted inside each', () => {
    expect(groupClassesBySubject(classes).map((g) => [g.subject, g.items.map((c) => c.id)])).toEqual([
      ['Mathematics 10', ['a', 'b']],
      ['Science 9', ['r']],
      ['Other classes', ['x']],
    ])
  })

  it('searches section, subject, code and grade level, ignoring case', () => {
    const ids = (q) => groupClassesBySubject(classes, q).flatMap((g) => g.items.map((c) => c.id))
    expect(ids('rizal')).toEqual(['r'])
    expect(ids('math10')).toEqual(['a', 'b'])
    expect(ids('GRADE 9')).toEqual(['r'])
    expect(ids('  block a ')).toEqual(['a'])
  })

  it('drops a subject with no match rather than showing an empty heading', () => {
    expect(groupClassesBySubject(classes, 'zzz')).toEqual([])
  })
})

describe('classLabel', () => {
  it('reads "Section · Subject", or the section alone', () => {
    expect(classLabel(classes[0])).toBe('Block B · Mathematics 10')
    expect(classLabel(classes[3])).toBe('Homeroom')
    expect(classLabel(null)).toBe('')
  })
})
