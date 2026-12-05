// ASIS A2-A4: uploaded syllabi keep source 'uploaded'; long extraction
// diagnostics show a preview with every remaining entry one click away;
// front_matter has teacher wording. Same no-jsdom style as the S3 tests:
// pure helpers, static render, and source pins for the wiring.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

import { SyllabusEditor, syllabusSaveSource, toDraftState } from './syllabus'
import { importReview } from '@/lib/syllabusImportReview'

const source = readFileSync(fileURLToPath(new URL('./syllabus.jsx', import.meta.url)), 'utf8')

const TREE = {
  title: 'Imported Biology',
  modules: [{ title: 'Cells', topics: [{ title: 'Structure', objectives: ['Describe a cell'] }] }],
}

function render(extraction) {
  return renderToStaticMarkup(
    <SyllabusEditor
      syllabusId="a2a4"
      initial={{ ...toDraftState(TREE, 'uploaded'), teacher_id: 'T1' }}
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

const unreadable = (n) =>
  Array.from({ length: n }, (_, i) => ({
    kind: 'pdf_text_runs', runs: 1, after_line: i, section: null,
    module_index: 0, topic_index: 0, message: `Unreadable text number ${i + 1}.`,
  }))

const locations = (n) =>
  Array.from({ length: n }, (_, i) => ({
    module_index: 0, topic_index: 0, objective_index: i, locator: { page: i + 1 },
  }))

const partly = (extra) => ({
  import_status: 'partially_readable', missing: [], placeholders: [], found_metadata: [],
  excluded_sections: {}, warnings: [], tree: TREE, source: { filename: 'Long.pdf' }, ...extra,
})

describe('A2: an uploaded syllabus keeps its source', () => {
  it('saves a new uploaded draft as uploaded', () => {
    expect(syllabusSaveSource({ isUploadedDraft: true, treeSource: 'uploaded' })).toBe('uploaded')
    expect(syllabusSaveSource({ isUploadedDraft: true })).toBe('uploaded')
  })

  it('keeps uploaded when a saved upload is reopened, edited and saved again', () => {
    const reopened = toDraftState({ ...TREE, source: 'uploaded' }, 'uploaded')
    expect(reopened.source).toBe('uploaded')
    expect(syllabusSaveSource({ isAiDraft: false, isUploadedDraft: false, treeSource: reopened.source })).toBe('uploaded')
  })

  it('leaves typed and AI-generated syllabi exactly as before', () => {
    expect(syllabusSaveSource({ treeSource: 'manual' })).toBe('manual')
    expect(syllabusSaveSource({})).toBe('manual')
    expect(syllabusSaveSource({ treeSource: undefined })).toBe('manual')
    expect(syllabusSaveSource({ isAiDraft: true })).toBe('ai_generated')
    expect(syllabusSaveSource({ treeSource: 'ai_generated' })).toBe('ai_generated')
  })

  it('save(), the upload handler and the draft initialiser all carry uploaded', () => {
    const save = source.slice(source.indexOf('async function save()'), source.indexOf('function appendGeneratedModule'))
    expect(save).toContain('source: syllabusSaveSource({ isAiDraft, isUploadedDraft, treeSource: tree.source })')
    expect(save).not.toContain(": 'manual',")
    const upload = source.slice(source.indexOf('const extraction = await extractSyllabusFile(file)'))
    expect(upload.slice(0, upload.indexOf('setDraft('))).toContain("source: 'uploaded'")
    expect(source).toContain("draft.ai ? 'ai_generated' : draft.uploaded ? 'uploaded' : 'manual'")
  })
})

describe('A3: long extraction diagnostics', () => {
  it('shows the first five unreadable entries, then the rest behind a count', () => {
    const html = render(partly({ unreadable: unreadable(30) }))
    const visible = html.slice(0, html.indexOf('Show 25 more'))
    expect(html).toContain('Show 25 more (30 in total)')
    for (let i = 1; i <= 5; i += 1) expect(visible).toContain(`Unreadable text number ${i}.`)
    expect(visible).not.toContain('Unreadable text number 6.')
    // Nothing is lost: every entry is still in the page, inside the disclosure.
    for (let i = 1; i <= 30; i += 1) expect(html).toContain(`Unreadable text number ${i}.`)
    expect(html.indexOf('<details', html.indexOf('Unreadable text number 5.'))).toBeLessThan(html.indexOf('Unreadable text number 6.'))
  })

  it('adds no disclosure for a short list', () => {
    const html = render(partly({ unreadable: unreadable(5) }))
    expect(html).toContain('Unreadable text number 5.')
    expect(html).not.toContain('more (')
  })

  it('keeps every source location reachable instead of dropping all but eight', () => {
    const html = render(partly({ unreadable: unreadable(1), source_locations: locations(20) }))
    expect(html).toContain('Show 12 more (20 in total)')
    expect(html).toContain('objective 20: page 20')
    expect(html).not.toContain('.and ')
  })
})

describe('A4: front_matter wording', () => {
  it('names the opening lines in teacher wording, keeping the kind unchanged', () => {
    const review = importReview(partly({ unreadable: [], import_status: 'complete', excluded_sections: { front_matter: 3 } }))
    expect(review.excluded).toEqual([{ kind: 'front_matter', label: 'opening lines before the course title', count: 3 }])
  })

  it('renders that label in the import review', () => {
    const html = render(partly({ import_status: 'complete', unreadable: [], excluded_sections: { front_matter: 2 } }))
    expect(html).toContain('opening lines before the course title (2 lines)')
    expect(html).not.toContain('front matter')
  })
})
