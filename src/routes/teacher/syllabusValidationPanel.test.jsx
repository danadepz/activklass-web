/**
 * The validation panel is an integration point, not a gate.
 *
 * What is pinned here:
 * - the editor really renders the panel, so later phases do not have to
 *   re-discover where the check belongs;
 * - the panel is present before anyone clicks, and the Save button it sits
 *   beside is not disabled by validation state;
 * - the summary reports structure, duplicates and the honest "not checked"
 *   state without pretending curriculum alignment ran.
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

describe('ValidationSummary - what a teacher sees', () => {
  it('shows the three Phase 1 counts', () => {
    const html = renderToStaticMarkup(<ValidationSummary report={REPORT} />)
    expect(html).toContain('Structural')
    expect(html).toContain('>1<')
    expect(html).toContain('Duplicates')
    expect(html).toContain('>2<')
    expect(html).toContain('Not checked')
    expect(html).toContain('>3<')
  })

  it('shows uncalibrated semantic candidates with provenance, never a percentage', () => {
    const semantic = {
      contract: 'activklass.semantic_matching',
      status: 'ok',
      calibration: { status: 'uncalibrated', thresholds: null },
      reference: { status: 'available', reference_count: 1 },
      objectives: [
        {
          module_index: 0,
          topic_index: 0,
          objective_index: 0,
          text: 'Solve quadratic equations',
          semantic_status: 'candidates',
          candidates: [
            {
              reference_id: 'ref-1',
              version: 1,
              rank: 1,
              similarity: 0.87,
              margin: 0.12,
              tied_top: false,
              document_title: 'Synthetic Curriculum',
              issuing_authority: 'Synthetic Authority',
              source_locator: { page: 3, section: 'Algebra' },
              original_text: 'Solve quadratic equations.',
            },
          ],
          ambiguity: { status: 'not_assessed' },
        },
      ],
    }
    const html = renderToStaticMarkup(<ValidationSummary report={REPORT} semantic={semantic} />)
    expect(html).toContain('Curriculum candidates')
    expect(html).toContain('Synthetic Curriculum')
    expect(html).toContain('Synthetic Authority')
    expect(html).toContain('p. 3')
    expect(html).toContain('Raw cosine')
    expect(html).toContain('not a correctness probability')
    expect(html).not.toContain('%')
  })

  it('explains unavailable semantic matching instead of inventing candidates', () => {
    const html = renderToStaticMarkup(
      <ValidationSummary
        report={REPORT}
        semantic={{
          status: 'model_unavailable',
          reason: 'A semantic model is not configured.',
          objectives: [],
        }}
      />,
    )
    expect(html).toContain('Semantic curriculum matching is not configured yet')
    expect(html).toContain('no keyword fallback')
    expect(html).not.toContain('Raw cosine')
  })

  it('explains missing references without pretending the check passed', () => {
    const html = renderToStaticMarkup(
      <ValidationSummary
        report={REPORT}
        semantic={{
          status: 'insufficient_reference',
          reason: 'No verified curriculum reference records are configured.',
          objectives: [],
        }}
      />,
    )
    expect(html).toContain('No verified curriculum reference is available')
    expect(html).toContain('no similarity scores')
  })

  it('does not call a failed reference load a missing reference', () => {
    const html = renderToStaticMarkup(
      <ValidationSummary
        report={REPORT}
        semantic={{
          status: 'reference_load_failed',
          reason: 'The curriculum reference corpus could not be loaded.',
          objectives: [],
        }}
      />,
    )
    expect(html).toContain('could not be completed')
    expect(html).not.toContain('No verified curriculum reference is available')
  })

  it('says curriculum alignment is not configured, rather than implying a pass', () => {
    const html = renderToStaticMarkup(<ValidationSummary report={REPORT} />)
    expect(html).toContain('Curriculum alignment is not configured yet')
  })

  it('counts module and sub-module findings, not only objective statuses', () => {
    const html = renderToStaticMarkup(
      <ValidationSummary
        report={{
          ...REPORT,
          summary: {
            ...REPORT.summary,
            structural_issues: 5,
            by_status: { ...REPORT.summary.by_status, structural_issue: 0 },
          },
        }}
      />,
    )
    expect(html).toContain('>5<')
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

  it('shows an imported draft banner and its source locations before Save', () => {
    const initial = {
      ...toDraftState(
        {
          title: 'Imported Mathematics',
          modules: [
            {
              title: 'Algebra',
              topics: [{ title: 'Quadratics', objectives: ['Solve quadratic equations'] }],
            },
          ],
        },
        'manual',
      ),
      teacher_id: 'T1',
    }
    const html = renderToStaticMarkup(
      <SyllabusEditor
        syllabusId="uploaded-1"
        initial={initial}
        isAiDraft={false}
        isNewDraft
        isUploadedDraft
        autoCheck
        extraction={{
          source: { filename: 'Syllabus.pdf', pages: 1 },
          source_locations: [
            { module_index: 0, topic_index: 0, objective_index: 0, locator: { page: 1, line: 4 } },
          ],
          warnings: ['2 text run(s) use an embedded font encoding that cannot be read and were left out.'],
        }}
        classes={[]}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    )
    expect(html).toContain('Imported draft')
    expect(html).toContain('Syllabus.pdf')
    expect(html).toContain('Source locations for 1 extracted objectives')
    expect(html).toContain('page 1, line 4')
    expect(html).toContain('2 text run(s) use an embedded font encoding')
  })

  it('does not show a page count when extraction reports it unknown', () => {
    const initial = {
      ...toDraftState(
        {
          title: 'Imported Mathematics',
          modules: [
            {
              title: 'Algebra',
              topics: [{ title: 'Quadratics', objectives: ['Solve quadratic equations'] }],
            },
          ],
        },
        'manual',
      ),
      teacher_id: 'T1',
    }
    const html = renderToStaticMarkup(
      <SyllabusEditor
        syllabusId="uploaded-unknown-pages"
        initial={initial}
        isAiDraft={false}
        isNewDraft
        isUploadedDraft
        autoCheck
        extraction={{
          source: { filename: 'ObjectStream.pdf', pages: null },
          source_locations: [
            { module_index: 0, topic_index: 0, objective_index: 0, locator: { line: 4 } },
          ],
        }}
        classes={[]}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    )
    expect(html).toContain('Imported draft')
    expect(html).not.toContain('Source:')
    expect(html).toContain('line 4')
  })
})
