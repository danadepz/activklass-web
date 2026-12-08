import { describe, expect, it } from 'vitest'
import {
  normalizeScope,
  resolveSyllabusScope,
  scopeFromClass,
  scopeFingerprint,
  SYLLABUS_SCOPE_KEYS,
} from './syllabusScope'

describe('normalizeScope', () => {
  it('trims values, omits empty fields and accepts every approved key', () => {
    const scope = normalizeScope({
      subject: '  Science  ',
      subject_code: 'SCI8',
      course_code: 'SCI-8',
      language: ' Filipino ',
      education_level: 'High School',
      grade_level: 'Grade 8',
      year_level: 'Year 8',
      program: 'General Science',
      strand: 'STEM',
      training_level: 'TVET',
      qualification_level: 'NC II',
      institution_id: 'school-1',
      curriculum: 'deped_k12',
      curriculum_version: 'MELCs 2020',
      curriculum_family: 'DepEd',
      country: 'PH',
      jurisdiction: 'Region IV-A',
      semester: '1st',
      quarter: '2',
      empty: '   ',
    })

    expect(scope).toEqual({
      subject: 'Science',
      subject_code: 'SCI8',
      course_code: 'SCI-8',
      language: 'Filipino',
      education_level: 'High School',
      grade_level: 'Grade 8',
      year_level: 'Year 8',
      program: 'General Science',
      strand: 'STEM',
      training_level: 'TVET',
      qualification_level: 'NC II',
      institution_id: 'school-1',
      curriculum: 'deped_k12',
      curriculum_version: 'MELCs 2020',
      curriculum_family: 'DepEd',
      country: 'PH',
      jurisdiction: 'Region IV-A',
      semester: '1st',
      quarter: '2',
    })
    expect(Object.keys(scope).sort()).toEqual([...SYLLABUS_SCOPE_KEYS].filter((key) => key !== 'empty').sort())
  })

  it('converts a numeric quarter from the older AI draft path', () => {
    expect(normalizeScope({ quarter: 3 }).quarter).toBe('3')
  })

  it('drops unknown keys and caps long values', () => {
    const scope = normalizeScope({ subject: 'x'.repeat(500), arbitrary: 'not stored' })
    expect(scope.subject).toHaveLength(200)
    expect(scope).not.toHaveProperty('arbitrary')
  })

  it('returns an empty object for missing or malformed scope', () => {
    expect(normalizeScope(undefined)).toEqual({})
    expect(normalizeScope(null)).toEqual({})
    expect(normalizeScope([])).toEqual({})
    expect(normalizeScope('deped')).toEqual({})
  })
})

describe('class-derived context', () => {
  it('uses only fields present on the class and never infers a framework', () => {
    expect(scopeFromClass({
      subject: 'Mathematics',
      subject_code: 'MATH10',
      grade_level: 'Grade 10',
      education_level: 'High School',
    })).toEqual({
      subject: 'Mathematics',
      subject_code: 'MATH10',
      grade_level: 'Grade 10',
      education_level: 'High School',
    })
  })

  it('does not invent a curriculum or a missing level', () => {
    expect(scopeFromClass({ subject_code: 'MATH10' })).toEqual({ subject_code: 'MATH10' })
  })
})

describe('resolveSyllabusScope precedence', () => {
  const classA = {
    id: 'a',
    subject: 'Science',
    subject_code: 'SCI8',
    grade_level: 'Grade 8',
    curriculum: 'class-framework',
  }

  it('explicit scope wins over class context', () => {
    expect(resolveSyllabusScope(
      { subject: 'Philosophy', curriculum: 'explicit-framework' },
      [classA],
      ['a'],
    )).toEqual({
      subject: 'Philosophy',
      subject_code: 'SCI8',
      grade_level: 'Grade 8',
      curriculum: 'explicit-framework',
    })
  })

  it('a single assigned class fills only missing fields', () => {
    expect(resolveSyllabusScope({ subject: 'Ethics' }, [classA], ['a'])).toEqual({
      subject: 'Ethics',
      subject_code: 'SCI8',
      grade_level: 'Grade 8',
      curriculum: 'class-framework',
    })
  })

  it('multiple classes fill only values every class agrees on', () => {
    const classB = {
      id: 'b',
      subject: 'Science',
      subject_code: 'BIO8',
      grade_level: 'Grade 8',
      curriculum: 'class-framework',
    }
    expect(resolveSyllabusScope({}, [classA, classB], ['a', 'b'])).toEqual({
      subject: 'Science',
      grade_level: 'Grade 8',
      curriculum: 'class-framework',
    })
  })

  it('does not choose the first class when fields conflict or are missing', () => {
    const classB = {
      id: 'b',
      subject: 'Filipino',
      subject_code: 'FIL8',
      grade_level: 'Grade 8',
      curriculum: 'other-framework',
    }
    expect(resolveSyllabusScope({}, [classA, classB], ['a', 'b'])).toEqual({
      grade_level: 'Grade 8',
    })
  })

  it('does not fill a field only one of several assigned classes supplies', () => {
    const classB = {
      id: 'b',
      subject: 'Science',
      grade_level: 'Grade 8',
      curriculum: 'class-framework',
    }
    expect(resolveSyllabusScope({}, [classA, classB], ['a', 'b'])).toEqual({
      subject: 'Science',
      grade_level: 'Grade 8',
      curriculum: 'class-framework',
    })
  })

  it('leaves everything unset with no explicit scope and no assigned class', () => {
    expect(resolveSyllabusScope({}, [classA], [])).toEqual({})
  })

  it('keeps explicit scope when a class is reassigned or removed', () => {
    const explicit = { subject: 'Science', curriculum: 'saved-framework' }
    expect(resolveSyllabusScope(explicit, [classA], [])).toEqual(explicit)
    expect(resolveSyllabusScope(explicit, [], ['a'])).toEqual(explicit)
  })
})

describe('scopeFingerprint', () => {
  it('is stable across key order and empty values', () => {
    expect(scopeFingerprint({ subject: 'Science', curriculum: 'x' }))
      .toBe(scopeFingerprint({ curriculum: 'x', subject: 'Science', empty: '' }))
  })
})
