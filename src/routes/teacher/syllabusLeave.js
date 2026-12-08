/**
 * Leaving the syllabus editor (owner request 2026-12-07).
 *
 * Before this, only an unsaved AI or uploaded syllabus asked anything, and it
 * could only discard or stay. A syllabus typed through Add Manually, and any
 * edit to a saved one, was lost without a word. `syllabusLeaveChoice` decides
 * whether leaving asks and with which words; the popup is
 * SaveOrDiscardSyllabusDialog.
 */
import { normalizeScope } from '@/lib/syllabusScope'

const STAY = 'Keep Editing'

/**
 * - isNew: never saved (Add Manually, Generate with AI, Upload).
 * - isDraft: a saved draft.
 * - dirty: changed since the editor opened (editorSnapshot).
 * - hasContent: a generated or uploaded syllabus, worth keeping even untouched.
 *
 * A published syllabus is never offered "Save as Draft": that would take it
 * away from the classes that use it.
 */
export function syllabusLeaveChoice({ isNew = false, isDraft = false, dirty = false, hasContent = false } = {}) {
  if (isNew) {
    if (!dirty && !hasContent) return null
    return {
      kind: 'new',
      title: 'Save This Syllabus?',
      message: 'This syllabus is not in your drafts yet. Save as Draft keeps it, with any changes you made, so you can finish it later. Discard throws it away.',
      saveLabel: 'Save as Draft',
      discardLabel: 'Discard',
      stayLabel: STAY,
    }
  }
  if (!dirty) return null
  if (isDraft) {
    return {
      kind: 'draft',
      title: 'Save Your Changes?',
      message: 'This draft has changes that are not saved. Save Draft keeps them; Discard Changes leaves the draft as it was.',
      saveLabel: 'Save Draft',
      discardLabel: 'Discard Changes',
      stayLabel: STAY,
    }
  }
  return {
    kind: 'published',
    title: 'Save Your Changes?',
    message: 'This syllabus has changes that are not saved. Save Changes updates it for every class it is applied to; Discard Changes leaves it as it was.',
    saveLabel: 'Save Changes',
    discardLabel: 'Discard Changes',
    stayLabel: STAY,
  }
}

/**
 * Everything a save would write, as one string, so "changed" is a comparison.
 * `_key` is React's row identity, regenerated on every open, so it is left
 * out; the detail fields are compared the way save() writes them.
 */
export function editorSnapshot({ tree, scope, classIds }) {
  return JSON.stringify(
    { tree, scope: normalizeScope(scope), classIds: [...(classIds ?? [])].sort() },
    (key, value) => (key === '_key' ? undefined : value),
  )
}
