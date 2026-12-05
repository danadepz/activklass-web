import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'


import { SyllabusEditor, toDraftState } from './syllabus'
import {
  confirmImportBeforeSave,
  currentRequiredGaps,
  effectiveImportStatus,
  importReview,
  needsImportAcknowledgement,
} from '@/lib/syllabusImportReview'

const COMPLETE_TREE = {
  title: 'Imported Mathematics',
  modules: [{ title: 'Algebra', topics: [{ title: 'Quadratics', objectives: ['Solve quadratic equations'] }] }],
}

function editorTree(tree) {
  return toDraftState(tree, 'manual')
}

function render(extraction, tree = COMPLETE_TREE) {
  return renderToStaticMarkup(
    <SyllabusEditor
      syllabusId="import-s3"
      initial={{ ...editorTree(tree), teacher_id: 'T1' }}
      isAiDraft={false}
      isNewDraft
      isUploadedDraft
      autoCheck
      extraction={extraction}
      classes={[]}
      onSaved={() => {}}
      onCancel={() => {}}
    />,
  )
}

const INCOMPLETE = {
  source: { filename: 'Outline.docx' },
  warnings: ['Text extraction is automatic. Check headings, module boundaries and objectives against the original file before saving.'],
  import_status: 'incomplete',
  missing: [
    { field: 'learning_objectives', severity: 'required', module_index: 0, topic_index: 0, message: 'No learning objectives were found in "Quadratics".' },
    { field: 'description', severity: 'recommended', message: 'No course description was found.' },
  ],
  unreadable: [],
  placeholders: [],
  found_metadata: [],
  excluded_sections: {},
}

const UNREADABLE_WARNING =
  '3 text run(s) use an embedded font encoding that cannot be read and were left out. Compare with the original, or upload the DOCX version.'
const EXCLUDED_WARNING =
  '4 line(s) from course information, references, assessment, schedule or similar sections were not added as objectives. They are listed as document metadata and are not applied to the syllabus details.'

const PARTLY = {
  source: { filename: 'Scan.pdf', pages: 2 },
  warnings: [UNREADABLE_WARNING, EXCLUDED_WARNING],
  import_status: 'partially_readable',
  missing: [],
  unreadable: [
    { kind: 'pdf_text_runs', runs: 3, after_line: 7, section: null, module_index: 0, topic_index: 0, message: '3 text run(s) in an embedded font encoding could not be read after extracted line 7, in "Quadratics".' },
  ],
  placeholders: [],
  found_metadata: [
    { section: 'course_information', label: 'Subject', value: 'Statistics and Probability', locator: { page: 1, line: 2 } },
  ],
  excluded_sections: { course_information: 1, references: 3 },
}

describe('import status display (ASIS S3)', () => {
  it('shows each of the three statuses', () => {
    expect(render({ ...INCOMPLETE, import_status: 'complete', missing: [] })).toContain('Import status: Complete.')
    expect(render(INCOMPLETE, { ...COMPLETE_TREE, modules: [{ title: 'Algebra', topics: [{ title: 'Quadratics', objectives: [] }] }] }))
      .toContain('Import status: Incomplete.')
    expect(render(PARTLY)).toContain('Import status: Partly readable.')
  })

  it('separates required from recommended items', () => {
    const html = render(INCOMPLETE, { ...COMPLETE_TREE, modules: [{ title: 'Algebra', topics: [{ title: 'Quadratics', objectives: [] }] }] })
    expect(html).toContain('Required — not found in the file')
    expect(html).toContain('No learning objectives were found in &quot;Quadratics&quot;.')
    expect(html).toContain('Recommended — you may want to add')
    expect(html).toContain('No course description was found.')
    const review = importReview(INCOMPLETE)
    expect(review.required.map((m) => m.field)).toEqual(['learning_objectives'])
    expect(review.recommended.map((m) => m.field)).toEqual(['description'])
  })

  it('lists unreadable content with its location and does not repeat the general warning', () => {
    const html = render(PARTLY)
    expect(html).toContain('Text that could not be read')
    expect(html).toContain('after extracted line 7, in &quot;Quadratics&quot;')
    expect(html).not.toContain('use an embedded font encoding that cannot be read')
  })

  it('names placeholders and explains excluded sections without the duplicate warning', () => {
    const extraction = {
      ...PARTLY,
      import_status: 'incomplete',
      unreadable: [],
      placeholders: [{ field: 'topic_title', module_index: 0, topic_index: 0, value: 'Extracted Objectives' }],
    }
    const html = render(extraction, {
      ...COMPLETE_TREE,
      modules: [{ title: 'Algebra', topics: [{ title: 'Extracted Objectives', objectives: ['Solve'] }] }],
    })
    expect(html).toContain('Placeholder names to replace')
    expect(html).toContain('Module 1, sub-module 1 title: &quot;Extracted Objectives&quot;')
    expect(html).toContain('Sections left out of the modules')
    expect(html).toContain('references and readings (3 lines)')
    expect(html).toContain('course information (1 line)')
    expect(html).not.toContain('They are listed as document metadata')
  })

  it('keeps the general warnings when there is no detailed list for them', () => {
    const review = importReview({ ...PARTLY, unreadable: [], excluded_sections: {} })
    expect(review.warnings).toEqual([UNREADABLE_WARNING, EXCLUDED_WARNING])
  })

  it('shows found metadata for reference without filling scope', () => {
    const frozen = JSON.parse(JSON.stringify(PARTLY))
    const html = render(PARTLY)
    expect(html).toContain('Details found in the file (1)')
    expect(html).toContain('Subject: Statistics and Probability (page 1, line 2)')
    expect(html).toContain('not copied into the syllabus context fields')
    // The scope inputs stay empty: no input carries the metadata value.
    expect(html).not.toMatch(/value="Statistics and Probability"/)
    expect(PARTLY).toEqual(frozen)
  })

  it('renders nothing new for an extraction without an S2 report', () => {
    const html = render({ source: { filename: 'Old.pdf' }, warnings: ['Old warning'] })
    expect(html).toContain('Old warning')
    expect(html).not.toContain('Import status')
  })
})

