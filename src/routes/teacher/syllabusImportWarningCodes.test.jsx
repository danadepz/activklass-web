// ASIS A5: the import review classifies extraction warnings by the stable
// warning_details[].code, not by the English wording of the sentence. A payload
// without codes (an extractor from before A5) keeps the old wording match.
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

import { SyllabusEditor, toDraftState } from './syllabus'
import { importReview, importWarnings } from '@/lib/syllabusImportReview'

const TREE = {
  title: 'Imported Physics',
  modules: [{ title: 'Motion', topics: [{ title: 'Velocity', objectives: ['Define velocity'] }] }],
}

// The backend's current sentences, used only by the legacy cases.
const LEGACY_UNREADABLE =
  '3 text run(s) use an embedded font encoding that cannot be read and were left out. Compare with the original, or upload the DOCX version.'
const LEGACY_EXCLUDED =
  '4 line(s) from course information, references, assessment, schedule or similar sections were not added as objectives. They are listed as document metadata and are not applied to the syllabus details.'

const UNREADABLE_ITEM = {
  kind: 'pdf_text_runs', runs: 3, after_line: 7, section: null, module_index: 0, topic_index: 0,
  message: '3 text run(s) could not be read after extracted line 7.',
}

function payload(details, extra = {}) {
  return {
    source: { filename: 'Coded.pdf' },
    import_status: 'partially_readable',
    missing: [],
    unreadable: [UNREADABLE_ITEM],
    placeholders: [],
    found_metadata: [],
    excluded_sections: { references: 4 },
    warnings: details.map((d) => d.message),
    warning_details: details,
    tree: TREE,
    ...extra,
  }
}

// Wording no regex would recognise: classification must come from the code.
const REVIEW = { code: 'review_required', message: 'Please check the draft.' }
const ORDER = { code: 'pdf_reading_order', message: 'PDF order note.' }
const UNREADABLE = { code: 'pdf_unreadable_text', message: 'Some glyphs were skipped.', count: 3 }
const EXCLUDED = { code: 'sections_excluded', message: 'Some sections went to metadata.', count: 4 }

describe('A5: classification by stable code', () => {
  it('hides the two list-backed warnings by code even when the wording changed', () => {
    const review = importReview(payload([REVIEW, ORDER, UNREADABLE, EXCLUDED]))
    expect(review.warnings).toEqual(['Please check the draft.', 'PDF order note.'])
  })

  it('keeps each list-backed warning when its own list is empty: the codes are not confused', () => {
    const noUnreadable = importReview(payload([REVIEW, UNREADABLE, EXCLUDED], { unreadable: [] }))
    expect(noUnreadable.warnings).toEqual(['Please check the draft.', 'Some glyphs were skipped.'])
    const noExcluded = importReview(payload([REVIEW, UNREADABLE, EXCLUDED], { excluded_sections: {} }))
    expect(noExcluded.warnings).toEqual(['Please check the draft.', 'Some sections went to metadata.'])
  })

  it('trusts the code over the wording when both are present', () => {
    // An old unreadable sentence under a different code is not hidden.
    const review = importReview(payload([{ code: 'review_required', message: LEGACY_UNREADABLE }]))
    expect(review.warnings).toEqual([LEGACY_UNREADABLE])
  })

  it('keeps unknown codes with their message, in order', () => {
    const future = { code: 'ocr_suggested', message: 'A newer extractor note.' }
    const review = importReview(payload([REVIEW, future, UNREADABLE]))
    expect(review.warnings).toEqual(['Please check the draft.', 'A newer extractor note.'])
    expect(importWarnings(payload([future]))).toEqual([{ code: 'ocr_suggested', message: 'A newer extractor note.' }])
  })

  it('falls back to the sentence, then the code, when a detail has no message', () => {
    const extraction = {
      warnings: ['Sentence from the list.', ''],
      warning_details: [{ code: 'review_required' }, { code: 'ocr_suggested' }],
    }
    expect(importWarnings(extraction)).toEqual([
      { code: 'review_required', message: 'Sentence from the list.' },
      { code: 'ocr_suggested', message: 'ocr_suggested' },
    ])
  })

  it('reads codes even when a payload sends warning_details alone', () => {
    expect(importWarnings({ warning_details: [ORDER] })).toEqual([{ code: 'pdf_reading_order', message: 'PDF order note.' }])
  })
})

describe('A5: legacy payloads (no warning_details)', () => {
  const legacy = (warnings, extra = {}) => {
    const p = payload([], extra)
    delete p.warning_details
    return { ...p, warnings }
  }

  it('still hides the two known sentences by wording', () => {
    const review = importReview(legacy(['Please check the draft.', LEGACY_UNREADABLE, LEGACY_EXCLUDED]))
    expect(review.warnings).toEqual(['Please check the draft.'])
  })

  it('shows a reworded legacy sentence rather than hiding it', () => {
    const review = importReview(legacy(['Some glyphs were skipped.']))
    expect(review.warnings).toEqual(['Some glyphs were skipped.'])
  })

  it('uses the sentences when warning_details does not line up with them', () => {
    const mismatched = { ...payload([REVIEW]), warnings: ['Please check the draft.', LEGACY_UNREADABLE, 'Extra note.'] }
    expect(importReview(mismatched).warnings).toEqual(['Please check the draft.', 'Extra note.'])
  })
})

describe('A5: rendered import review', () => {
  it('shows kept warnings and hides the coded duplicates in the Imported draft box', () => {
    const future = { code: 'ocr_suggested', message: 'A newer extractor note.' }
    const html = renderToStaticMarkup(
      <SyllabusEditor
        syllabusId="a5"
        initial={{ ...toDraftState(TREE, 'uploaded'), teacher_id: 'T1' }}
        isAiDraft={false}
        isNewDraft
        isUploadedDraft
        autoCheck
        extraction={payload([REVIEW, UNREADABLE, EXCLUDED, future])}
        classes={[]}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    )
    expect(html).toContain('Please check the draft.')
    expect(html).toContain('A newer extractor note.')
    expect(html).not.toContain('Some glyphs were skipped.')
    expect(html).not.toContain('Some sections went to metadata.')
    // The detailed lists those two warnings point at are still there (A3/A4 intact).
    expect(html).toContain('3 text run(s) could not be read after extracted line 7.')
    expect(html).toContain('references and readings (4 lines)')
  })
})
