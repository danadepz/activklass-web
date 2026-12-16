/**
 * A syllabus is offered only to classes of its own subject (owner,
 * 2026-12-16): an English syllabus lists every English section across levels
 * and no Math or Filipino ones. Two codes are the same subject when they
 * match after ignoring capitals, spaces, punctuation and grade numbers.
 */
import { describe, expect, it } from 'vitest'
import { applyClassIdsForDraft, classesForSubject, sameSubject, subjectKey } from './subjectMatch'

const classes = [
  { id: 'e6', subject_code: 'English', section: 'Grade 6 - Gold' },
  { id: 'e7', subject_code: 'English 7', section: 'Grade 7 - Ruby' },
  { id: 'e8', subject_code: 'ENGLISH-8', section: 'Grade 8 - Jade' },
  { id: 'm6', subject_code: 'Math 6', section: 'Grade 6 - Gold' },
  { id: 'f6', subject_code: 'Filipino', section: 'Grade 6 - Gold' },
]

describe('subjectKey / sameSubject', () => {
  it('ignores capitals, spaces, punctuation and grade numbers', () => {
    expect(subjectKey('English 6')).toBe('english')
    expect(subjectKey(' ENGLISH-8 ')).toBe('english')
    expect(sameSubject('English', 'english7')).toBe(true)
  })

  it('keeps different subjects apart', () => {
    expect(sameSubject('English', 'Math 6')).toBe(false)
    expect(sameSubject('English', 'ENG 7')).toBe(false)
  })

  it('never matches a blank or numbers-only code', () => {
    expect(subjectKey('')).toBe('')
    expect(sameSubject('', '')).toBe(false)
    expect(sameSubject('101', '102')).toBe(false)
    expect(sameSubject(undefined, null)).toBe(false)
  })
})

describe('classesForSubject — the Apply to Classes list', () => {
  it('lists only the classes of the subject', () => {
    expect(classesForSubject(classes, 'English', []).map((c) => c.id)).toEqual(['e6', 'e7', 'e8'])
  })

  it('keeps a class that is already applied so it can be unticked', () => {
    expect(classesForSubject(classes, 'English', ['m6']).map((c) => c.id)).toEqual(['e6', 'e7', 'e8', 'm6'])
  })

  it('lists every class when the syllabus has no subject code', () => {
    expect(classesForSubject(classes, '', [])).toHaveLength(5)
    expect(classesForSubject(classes, undefined, [])).toHaveLength(5)
  })
})

describe('applyClassIdsForDraft — what a generated draft opens ticked', () => {
  it('ticks every class of the subject', () => {
    expect(applyClassIdsForDraft(classes, 'English', 'e6')).toEqual(['e6', 'e7', 'e8'])
  })

  it('keeps the picked class even when the typed code was changed', () => {
    expect(applyClassIdsForDraft(classes, 'Math', 'e6')).toEqual(['e6', 'm6'])
  })

  it('ticks only the picked class, or nothing, without a subject code', () => {
    expect(applyClassIdsForDraft(classes, '', 'e6')).toEqual(['e6'])
    expect(applyClassIdsForDraft(classes, '', '')).toEqual([])
  })
})
