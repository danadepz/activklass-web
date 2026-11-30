import { describe, expect, it } from 'vitest'
import { assessmentRegenerationInputs, attachReviewedTopicMetadata } from './assessmentRegenerationInputs'

const fallback = {
  topic: 'Remediation topic',
  objectives: ['Fallback objective'],
  bloomsLevels: ['apply'],
  bloomAllocation: { remember: 0, understand: 0, apply: 2, analyze: 0, evaluate: 0, create: 0 },
}

describe('assessmentRegenerationInputs', () => {
  it('uses the teacher-edited Bloom levels, topic labels and objectives from the remediation review', () => {
    const inputs = assessmentRegenerationInputs({ questions: [
      { blooms_level: 'analyze', topic_label: 'Cells', objective: 'Compare cell structures' },
      { blooms_level: 'apply', topic_label: 'Genetics', objective: 'Apply inheritance rules' },
      { blooms_level: 'analyze', topic_label: 'Cells', objective: 'Compare cell structures' },
    ] }, fallback)

    expect(inputs).toEqual({
      topic: 'Cells; Genetics',
      objectives: ['Compare cell structures', 'Apply inheritance rules'],
      bloomsLevels: ['apply', 'analyze'],
      bloomAllocation: { remember: 0, understand: 0, apply: 1, analyze: 2, evaluate: 0, create: 0 },
      bloomIssue: null,
    })
  })

  it('uses the established structured fallback when any question has no valid Bloom tag', () => {
    const inputs = assessmentRegenerationInputs({ questions: [
      { blooms_level: 'apply', topic_label: 'Cells', objective: 'Apply cell theory' },
      { blooms_level: '', topic_label: 'Genetics', objective: '' },
    ] }, fallback)

    expect(inputs).toEqual({
      topic: 'Cells; Genetics',
      objectives: ['Apply cell theory'],
      bloomsLevels: fallback.bloomsLevels,
      bloomAllocation: fallback.bloomAllocation,
      bloomIssue: 'Choose a Bloom level for each reviewed question before regenerating.',
    })
  })

  it('requires complete edited Bloom tags rather than silently reverting them to evidence defaults', () => {
    const inputs = assessmentRegenerationInputs({ questions: [
      { blooms_level: 'create', topic_label: 'Design', objective: 'Create a model' },
      { blooms_level: '', topic_label: 'Design', objective: 'Create a model' },
    ] }, fallback)

    expect(inputs.bloomIssue).toMatch(/Choose a Bloom level for each reviewed question/)
    expect(inputs.bloomsLevels).toEqual(fallback.bloomsLevels)
  })

  it('does not alter default values when there is no in-review assessment', () => {
    expect(assessmentRegenerationInputs(null, fallback)).toEqual({ ...fallback, bloomIssue: null })
  })

  it('carries an unambiguous reviewed topic and preserves generated Bloom/objective output', () => {
    const generated = [
      { text: 'Generated question 1', blooms_level: 'analyze', objective: 'Compare cell structures' },
      { text: 'Generated question 2', blooms_level: 'apply', objective: 'Apply inheritance rules' },
    ]
    const draft = attachReviewedTopicMetadata(generated, { questions: [
      { topic_label: 'Cells' },
      { topic_label: ' Cells ' },
    ] }, 'topic-1', 'Fractions')

    expect(draft).toEqual([
      { ...generated[0], topic_id: 'topic-1', topic_label: 'Cells' },
      { ...generated[1], topic_id: 'topic-1', topic_label: 'Cells' },
    ])
    expect(draft.map(({ blooms_level, objective }) => [blooms_level, objective])).toEqual([
      ['analyze', 'Compare cell structures'], ['apply', 'Apply inheritance rules'],
    ])
  })

  it('does not positionally assign differing or partially blank reviewed labels', () => {
    const generated = [{ text: 'Q1' }, { text: 'Q2' }, { text: 'Q3' }]
    const draft = attachReviewedTopicMetadata(generated, { questions: [
      { topic_label: 'Cells' }, { topic_label: '' }, { topic_label: 'Genetics' },
    ] }, 'topic-1', 'Fractions')

    expect(draft.map((question) => question.topic_label)).toEqual(['Fractions', 'Fractions', 'Fractions'])
  })

  it('keeps topic metadata absent when neither reviewed nor fallback metadata identifies it', () => {
    const draft = attachReviewedTopicMetadata([{ text: 'Q1' }], { questions: [] }, null, null)
    expect(draft[0]).toMatchObject({ topic_id: null, topic_label: null })
  })
})
