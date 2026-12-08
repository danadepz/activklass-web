/**
 * The teacher Confirm/Reject flow on a report produced by the REAL
 * all-MiniLM-L6-v2 model (captured from POST /api/syllabus/validate in the
 * backend worktree, see the fixture's `_note`). The records it ranks are the
 * backend's SYNTHETIC test corpus, not curriculum; this pins that the panel,
 * the saved topic and the scaffold request handle real model output, not that
 * the model is accurate.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase', () => ({ db: {}, auth: {}, storage: {} }))

import { toDraftState } from './syllabus'
import { SemanticSummary } from './SyllabusValidationPanel'
import { toSavedModules } from '@/lib/syllabusSave'
import { CONFIRMED, REJECTED, curriculumDecisionChange, curriculumFor } from '@/lib/topicCurriculum'
import { scaffoldMaterialRequest } from '@/features/classes/scaffoldMaterialRequest'
import captured from './realModelSemanticReport.synthetic.json'

const { semantic, syllabus } = captured
const [first, second] = semantic.objectives
const ids = () => { let n = 0; return () => `id-${++n}` }

describe('a real-model report over synthetic references never reaches the teacher as a match', () => {
  it('is the real model, uncalibrated, over the synthetic corpus', () => {
    expect(semantic.status).toBe('ok')
    expect(semantic.model.model_id).toBe('all-MiniLM-L6-v2')
    expect(semantic.calibration.status).toBe('uncalibrated')
    for (const o of semantic.objectives) {
      for (const c of o.candidates) expect(c.document_title).toContain('SYNTHETIC')
    }
  })

  it('the normal view shows none of it: the references are synthetic, so only a status line', () => {
    const tree = { modules: [{ topics: [{ curriculum_refs: [] }] }] }
    const html = renderToStaticMarkup(<SemanticSummary semantic={semantic} tree={tree} onCurriculumChange={() => {}} />)
    expect(html).not.toContain('>Confirm<')
    expect(html).not.toContain('SYNTHETIC')
    expect(html).not.toContain(first.candidates[0].original_text)
    expect(html).toContain('no verified curriculum references are available')
  })

  it('a confirm and a reject are saved on the topic, and only the confirmed one reaches a scaffold', () => {
    let refs = []
    refs = curriculumDecisionChange({ objective: first.text, candidate: first.candidates[0], decision: CONFIRMED, semantic })(refs)
    refs = curriculumDecisionChange({ objective: second.text, candidate: second.candidates[0], decision: REJECTED, semantic })(refs)

    const draft = toDraftState(syllabus, 'manual')
    draft.modules[0].topics[0].curriculum_refs = refs
    const saved = toSavedModules(draft.modules, ids())
    const topic = saved[0].topics[0]
    expect(topic.curriculum_refs).toHaveLength(2)
    expect(topic.curriculum_refs[0]).toMatchObject({
      reference_id: first.candidates[0].reference_id,
      model_id: 'all-MiniLM-L6-v2',
      similarity: first.candidates[0].similarity,
    })

    const confirmed = curriculumFor(topic)
    expect(confirmed.map((r) => r.reference_id)).toEqual([first.candidates[0].reference_id])
    expect(first.candidates[0].reference_id).not.toBe(second.candidates[0].reference_id)

    const request = scaffoldMaterialRequest({ plan: { topic: topic.title }, curriculumRefs: confirmed })
    expect(request.topic).toContain(`- ${first.candidates[0].original_text}`)
    expect(request.topic).not.toContain(second.candidates[0].original_text)
  })
})
