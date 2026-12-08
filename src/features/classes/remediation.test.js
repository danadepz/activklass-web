import { describe, expect, it } from 'vitest'
import {
  remediationAssignmentDocumentId,
  remediationPublicationBlocker,
} from './remediation'

const completePlan = {
  id: 'plan-a', class_id: 'class-a', created_by: 'teacher-a', target_student_ids: ['student-a'],
  progression_version: 1,
  stage_content: {
    concept_review: 'Core concepts', worked_example: 'Example',
    guided_practice: 'Hint: try this. Feedback: check the result.',
    independent_practice: 'Solve independently.',
  },
  guided_practice_quiz_id: 'guided-a',
  independent_practice_quiz_id: 'independent-a',
  recommended_quiz_id: 'reassessment-a',
}

describe('remediation publication validation', () => {
  it('accepts a complete staged plan with distinct assessment ids', () => {
    expect(remediationPublicationBlocker(completePlan)).toBeNull()
  })

  it('rejects missing teacher-reviewed stage content and required guidance behavior', () => {
    expect(remediationPublicationBlocker({ ...completePlan, stage_content: { ...completePlan.stage_content, concept_review: '' } }))
      .toMatch(/Concept Review/)
    expect(remediationPublicationBlocker({ ...completePlan, stage_content: { ...completePlan.stage_content, guided_practice: 'Try it.' } }))
      .toMatch(/Hint and Feedback/)
    expect(remediationPublicationBlocker({ ...completePlan, stage_content: { ...completePlan.stage_content, independent_practice: 'Hint: use this.' } }))
      .toMatch(/Remove hints/)
  })

  it('rejects duplicate or missing assessments and invalid target selection', () => {
    expect(remediationPublicationBlocker({ ...completePlan, recommended_quiz_id: 'guided-a' }))
      .toMatch(/distinct/)
    expect(remediationPublicationBlocker({ ...completePlan, independent_practice_quiz_id: null }))
      .toMatch(/distinct/)
    expect(remediationPublicationBlocker({ ...completePlan, target_student_ids: ['student-a', ''] }))
      .toMatch(/student list is invalid/)
  })

  it('preserves guidance-only legacy remediation publication', () => {
    expect(remediationPublicationBlocker({ ...completePlan, progression_version: 0, recommended_quiz_id: null })).toBeNull()
  })

  it('uses a stable assignment document id for retry-safe writes', () => {
    expect(remediationAssignmentDocumentId('plan-a', 'student-a')).toBe('plan-a__student-a')
    expect(remediationAssignmentDocumentId('plan-a', 'student-a'))
      .toBe(remediationAssignmentDocumentId('plan-a', 'student-a'))
  })
})

describe('a new plan snapshots the topic’s confirmed curriculum matches', () => {
  it('keeps confirmed rows only, and an absent list is an empty snapshot', async () => {
    const { newRemediationPlanData } = await import('./remediation')
    const refs = [
      { objective: 'a', decision: 'confirmed', reference_id: 'syn-a' },
      { objective: 'a', decision: 'rejected', reference_id: 'syn-b' },
    ]
    const plan = newRemediationPlanData({ classId: 'c1', teacherId: 't1', topicId: 'tp1', topicTitle: 'Counting', curriculumRefs: refs })
    expect(plan.curriculum_refs.map((r) => r.reference_id)).toEqual(['syn-a'])
    expect(newRemediationPlanData({ classId: 'c1', teacherId: 't1', topicId: 'tp1', topicTitle: 'Counting' }).curriculum_refs).toEqual([])
  })
})
