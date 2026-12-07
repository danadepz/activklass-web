/**
 * A syllabus can now be kept as a draft (owner request 2026-12-07): saved, but
 * not applied to any class and not offered anywhere a syllabus is picked.
 *
 * `status: 'draft'` is the only marker. Every syllabus saved before this has
 * no `status` at all and must keep reading as published -- that is what lets
 * this ship with no migration.
 */
import { describe, expect, it } from 'vitest'
import { draftTitle, isDraftSyllabus, publishedSyllabi, splitSyllabi } from './syllabusStatus'

const live = { id: 'a', title: 'Grade 6 Math' }
const marked = { id: 'b', title: 'Grade 7 Math', status: 'published' }
const draft = { id: 'c', title: 'Grade 3 Math', status: 'draft' }

describe('isDraftSyllabus', () => {
  it('is true only for status draft', () => {
    expect(isDraftSyllabus(draft)).toBe(true)
    expect(isDraftSyllabus(marked)).toBe(false)
  })

  it('reads a syllabus saved before drafts existed as published', () => {
    expect(isDraftSyllabus(live)).toBe(false)
    expect(isDraftSyllabus(null)).toBe(false)
  })
})

describe('publishedSyllabi — what every syllabus picker outside the Syllabus page offers', () => {
  it('leaves drafts out and keeps the rest in order', () => {
    expect(publishedSyllabi([live, draft, marked])).toEqual([live, marked])
  })

  it('tolerates a list that has not loaded yet', () => {
    expect(publishedSyllabi(undefined)).toEqual([])
  })
})

describe('splitSyllabi — the two tabs of the Syllabus page', () => {
  it('puts each syllabus under exactly one tab', () => {
    expect(splitSyllabi([live, draft, marked])).toEqual({ published: [live, marked], drafts: [draft] })
  })
})

describe('draftTitle — a draft may be kept before it has a title', () => {
  it('keeps a typed title, trimmed', () => {
    expect(draftTitle('  Grade 3 Math ')).toBe('Grade 3 Math')
  })

  it('names an untitled draft so it can be found in the Drafts tab', () => {
    expect(draftTitle('')).toBe('Untitled syllabus')
    expect(draftTitle('   ')).toBe('Untitled syllabus')
    expect(draftTitle(undefined)).toBe('Untitled syllabus')
  })
})
