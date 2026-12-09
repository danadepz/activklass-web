import { describe, expect, it } from 'vitest'
import { scaffoldMaterialRequest } from './scaffoldMaterialRequest'

describe('scaffold material generation request', () => {
  it.each([
    [{ education_level: 'Elementary', grade_level: 'Grade 3' }, { educationLevel: 'Elementary', gradeLevel: 'Grade 3' }],
    [{ education_level: 'Higher Education', grade_level: 'College Year 2' }, { educationLevel: 'Higher Education', gradeLevel: 'College Year 2' }],
    [{}, {}],
  ])('preserves normalized education context %j', (clazz, context) => {
    const request = scaffoldMaterialRequest({ plan: { topic: 'Place value', mastery_at_creation: null }, clazz })
    expect(request).toMatchObject(context)
  })

  it('includes selected objectives and does not fabricate evidence for teacher-selected support', () => {
    const request = scaffoldMaterialRequest({
      plan: { topic: 'Place value', mastery_at_creation: null },
      objectives: ['Represent hundreds with base-ten blocks'], clazz: { education_level: 'Elementary', grade_level: 'Grade 3' },
    })
    expect(request.topic).toContain('Selected learning objectives:\n- Represent hundreds with base-ten blocks')
    expect(request).not.toHaveProperty('learningEvidence')
  })

  it('uses only verified recorded evidence for evidence-based plans', () => {
    const evidence = { hasScoredEvidence: true, aiEvidence: [{ topic: 'Place value', score: 45 }] }
    expect(scaffoldMaterialRequest({ plan: { topic: 'Place value', mastery_at_creation: 45 }, evidence }).learningEvidence).toEqual(evidence.aiEvidence)
  })
})

describe('teacher-confirmed curriculum competencies reach scaffold generation', () => {
  const row = (reference_id, decision, original_text) => ({ objective: 'Count to twenty', decision, reference_id, original_text })

  it('sends confirmed competencies, once each, after the objectives', () => {
    const request = scaffoldMaterialRequest({
      plan: { topic: 'Counting', mastery_at_creation: null },
      objectives: ['Count to twenty'],
      curriculumRefs: [row('syn-a', 'confirmed', 'Count objects up to twenty.'), row('syn-a', 'confirmed', 'Count objects up to twenty.')],
    })
    expect(request.topic).toBe('Counting\n\nSelected learning objectives:\n- Count to twenty\n\nTeacher-confirmed curriculum competencies:\n- Count objects up to twenty.')
  })

  it('never sends a rejected candidate, and adds nothing when none is confirmed', () => {
    const request = scaffoldMaterialRequest({
      plan: { topic: 'Counting', mastery_at_creation: null },
      curriculumRefs: [row('syn-b', 'rejected', 'Describe motion.')],
    })
    expect(request.topic).toBe('Counting')
  })
})

describe('only teacher-linked related sub-modules reach scaffold generation', () => {
  const plan = { topic: 'Decimals', mastery_at_creation: null }
  it('adds confirmed related sub-modules as prerequisite context', () => {
    const request = scaffoldMaterialRequest({ plan, relatedTopics: [{ id: 't1', title: 'Fractions', objectives: ['Add fractions', 'Compare fractions'] }] })
    expect(request.topic).toContain('Related sub-modules the teacher linked (prerequisite context, not new content):\n- Fractions: Add fractions; Compare fractions')
  })
  it('sends nothing extra when no link was confirmed', () => {
    expect(scaffoldMaterialRequest({ plan }).topic).toBe('Decimals')
    expect(scaffoldMaterialRequest({ plan, relatedTopics: [{ title: '  ' }] }).topic).toBe('Decimals')
  })

  it('always asks for the staged shape so Guided and Independent Practice can be filled', () => {
    expect(scaffoldMaterialRequest({ plan: { topic: 'Place value', mastery_at_creation: null } }).staged).toBe(true)
    const evidence = { hasScoredEvidence: true, aiEvidence: [{ difficulties: [] }] }
    expect(scaffoldMaterialRequest({ plan: { topic: 'Place value', mastery_at_creation: 45 }, evidence }).staged).toBe(true)
  })
})