describe('save acknowledgement (ASIS S3)', () => {
  const missingObjectives = editorTree({
    ...COMPLETE_TREE,
    modules: [{ title: 'Algebra', topics: [{ title: 'Quadratics', objectives: [] }] }],
  })
  const complete = editorTree(COMPLETE_TREE)

  it('is required for an incomplete import', () => {
    expect(needsImportAcknowledgement({ isUploadedDraft: true, extraction: INCOMPLETE, tree: missingObjectives, acknowledged: false })).toBe(true)
  })

  it('is required for a partly readable import, even when the tree looks complete', () => {
    expect(needsImportAcknowledgement({ isUploadedDraft: true, extraction: PARTLY, tree: complete, acknowledged: false })).toBe(true)
  })

  it('lets save proceed after the teacher confirms, and stops it on cancel', async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    expect(await confirmImportBeforeSave({ status: 'incomplete', confirm })).toBe(true)
    expect(confirm.mock.calls[0][0].confirmLabel).toBe('Save anyway')
    expect(await confirmImportBeforeSave({ status: 'partially_readable', confirm: async () => false })).toBe(false)
  })

  it('does not ask again once acknowledged', () => {
    expect(needsImportAcknowledgement({ isUploadedDraft: true, extraction: PARTLY, tree: complete, acknowledged: true })).toBe(false)
  })

  it('is never required for a complete import', () => {
    const extraction = { ...INCOMPLETE, import_status: 'complete', missing: [] }
    expect(needsImportAcknowledgement({ isUploadedDraft: true, extraction, tree: missingObjectives, acknowledged: false })).toBe(false)
  })

  it('clears once the teacher completes an incomplete draft, including replacing placeholders', () => {
    expect(effectiveImportStatus(INCOMPLETE, missingObjectives)).toBe('incomplete')
    expect(effectiveImportStatus(INCOMPLETE, complete)).toBe('complete')
    expect(needsImportAcknowledgement({ isUploadedDraft: true, extraction: INCOMPLETE, tree: complete, acknowledged: false })).toBe(false)
    const html = render(INCOMPLETE)
    expect(html).toContain('Import status: Complete.')
    expect(html).toContain('have now been filled in')
    expect(html).not.toContain('Required — not found in the file')

    const withPlaceholder = { ...INCOMPLETE, placeholders: [{ field: 'module_title', module_index: 0, value: 'Imported Content' }] }
    const stillPlaceholder = editorTree({ ...COMPLETE_TREE, modules: [{ ...COMPLETE_TREE.modules[0], title: 'Imported Content' }] })
    expect(currentRequiredGaps(stillPlaceholder, withPlaceholder.placeholders)).toEqual(['module_title:0'])
    expect(effectiveImportStatus(withPlaceholder, stillPlaceholder)).toBe('incomplete')
    expect(effectiveImportStatus(withPlaceholder, complete)).toBe('complete')
  })

  it('never applies to manual or AI drafts', () => {
    expect(needsImportAcknowledgement({ isUploadedDraft: false, extraction: INCOMPLETE, tree: missingObjectives, acknowledged: false })).toBe(false)
    expect(needsImportAcknowledgement({ isUploadedDraft: false, extraction: null, tree: missingObjectives, acknowledged: false })).toBe(false)
  })
})

describe('save() wiring (ASIS S3)', () => {
  // No DOM in this suite, so save() cannot be clicked. This pins the order:
  // title check, then the import acknowledgement, then the write. The title
  // rule and the write itself are unchanged.
  const src = readFileSync(fileURLToPath(new URL('./syllabus.jsx', import.meta.url)), 'utf8')
  const body = src.slice(src.indexOf('async function save()'), src.indexOf('setDoc(', src.indexOf('async function save()')))

  it('asks before writing, after the unchanged title check, and remembers the answer locally', () => {
    const title = body.indexOf("setError('Syllabus title is required')")
    const gate = body.indexOf('needsImportAcknowledgement({ isUploadedDraft, extraction, tree, acknowledged: importAcknowledged })')
    const ask = body.indexOf('confirmImportBeforeSave({ status, confirm: confirmDialog })')
    const remember = body.indexOf('setImportAcknowledged(true)')
    const saving = body.indexOf('setSaving(true)')
    expect(title).toBeGreaterThan(-1)
    expect(gate).toBeGreaterThan(title)
    expect(ask).toBeGreaterThan(gate)
    expect(remember).toBeGreaterThan(ask)
    expect(saving).toBeGreaterThan(remember)
    expect(body).not.toMatch(/import_acknowledged|acknowledged:\s*true,/)
  })
})
