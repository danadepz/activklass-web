import { describe, expect, it } from 'vitest'
import { remediationAssessmentStems } from './remediationAssessmentStems'

describe('remediationAssessmentStems', () => {
  it('includes the linked assessment in the stage being regenerated and every other linked stage', () => {
    const plan = {
      guided_practice_quiz_id: 'guided',
      independent_practice_quiz_id: 'independent',
      recommended_quiz_id: 'reassessment',
    }
    const quizzes = [
      { id: 'guided', questions: [{ text: '  Guided stem?  ' }, { text: '' }] },
      { id: 'independent', questions: [{ text: 'Independent stem?' }] },
      { id: 'reassessment', questions: [{ text: 'Reassessment stem?' }] },
    ]

    expect(remediationAssessmentStems(plan, quizzes)).toEqual([
      'Guided stem?', 'Independent stem?', 'Reassessment stem?',
    ])
  })

  it('ignores absent links and missing quiz records', () => {
    expect(remediationAssessmentStems({ recommended_quiz_id: 'missing' }, [])).toEqual([])
    expect(remediationAssessmentStems(null, [{ id: 'quiz', questions: [{ text: 'ignored' }] }])).toEqual([])
  })
})
