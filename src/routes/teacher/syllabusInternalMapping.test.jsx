/**
 * The syllabus-internal mapping review: collapsed, optional, Confirm/Dismiss,
 * no scores, model names or technical words, and off for unsupported languages.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InternalSummary } from './SyllabusValidationPanel'

const tree = { modules: [
  { topics: [{ id: 't1', title: 'Fractions', related_topic_ids: [] }, { id: 't2', title: 'Decimals' }] },
  { topics: [{ id: 't3', title: 'Angles', related_topic_ids: [] }] },
] }
const ref = (m, t, title) => ({ module_index: m, topic_index: t, title })
const internal = {
  status: 'ok',
  model: { model_id: 'all-MiniLM-L6-v2', language: 'en' },
  calibration: { status: 'uncalibrated' },
  placements: [
    { ...ref(0, 0, 'Fractions'), objective_index: 1, text: 'Classify an angle', own_similarity: 0.12, alternative: { ...ref(1, 0, 'Angles'), similarity: 0.91 }, alternative_ranks_higher: true },
    { ...ref(0, 0, 'Fractions'), objective_index: 0, text: 'Add fractions', own_similarity: 0.8, alternative: { ...ref(0, 1, 'Decimals'), similarity: 0.4 }, alternative_ranks_higher: false },
  ],
  related: [
    { ...ref(0, 0, 'Fractions'), related: [{ ...ref(1, 0, 'Angles'), similarity: 0.55, rank: 1 }] },
    { ...ref(1, 0, 'Angles'), related: [{ ...ref(0, 0, 'Fractions'), similarity: 0.55, rank: 1 }] },
  ],
}
const TECH = ['0.91', '0.55', 'similarity', 'MiniLM', 'model', 'cosine', 'uncalibrated', 'score', 'rank', 'confidence']
const render = (props) => renderToStaticMarkup(<InternalSummary internal={internal} tree={tree} onTopicLinkChange={() => {}} {...props} />)

describe('Objective placement and Related topics review', () => {
  it('shows both sections collapsed, with Confirm and Dismiss, and no technical detail', () => {
    const html = render()
    expect(html).toContain('Objective placement: 1 to review (optional)')
    expect(html).toContain('Related topics: 1 to review (optional)')
    expect(html).not.toContain('<details open')
    expect(html).toContain('Classify an angle')
    expect(html).not.toContain('Add fractions') // ranked lower than its own topic: not suggested
    expect(html).toContain('Nothing is moved')
    expect(html.split('>Confirm<').length - 1).toBe(2)
    expect(html.split('>Dismiss<').length - 1).toBe(2)
    for (const word of TECH) expect(html).not.toContain(word)
  })

  it('a confirmed link shows as linked by the teacher with Undo', () => {
    const link = (topic_id, own_title, other_title) => ({ topic_id, own_title, other_title, own_objective: null, other_objective: null })
    const linkedTree = { modules: [
      { topics: [{ id: 't1', title: 'Fractions', related_topic_links: [link('t3', 'Fractions', 'Angles')] }, { id: 't2', title: 'Decimals' }] },
      { topics: [{ id: 't3', title: 'Angles', related_topic_links: [link('t1', 'Angles', 'Fractions')] }] },
    ] }
    const html = render({ tree: linkedTree })
    expect(html.split('Linked by you').length - 1).toBe(2)
    expect(html).toContain('>Undo<')
    expect(html).not.toContain('>Confirm<')
  })

  it('without an editor callback it is read-only', () => {
    const html = render({ onTopicLinkChange: null })
    expect(html).not.toContain('>Confirm<')
    expect(html).not.toContain('>Dismiss<')
  })

  it('renders nothing when mapping is off or has nothing to suggest', () => {
    for (const status of ['language_not_supported', 'model_unavailable', 'not_enough_topics', 'embedding_failed']) {
      expect(render({ internal: { status, placements: [], related: [] } })).toBe('')
    }
    expect(render({ internal: null })).toBe('')
    expect(render({ internal: { ...internal, placements: [internal.placements[1]], related: [] } })).toBe('')
  })
})
