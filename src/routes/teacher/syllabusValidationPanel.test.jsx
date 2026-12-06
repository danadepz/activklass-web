/**
 * The validation panel is an integration point, not a gate.
 *
 * What is pinned here:
 * - the editor really renders the panel, so later phases do not have to
 *   re-discover where the check belongs;
 * - the panel is present before anyone clicks, and the Save button it sits
 *   beside is not disabled by validation state;
 * - the summary reports structure and duplicates, and curriculum matching only as
 *   a small status or an optional review of VERIFIED references - never synthetic
 *   references, ranks, raw scores, model names or disclaimers.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SyllabusEditor, toDraftState } from './syllabus'
import { ValidationSummary } from './SyllabusValidationPanel'
import { validationFindings } from '@/lib/syllabusValidation'

const REPORT = {
  contract: 'activklass.syllabus_validation',
  schema_version: 1,
  phase: 1,
  advisory: true,
  reference: { status: 'not_configured', alignment_evaluated: false },
  summary: {
    by_status: { structural_issue: 1, duplicate: 2, insufficient_reference: 3 },
  },
  warnings: ['This syllabus has no learning objectives yet.'],
  modules: [
    {
      module_index: 0,
      title: 'Algebra',
      issues: [{ code: 'module_title_missing', message: 'Module has no title.', severity: 'error' }],
      topics: [
        {
          topic_index: 0,
          title: 'Quadratics',
          issues: [],
          objectives: [
            {
              objective_index: 0,
              status: 'duplicate',
              message: 'Same wording as another learning objective in this syllabus.',
            },
            {
              objective_index: 1,
              status: 'insufficient_reference',
              message: 'Not checked against a curriculum reference.',
            },
          ],
        },
      ],
    },
  ],
}

// What the synthetic test corpus actually returns (labels from the backend's
// tests/synthetic_curriculum.py), at several levels and subjects.
const SYNTHETIC_TITLE = '[SYNTHETIC - NOT OFFICIAL CURRICULUM] Grade 4 Science'
const SYNTHETIC_AUTHORITY = 'ActivKlass synthetic test fixture (not a real issuing authority)'
const candidate = (overrides) => ({
  reference_id: 'ref-1', version: 1, rank: 1, similarity: 0.87, margin: 0.12, tied_top: false,
  source_locator: { page: 3, section: 'Unit 1' }, original_text: 'Describe the three states of matter.',
  ...overrides,
})
const semanticWith = (candidates, model = { model_id: 'intfloat/multilingual-e5-small', languages: ['multilingual', 'en', 'tl'], language_coverage: { status: 'unverified', requested: ['fil'] } }) => ({
  contract: 'activklass.semantic_matching',
  status: 'ok',
  calibration: { status: 'uncalibrated', thresholds: null },
  model,
  objectives: [{
    module_index: 0, topic_index: 0, objective_index: 0,
    text: 'Ilarawan ang tatlong anyo ng bagay.', semantic_status: 'candidates',
    candidates, ambiguity: { status: 'not_assessed' },
  }],
})
const editorTree = { modules: [{ topics: [{ curriculum_refs: [] }] }] }
// Nothing technical may reach the normal syllabus view.
const DIAGNOSTICS = [
  'SYNTHETIC', 'synthetic', 'test fixture', 'Raw scores', 'cosine', '0.870', 'similarity', 'confidence',
  'Ambiguity', 'ambiguity', 'uncalibrated', 'percentage', 'matching model', 'MiniLM', 'e5', 'multilingual',
  'English-only', 'not listed by name', 'Curriculum candidates', '#1', '#2', 'keyword fallback',
]
const expectClean = (html) => { for (const word of DIAGNOSTICS) expect(html).not.toContain(word) }

describe('ValidationSummary - what a teacher sees', () => {
  it('lists the findings without count chips or a technical "not checked" count', () => {
    const html = renderToStaticMarkup(<ValidationSummary report={REPORT} />)
    expect(html).toContain('Module has no title.')
    expect(html).toContain('Same wording as another learning objective in this syllabus.')
    for (const chip of ['Structural', 'Duplicates', 'Not checked']) expect(html).not.toContain(chip)
    expect(html).not.toContain('Curriculum alignment is not configured')
  })

  it('never shows synthetic references: one small status line instead, nothing to confirm', () => {
    for (const [title, authority] of [
      [SYNTHETIC_TITLE, SYNTHETIC_AUTHORITY],
      ['[SYNTHETIC - NOT OFFICIAL CURRICULUM] Kindergarten Early Literacy', SYNTHETIC_AUTHORITY],
      ['[SYNTHETIC - NOT OFFICIAL CURRICULUM] BS Information Technology - Introduction to Programming', SYNTHETIC_AUTHORITY],
    ]) {
      const semantic = semanticWith([
        candidate({ document_title: title, issuing_authority: authority }),
        candidate({ reference_id: 'ref-2', rank: 2, similarity: 0.85, document_title: title, issuing_authority: authority }),
      ])
      const html = renderToStaticMarkup(<ValidationSummary report={REPORT} semantic={semantic} tree={editorTree} onCurriculumChange={() => {}} />)
      expect(html).toContain('no verified curriculum references are available for this subject and level yet')
      expect(html).not.toContain('>Confirm<')
      expect(html).not.toContain('Describe the three states of matter')
      expectClean(html)
    }
  })

  it('a verified reference is offered as one optional, collapsed suggestion with no rank, score or model', () => {
    const semantic = semanticWith([
      candidate({ document_title: 'Example Science Standards', issuing_authority: 'Example Authority' }),
      candidate({ reference_id: 'ref-2', rank: 2, similarity: 0.85, document_title: 'Example Science Standards', original_text: 'Second suggestion.' }),
    ])
    const html = renderToStaticMarkup(<ValidationSummary report={REPORT} semantic={semantic} tree={editorTree} onCurriculumChange={() => {}} />)
    expect(html).toContain('<details')
    expect(html).not.toContain('<details open')
    expect(html).toContain('Curriculum suggestions for 1 objective (optional)')
    expect(html).toContain('Describe the three states of matter.')
    expect(html).toContain('Example Science Standards')
    expect(html).not.toContain('Second suggestion.')
    expect(html.split('>Confirm<').length - 1).toBe(1)
    expect(html).toContain('Nothing is linked until you confirm')
    expectClean(html)
  })

  it('an unset or unsupported language turns suggestions off in plain words, saving untouched', () => {
    const html = renderToStaticMarkup(<ValidationSummary report={REPORT} semantic={{
      status: 'language_not_supported', reason: 'Curriculum matching needs the Language of Instruction set to English or Tagalog.',
      model: { model_id: null, language_coverage: { requested: ['taglish'] } }, objectives: [],
    }} tree={editorTree} onCurriculumChange={() => {}} />)
    expect(html).toContain('Curriculum suggestions are off until Language of Instruction is set to English or Tagalog. You can still edit and save the syllabus.')
    expect(html).not.toContain('>Confirm<')
    expect(html).not.toContain('Taglish')
    expect(html).not.toContain('taglish')
    expectClean(html)
  })

  it('an unavailable check is one small status line, with no reason text or model detail', () => {
    for (const status of ['model_unavailable', 'semantic_unavailable', 'reference_load_failed', 'invalid_input']) {
      const html = renderToStaticMarkup(<ValidationSummary report={REPORT} semantic={{
        status, reason: 'the selected model does not declare: fil', model: { language_coverage: { requested: ['fil'] } }, objectives: [],
      }} />)
      expect(html).toContain('Curriculum suggestions are unavailable right now. You can still edit and save the syllabus.')
      expect(html).not.toContain('does not declare')
      expectClean(html)
    }
  })

  it('missing references say so plainly and never invent a match', () => {
    const html = renderToStaticMarkup(<ValidationSummary report={REPORT} semantic={{
      status: 'insufficient_reference', reason: 'No verified curriculum reference records are configured.', objectives: [],
    }} />)
    expect(html).toContain('no verified curriculum references are available')
    expect(html).not.toContain('records are configured')
    expectClean(html)
  })

  it('a clean report is one short line', () => {
    const html = renderToStaticMarkup(<ValidationSummary report={{ ...REPORT, warnings: [], modules: [] }} />)
    expect(html).toContain('No structure problems or repeated wording found.')
  })

  it('lists actionable findings and skips objectives with no finding', () => {
    const findings = validationFindings(REPORT)
    expect(findings.map((f) => f.message)).toEqual(
      expect.arrayContaining([
        'This syllabus has no learning objectives yet.',
        'Module has no title.',
        'Same wording as another learning objective in this syllabus.',
      ]),
    )
    expect(findings.some((f) => f.message.includes('Not checked against'))).toBe(false)
  })
})

describe('SyllabusEditor integration', () => {
  function editor() {
    const initial = {
      ...toDraftState(
        {
          title: 'Grade 10 Mathematics',
          modules: [
            {
              title: 'Algebra',
              topics: [{ title: 'Quadratics', objectivesText: 'Solve quadratic equations' }],
            },
          ],
        },
        'manual',
      ),
      teacher_id: 'T1',
    }
    return renderToStaticMarkup(
      <SyllabusEditor
        syllabusId="syl-1"
        initial={initial}
        isAiDraft={false}
        isNewDraft={false}
        classes={[]}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    )
  }

  it('renders the advisory panel inside the editor', () => {
    const html = editor()
    expect(html).toContain('Syllabus Check')
    expect(html).toContain('Advisory only')
    expect(html).toContain('Check Syllabus')
  })

  it('leaves Save enabled and independent of the check', () => {
    const html = editor()
    const at = html.lastIndexOf('Save Syllabus')
    expect(at).toBeGreaterThan(-1)
    const buttonAt = html.lastIndexOf('<button', at)
    const tag = html.slice(buttonAt, html.indexOf('>', buttonAt) + 1)
    expect(tag).not.toContain('disabled')
  })

  function uploaded(extraction) {
    const initial = {
      ...toDraftState(
        { title: 'Imported Mathematics', modules: [{ title: 'Algebra', topics: [{ title: 'Quadratics', objectives: ['Solve quadratic equations'] }] }] },
        'manual',
      ),
      teacher_id: 'T1',
    }
    return renderToStaticMarkup(
      <SyllabusEditor syllabusId="uploaded-1" initial={initial} isAiDraft={false} isNewDraft isUploadedDraft autoCheck
        extraction={extraction} classes={[]} onSaved={() => {}} onCancel={() => {}} />,
    )
  }

  it('an imported draft shows one compact notice, with no line numbers or parser detail', () => {
    const html = uploaded({
      source: { filename: 'Syllabus.pdf', pages: 1 },
      source_locations: [{ module_index: 0, topic_index: 0, objective_index: 0, locator: { page: 1, line: 4 } }],
      warnings: ['2 text run(s) use an embedded font encoding that cannot be read and were left out.'],
    })
    expect(html).toContain('Imported from PDF. Please review the extracted content before saving.')
    expect(html).toContain('Solve quadratic equations')
    for (const hidden of ['Imported draft', 'Source locations', 'page 1, line 4', 'line 4', 'Source:', 'embedded font encoding']) {
      expect(html).not.toContain(hidden)
    }
  })

  it('keeps the main syllabus information visible and the optional details collapsed', () => {
    const html = uploaded({ source: { filename: 'Syllabus.pdf' } })
    const fold = html.indexOf('More details')
    for (const key of ['subject', 'education_level', 'grade_level', 'year_level', 'program', 'language']) {
      expect(html.indexOf(`data-scope-field="${key}"`)).toBeLessThan(fold)
    }
    expect(html).not.toContain('Syllabus Context')
  })
})
