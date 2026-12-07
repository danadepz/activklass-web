/**
 * Leaving the syllabus editor (owner request 2026-12-07).
 *
 * Before this, only an unsaved AI or uploaded syllabus asked anything, and
 * what it asked was "Discard and Leave" or "Keep Editing" -- no way to keep
 * the work. A syllabus typed through Add Manually, and any edit to a saved
 * one, was lost without a word. Now every way out asks when there is
 * something to lose, and offers to save it.
 *
 * `syllabusLeaveChoice` decides whether to ask and with which words;
 * `editorSnapshot` is how "something changed" is measured.
 */
import { describe, expect, it } from 'vitest'
import { editorSnapshot, syllabusLeaveChoice } from './syllabusLeave'

describe('syllabusLeaveChoice — when leaving asks, and what it offers', () => {
  it('does not ask when nothing would be lost', () => {
    expect(syllabusLeaveChoice({ isNew: false, isDraft: false, dirty: false })).toBeNull()
    expect(syllabusLeaveChoice({ isNew: false, isDraft: true, dirty: false })).toBeNull()
    // Add Manually, then straight back out: a blank form is nothing to keep.
    expect(syllabusLeaveChoice({ isNew: true, dirty: false, hasContent: false })).toBeNull()
  })

  it('offers Save as Draft, Discard and Keep Editing for a syllabus never saved', () => {
    for (const args of [
      { isNew: true, dirty: true, hasContent: false }, // typed through Add Manually
      { isNew: true, dirty: false, hasContent: true }, // generated or uploaded, untouched
    ]) {
      const choice = syllabusLeaveChoice(args)
      expect(choice.kind).toBe('new')
      expect(choice.title).toBe('Save This Syllabus?')
      expect(choice.saveLabel).toBe('Save as Draft')
      expect(choice.discardLabel).toBe('Discard')
      expect(choice.stayLabel).toBe('Keep Editing')
      expect(choice.message).toMatch(/not in your drafts yet/i)
    }
  })

  it('offers to save the draft again for a draft with unsaved changes', () => {
    const choice = syllabusLeaveChoice({ isNew: false, isDraft: true, dirty: true })
    expect(choice.kind).toBe('draft')
    expect(choice.saveLabel).toBe('Save Draft')
    expect(choice.discardLabel).toBe('Discard Changes')
    expect(choice.stayLabel).toBe('Keep Editing')
  })

  it('never offers to turn a published syllabus back into a draft', () => {
    const choice = syllabusLeaveChoice({ isNew: false, isDraft: false, dirty: true })
    expect(choice.kind).toBe('published')
    expect(choice.saveLabel).toBe('Save Changes')
    expect(choice.discardLabel).toBe('Discard Changes')
    expect(`${choice.title} ${choice.message} ${choice.saveLabel}`).not.toMatch(/draft/i)
  })

  it('names no vendor in anything it says', () => {
    for (const args of [
      { isNew: true, dirty: true },
      { isNew: false, isDraft: true, dirty: true },
      { isNew: false, isDraft: false, dirty: true },
    ]) {
      const c = syllabusLeaveChoice(args)
      expect(`${c.title} ${c.message}`).not.toMatch(/firebase|firestore|gemini|anthropic|openai/i)
    }
  })
})

describe('editorSnapshot — what counts as a change', () => {
  const tree = {
    title: 'Grade 3 Math',
    description: '',
    modules: [{ _key: 'k1', id: 'm1', title: 'Numbers', topics: [{ _key: 'k2', id: 't1', title: 'Place value', resources: [] }] }],
  }

  it('ignores the keys React uses to track rows', () => {
    const rekeyed = { ...tree, modules: [{ ...tree.modules[0], _key: 'k9', topics: [{ ...tree.modules[0].topics[0], _key: 'k8' }] }] }
    expect(editorSnapshot({ tree: rekeyed, scope: {}, classIds: [] })).toBe(editorSnapshot({ tree, scope: {}, classIds: [] }))
  })

  it('sees a changed title, sub-module, class or detail', () => {
    const base = editorSnapshot({ tree, scope: {}, classIds: [] })
    expect(editorSnapshot({ tree: { ...tree, title: 'Grade 3 Mathematics' }, scope: {}, classIds: [] })).not.toBe(base)
    const renamedTopic = { ...tree, modules: [{ ...tree.modules[0], topics: [{ ...tree.modules[0].topics[0], title: 'Rounding' }] }] }
    expect(editorSnapshot({ tree: renamedTopic, scope: {}, classIds: [] })).not.toBe(base)
    expect(editorSnapshot({ tree, scope: {}, classIds: ['c1'] })).not.toBe(base)
    expect(editorSnapshot({ tree, scope: { subject: 'Mathematics' }, classIds: [] })).not.toBe(base)
  })

  it('does not count stray spaces in a detail field as a change', () => {
    expect(editorSnapshot({ tree, scope: { subject: 'Math ' }, classIds: [] }))
      .toBe(editorSnapshot({ tree, scope: { subject: 'Math' }, classIds: [] }))
  })
})
