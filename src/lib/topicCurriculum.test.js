/**
 * Teacher-decided curriculum matches (lib/topicCurriculum.js).
 *
 * Pinned here: nothing is a match until the teacher confirms it; a rejection
 * is remembered but never read as a match; a decision about an objective that
 * was edited away is stale and is never returned; consumers see one shape.
 * All references below are synthetic fixtures, not curriculum content.
 */
import { describe, expect, it } from 'vitest'
import {
  CONFIRMED,
  REJECTED,
  applyCurriculumDecision,
  clearCurriculumDecision,
  confirmedCompetencies,
  curriculumDecisionChange,
  curriculumFor,
  curriculumForAny,
  curriculumLabel,
  curriculumRefRecord,
  decisionFor,
  pruneCurriculumRefs,
} from './topicCurriculum'

const NOW = new Date('2026-12-06T08:00:00Z')
const CAND_A = {
  reference_id: 'syn-ref-a', version: 1, document_id: 'syn-doc', document_title: 'Synthetic Standards',
  issuing_authority: 'Synthetic Board', original_text: 'Count objects up to twenty.', similarity: 0.71,
}
const CAND_B = { ...CAND_A, reference_id: 'syn-ref-b', original_text: 'Describe motion and force.', similarity: 0.42 }
const SEMANTIC = { model: { model_id: 'synthetic-test-embedder' }, reference: { corpus_id: 'corpus-abc' } }

const confirm = (objective, cand = CAND_A) =>
  curriculumRefRecord({ objective, candidate: cand, decision: CONFIRMED, semantic: SEMANTIC, now: NOW })
const reject = (objective, cand = CAND_B) =>
  curriculumRefRecord({ objective, candidate: cand, decision: REJECTED, semantic: SEMANTIC, now: NOW })

describe('curriculumRefRecord', () => {
  it('records the decision with provenance and the raw score as evidence only', () => {
    expect(confirm('  Count to twenty  ')).toEqual({
      objective: 'Count to twenty', decision: 'confirmed', reference_id: 'syn-ref-a', version: 1,
      document_id: 'syn-doc', document_title: 'Synthetic Standards', issuing_authority: 'Synthetic Board',
      original_text: 'Count objects up to twenty.', similarity: 0.71,
      model_id: 'synthetic-test-embedder', corpus_id: 'corpus-abc', decided_at: '2026-12-06T08:00:00.000Z',
    })
  })

  it('refuses a record without a decision, objective or reference', () => {
    expect(() => curriculumRefRecord({ objective: 'x', candidate: CAND_A, decision: 'maybe' })).toThrow()
    expect(() => curriculumRefRecord({ objective: ' ', candidate: CAND_A, decision: CONFIRMED })).toThrow()
    expect(() => curriculumRefRecord({ objective: 'x', candidate: {}, decision: CONFIRMED })).toThrow()
  })
})

describe('deciding', () => {
  it('a later decision on the same objective + reference replaces the earlier one', () => {
    let refs = applyCurriculumDecision([], confirm('Count to twenty'))
    refs = applyCurriculumDecision(refs, curriculumRefRecord({ objective: 'Count to twenty', candidate: CAND_A, decision: REJECTED, now: NOW }))
    expect(refs).toHaveLength(1)
    expect(decisionFor(refs, 'Count to twenty', 'syn-ref-a')).toBe(REJECTED)
  })

  it('Undo returns the candidate to undecided', () => {
    const refs = applyCurriculumDecision([], confirm('Count to twenty'))
    expect(clearCurriculumDecision(refs, 'Count to twenty', 'syn-ref-a')).toEqual([])
    expect(decisionFor([], 'Count to twenty', 'syn-ref-a')).toBeNull()
  })

  it('curriculumDecisionChange is what one panel click applies', () => {
    const confirmClick = curriculumDecisionChange({ objective: 'Count to twenty', candidate: CAND_A, decision: CONFIRMED, semantic: SEMANTIC, now: NOW })
    const refs = confirmClick([])
    expect(decisionFor(refs, 'Count to twenty', 'syn-ref-a')).toBe(CONFIRMED)
    const undo = curriculumDecisionChange({ objective: 'Count to twenty', candidate: CAND_A, decision: null })
    expect(undo(refs)).toEqual([])
  })
})

describe('stale decisions', () => {
  it('a decision whose objective is no longer on the topic is dropped', () => {
    const refs = [confirm('Count to twenty'), confirm('Old wording', CAND_B)]
    expect(pruneCurriculumRefs(refs, ['Count to twenty', 'Something new']).map((r) => r.objective)).toEqual(['Count to twenty'])
  })

  it('an edited objective is a different objective, even by one word', () => {
    expect(pruneCurriculumRefs([confirm('Count to twenty')], ['Count to thirty'])).toEqual([])
  })

  it('consumers never see a stale row an older client left on the document', () => {
    const topic = { id: 't1', learning_objectives: ['Count to thirty'], curriculum_refs: [confirm('Count to twenty')] }
    expect(curriculumFor(topic)).toEqual([])
  })
})

describe('curriculumFor - the one lookup every consumer uses', () => {
  const syllabus = {
    modules: [{
      id: 'm1',
      topics: [
        { id: 't1', learning_objectives: ['Count to twenty', 'Describe motion'], curriculum_refs: [confirm('Count to twenty'), reject('Describe motion')] },
        { id: 't2', learning_objectives: ['Unmatched'], curriculum_refs: [] },
      ],
    }],
  }

  it('returns confirmed rows only', () => {
    expect(curriculumFor(syllabus, 't1').map((r) => r.reference_id)).toEqual(['syn-ref-a'])
  })

  it('filters to one objective when asked', () => {
    expect(curriculumFor(syllabus, 't1', 'Describe motion')).toEqual([])
    expect(curriculumFor(syllabus, 't1', 'Count to twenty')).toHaveLength(1)
  })

  it('an unknown topic, a missing syllabus or a topic without decisions is empty, not an error', () => {
    expect(curriculumFor(syllabus, 'nope')).toEqual([])
    expect(curriculumFor(null, 't1')).toEqual([])
    expect(curriculumFor(syllabus, 't2')).toEqual([])
  })

  it('reads the legacy `objectives` key too', () => {
    expect(curriculumFor({ objectives: ['Count to twenty'], curriculum_refs: [confirm('Count to twenty')] })).toHaveLength(1)
  })

  it('curriculumForAny looks across several syllabi and skips nulls', () => {
    expect(curriculumForAny([null, { modules: [] }, syllabus], 't1')).toHaveLength(1)
    expect(curriculumForAny([], 't1')).toEqual([])
  })
})

describe('labels', () => {
  it('one competency reads as its text and source; several as a count; none as empty', () => {
    expect(curriculumLabel([confirm('a')])).toBe('Count objects up to twenty. (Synthetic Standards)')
    expect(curriculumLabel([confirm('a'), confirm('b', CAND_B)])).toBe('2 curriculum competencies')
    expect(curriculumLabel([reject('a')])).toBe('')
    expect(curriculumLabel(undefined)).toBe('')
  })

  it('confirmedCompetencies counts a reference once even when two objectives confirmed it', () => {
    expect(confirmedCompetencies([confirm('a'), confirm('b')])).toHaveLength(1)
  })
})
