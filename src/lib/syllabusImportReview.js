// ASIS v1 (S3): turns the extractor's import report into what a teacher reads,
// and decides when an imported draft needs an acknowledgement before saving.
// Report-only: nothing here edits the tree or the scope, and nothing is stored.

const EXCLUDED_LABELS = {
  course_information: 'course information',
  institution: 'institution details',
  instructor: 'instructor details',
  prerequisites: 'prerequisites',
  references: 'references and readings',
  learning_resources: 'learning resources and materials',
  assessment: 'assessment and grading',
  requirements: 'course requirements',
  schedule: 'schedule or calendar',
  // The extractor's lines above the course title (school header, logo text).
  front_matter: 'opening lines before the course title',
}

export const IMPORT_STATUS_TEXT = {
  complete: {
    label: 'Complete',
    summary: 'A title, modules, topics and learning objectives were all found.',
  },
  incomplete: {
    label: 'Incomplete',
    summary: 'Some required parts were not found in the file. Add them below before you rely on this syllabus.',
  },
  partially_readable: {
    label: 'Partly readable',
    summary: 'Some text in the file could not be read, so parts of the original may be missing from this draft.',
  },
}

// ASIS A5: the extractor's stable warning codes (warning_details[].code). Two
// of them repeat a detailed list shown below, so they are left out when that
// list is present. Every other warning, including a code this client does not
// know yet, is shown with its own message.
export const WARNING_PDF_UNREADABLE_TEXT = 'pdf_unreadable_text'
export const WARNING_SECTIONS_EXCLUDED = 'sections_excluded'

// Legacy fallback, only for a payload without warning_details (an extractor
// from before A5): classify the two sentences by wording. If that wording ever
// changes, such a warning simply shows twice; nothing is hidden.
const UNREADABLE_WARNING_RE = /embedded font encoding that cannot be read/
const EXCLUDED_WARNING_RE = /were not added as objectives\. They are listed as document metadata/

function legacyWarningCode(message) {
  if (UNREADABLE_WARNING_RE.test(message)) return WARNING_PDF_UNREADABLE_TEXT
  if (EXCLUDED_WARNING_RE.test(message)) return WARNING_SECTIONS_EXCLUDED
  return null
}

/** Every warning as { code, message }: by code when the payload has codes, by wording otherwise. */
export function importWarnings(extraction) {
  const messages = Array.isArray(extraction?.warnings) ? extraction.warnings : []
  const details = extraction?.warning_details
  if (Array.isArray(details) && (details.length === messages.length || !messages.length)) {
    return details
      .map((detail, i) => ({
        code: typeof detail?.code === 'string' ? detail.code : null,
        message: String(detail?.message || messages[i] || detail?.code || ''),
      }))
      .filter((warning) => warning.message)
  }
  // No codes, or a details list that does not line up with the sentences.
  return messages.map((message) => ({ code: legacyWarningCode(String(message)), message: String(message) }))
}

function excludedLabel(kind) {
  return EXCLUDED_LABELS[kind] || String(kind).replace(/_/g, ' ')
}

/** The S2 report grouped for display, or null when the extraction carries none. */
export function importReview(extraction) {
  const status = extraction?.import_status
  if (!IMPORT_STATUS_TEXT[status]) return null
  const missing = Array.isArray(extraction.missing) ? extraction.missing : []
  const unreadable = Array.isArray(extraction.unreadable) ? extraction.unreadable : []
  const excluded = Object.entries(extraction.excluded_sections ?? {})
    .filter(([, count]) => Number(count) > 0)
    .map(([kind, count]) => ({ kind, label: excludedLabel(kind), count: Number(count) }))
  const warnings = importWarnings(extraction)
    .filter(
      ({ code }) =>
        !(unreadable.length && code === WARNING_PDF_UNREADABLE_TEXT) &&
        !(excluded.length && code === WARNING_SECTIONS_EXCLUDED),
    )
    .map((warning) => warning.message)
  return {
    status,
    required: missing.filter((m) => m.severity === 'required'),
    recommended: missing.filter((m) => m.severity === 'recommended'),
    unreadable,
    placeholders: Array.isArray(extraction.placeholders) ? extraction.placeholders : [],
    metadata: Array.isArray(extraction.found_metadata) ? extraction.found_metadata : [],
    excluded,
    warnings,
  }
}

/** Where a placeholder sits, in the editor's own numbering. */
export function placeholderWhere(item) {
  if (item.field === 'title') return 'Syllabus title'
  const m = (item.module_index ?? 0) + 1
  if (item.field === 'module_title') return `Module ${m} title`
  return `Module ${m}, sub-module ${(item.topic_index ?? 0) + 1} title`
}

/**
 * Required gaps still present in the editor's current tree (objectivesText form).
 * A title or heading still equal to an extractor placeholder counts as missing,
 * mirroring the backend's rule that placeholders are never "found".
 */
export function currentRequiredGaps(tree, placeholders = []) {
  const held = (field) => new Set(placeholders.filter((p) => p.field === field).map((p) => p.value))
  const titleHeld = held('title')
  const moduleHeld = held('module_title')
  const topicHeld = held('topic_title')
  const blankOr = (value, set) => !String(value ?? '').trim() || set.has(value)
  const gaps = []
  if (blankOr(tree?.title, titleHeld)) gaps.push('title')
  const modules = tree?.modules ?? []
  if (!modules.length) gaps.push('modules')
  modules.forEach((m, mi) => {
    if (blankOr(m.title, moduleHeld)) gaps.push(`module_title:${mi}`)
    if (!m.topics?.length) gaps.push(`topics:${mi}`)
    ;(m.topics ?? []).forEach((t, ti) => {
      if (blankOr(t.title, topicHeld)) gaps.push(`topic_title:${mi}:${ti}`)
      const objectives = String(t.objectivesText ?? '').split('\n').filter((line) => line.trim())
      if (!objectives.length) gaps.push(`learning_objectives:${mi}:${ti}`)
    })
  })
  return gaps
}

/**
 * The status that still applies to the draft on screen. An incomplete import
 * the teacher has since filled in reads complete. A partly readable one does
 * not: the editor cannot tell whether the unreadable text was re-typed.
 */
export function effectiveImportStatus(extraction, tree) {
  const status = extraction?.import_status
  if (status === 'incomplete' && !currentRequiredGaps(tree, extraction.placeholders ?? []).length) {
    return 'complete'
  }
  return status ?? null
}

export function needsImportAcknowledgement({ isUploadedDraft, extraction, tree, acknowledged }) {
  if (!isUploadedDraft || acknowledged) return false
  const status = effectiveImportStatus(extraction, tree)
  return status === 'incomplete' || status === 'partially_readable'
}

export function importAcknowledgementPrompt(status) {
  const partly = status === 'partially_readable'
  return {
    title: partly ? 'Save a partly readable import?' : 'Save an incomplete import?',
    message: partly
      ? 'Some text in the original file could not be read, so this draft may be missing parts of it. Save only if you have compared it with the original. You will not be asked again for this draft.'
      : 'Some required parts (listed in the import notice at the top) are still missing. You can save now and finish them later. You will not be asked again for this draft.',
    confirmLabel: 'Save anyway',
    cancelLabel: 'Keep editing',
  }
}

/** True when save may continue. `confirm` is confirmDialog in the editor. */
export async function confirmImportBeforeSave({ status, confirm }) {
  return !!(await confirm(importAcknowledgementPrompt(status)))
}
