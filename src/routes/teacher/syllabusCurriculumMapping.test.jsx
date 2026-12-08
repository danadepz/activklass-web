/**
 * Steps 1-2 of the syllabus-to-learning integration.
 *
 * 1. Typed, AI-generated and uploaded syllabi load into the same editor shape
 *    and SAVE the same `modules` (the save payload, not just the validation
 *    payload syllabusCrossPath.test.js already pins), with curriculum
 *    decisions surviving the round trip on every path.
 * 2. The panel offers Confirm / Reject only as a teacher control, shows a
 *    stored decision, and a decision whose objective was edited away is not
 *    saved.
 * Synthetic fixtures only; no embedder or reference corpus is involved here.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }))

import { toDraftState } from './syllabus'
import { SemanticSummary } from './SyllabusValidationPanel'
import { toSavedModules } from '@/lib/syllabusSave'
import { CONFIRMED, REJECTED, curriculumRefRecord } from '@/lib/topicCurriculum'

const CANDIDATE = {
  reference_id: 'syn-ref-a', version: 1, document_id: 'syn-doc', document_title: 'Synthetic Standards',
  original_text: 'Count objects up to twenty.', similarity: 0.71, rank: 1,
}
const confirmed = curriculumRefRecord({ objective: 'Count to twenty', candidate: CANDIDATE, decision: CONFIRMED, now: new Date('2026-12-06T00:00:00Z') })

const topic = (objectivesKey) => ({
  id: 't1',
  title: 'Counting',
  [objectivesKey]: ['Count to twenty', 'Compare two groups'],
  curriculum_refs: [confirmed],
  resources: [],
})
const tree = (objectivesKey, extra = {}) => ({
  title: 'Synthetic Mathematics',
  description: 'Synthetic fixture.',
  modules: [{ id: 'm1', title: 'Numbers', description: '', topics: [{ ...topic(objectivesKey), ...extra }] }],
})

// Typed/saved and uploaded trees carry learning_objectives; an AI draft uses
// `objectives` and SYLLABUS_SCHEMA's extra topic fields.
const TYPED = tree('learning_objectives')
const UPLOADED = tree('learning_objectives')
const GENERATED = tree('objectives', { melc_code: '', summary: 'Synthetic summary.', key_terms: [] })

const ids = () => { let n = 0; return () => `id-${++n}` }

describe('the three creation paths save the same structure', () => {
  const saved = [
    toSavedModules(toDraftState(TYPED, 'manual').modules, ids()),
    toSavedModules(toDraftState(GENERATED, 'ai_generated').modules, ids()),
    toSavedModules(toDraftState(UPLOADED, 'uploaded').modules, ids()),
  ]

  it('typed, AI and uploaded produce identical saved modules', () => {
    expect(saved[0]).toEqual(saved[1])
    expect(saved[1]).toEqual(saved[2])
    expect(saved[0][0].topics[0].learning_objectives).toEqual(['Count to twenty', 'Compare two groups'])
    expect(saved[0][0].topics[0]).not.toHaveProperty('objectives')
    expect(saved[0][0].topics[0]).not.toHaveProperty('objectivesText')
  })

  it('a confirmed curriculum decision survives load and save on every path', () => {
    for (const modules of saved) expect(modules[0].topics[0].curriculum_refs).toEqual([confirmed])
  })

  it('a reopened syllabus saves the same decisions again (round trip)', () => {
    const reopened = toDraftState({ ...TYPED, modules: saved[0] }, 'manual')
    expect(toSavedModules(reopened.modules, ids())).toEqual(saved[0])
  })

  it('documents saved before this change (no curriculum_refs) still load and save', () => {
    const legacy = tree('learning_objectives')
    delete legacy.modules[0].topics[0].curriculum_refs
    const out = toSavedModules(toDraftState(legacy, 'manual').modules, ids())
    expect(out[0].topics[0].curriculum_refs).toEqual([])
    expect(out[0].topics[0].learning_objectives).toHaveLength(2)
  })
})

describe('stale decisions are invalidated at save', () => {
  it('editing the objective a decision is about drops that decision', () => {
    const state = toDraftState(TYPED, 'manual')
    state.modules[0].topics[0].objectivesText = 'Count to thirty\nCompare two groups'
    expect(toSavedModules(state.modules, ids())[0].topics[0].curriculum_refs).toEqual([])
  })

  it('deleting the objective drops it; untouched objectives keep theirs', () => {
    const state = toDraftState(TYPED, 'manual')
    state.modules[0].topics[0].objectivesText = 'Count to twenty'
    expect(toSavedModules(state.modules, ids())[0].topics[0].curriculum_refs).toEqual([confirmed])
    state.modules[0].topics[0].objectivesText = 'Compare two groups'
    expect(toSavedModules(state.modules, ids())[0].topics[0].curriculum_refs).toEqual([])
  })

  it('whitespace-only changes are not edits', () => {
    const state = toDraftState(TYPED, 'manual')
    state.modules[0].topics[0].objectivesText = '  Count to twenty  \n\nCompare two groups'
    expect(toSavedModules(state.modules, ids())[0].topics[0].curriculum_refs).toEqual([confirmed])
  })
})

describe('the panel is a teacher control, not an automatic match', () => {
  // The review is offered only for a VERIFIED (non-synthetic) reference; the
  // synthetic CANDIDATE above is covered by the last case.
  const REVIEWED = { ...CANDIDATE, document_title: 'Example Standards' }
  const report = (candidate) => ({
    status: 'ok',
    model: { model_id: 'test-embedder' },
    reference: { corpus_id: 'corpus-abc' },
    objectives: [{
      module_index: 0, topic_index: 0, objective_index: 0, text: 'Count to twenty',
      semantic_status: 'candidates', candidates: [candidate], ambiguity: { status: 'single_candidate' },
    }],
  })
  const semantic = report(REVIEWED)
  const editorTree = (refs) => ({ modules: [{ topics: [{ curriculum_refs: refs }] }] })

  it('without a change handler (read-only use) no decision buttons render', () => {
    const html = renderToStaticMarkup(<SemanticSummary semantic={semantic} />)
    expect(html).not.toContain('>Confirm<')
    expect(html).not.toContain('>Reject<')
  })

  it('an undecided candidate offers Confirm and Reject, and says nothing is linked yet', () => {
    const html = renderToStaticMarkup(<SemanticSummary semantic={semantic} tree={editorTree([])} onCurriculumChange={() => {}} />)
    expect(html).toContain('>Confirm<')
    expect(html).toContain('>Reject<')
    expect(html).toContain('Nothing is linked until you confirm')
  })

  it('a stored confirmation shows as the teacher’s decision with Undo', () => {
    const html = renderToStaticMarkup(<SemanticSummary semantic={semantic} tree={editorTree([confirmed])} onCurriculumChange={() => {}} />)
    expect(html).toContain('Confirmed by you')
    expect(html).toContain('>Undo<')
    expect(html).not.toContain('>Confirm<')
  })

  it('a stored rejection shows as rejected', () => {
    const rejected = curriculumRefRecord({ objective: 'Count to twenty', candidate: CANDIDATE, decision: REJECTED })
    const html = renderToStaticMarkup(<SemanticSummary semantic={semantic} tree={editorTree([rejected])} onCurriculumChange={() => {}} />)
    expect(html).toContain('Rejected by you')
  })

  it('a synthetic reference is never offered for confirmation, even with stored decisions', () => {
    const html = renderToStaticMarkup(<SemanticSummary semantic={report(CANDIDATE)} tree={editorTree([confirmed])} onCurriculumChange={() => {}} />)
    expect(html).not.toContain('>Confirm<')
    expect(html).not.toContain('Synthetic Standards')
    expect(html).toContain('no verified curriculum references are available')
  })

  it('the unavailable states offer nothing to confirm', () => {
    for (const status of ['insufficient_reference', 'model_unavailable']) {
      const html = renderToStaticMarkup(<SemanticSummary semantic={{ status }} tree={editorTree([])} onCurriculumChange={() => {}} />)
      expect(html).not.toContain('>Confirm<')
    }
  })
})
