import { describe, expect, it } from 'vitest'
import { attemptQuestionStatus, filterAttemptReviewQuestions, groupRemediationEvidence, matchingAnswerRows } from './attemptReviewDisplay'

describe('attempt review presentation', () => {
  it('labels no answer, incorrect, partial, correct, and pending without changing scores', () => {
    const question = { id: 'q1', qtype: 'short_answer', points: 2 }
    expect(attemptQuestionStatus(question, { earned: 0, possible: 2, correct: false }, '')).toBe('No Answer')
    expect(attemptQuestionStatus(question, { earned: 0, possible: 2, correct: false }, 'wrong')).toBe('Incorrect')
    expect(attemptQuestionStatus(question, { earned: 1, possible: 2, correct: false }, 'partial')).toBe('Partially Correct')
    expect(attemptQuestionStatus(question, { earned: 2, possible: 2, correct: true }, 'right')).toBe('Correct')
    expect(attemptQuestionStatus({ ...question, qtype: 'essay' }, { earned: 0, possible: 2, pending: true }, 'draft')).toBe('Pending Manual Grading')
  })

  it('treats False as an answered True/False response and renders matching pairs by row', () => {
    expect(attemptQuestionStatus({ qtype: 'true_false' }, { correct: false }, false)).toBe('Incorrect')
    expect(matchingAnswerRows({ matching: { lefts: ['Hundreds', 'Tens'] } }, { 0: '4 flats', 1: '2 rods' }, [{ right: '4 flats' }, { right: '2 rods' }])).toEqual([
      { left: 'Hundreds', given: '4 flats', correct: '4 flats' },
      { left: 'Tens', given: '2 rods', correct: '2 rods' },
    ])
  })

  it('filters only questions with the selected recorded status and preserves all for the default', () => {
    const entries = [{ id: 'empty', status: 'No Answer' }, { id: 'partial', status: 'Partially Correct' }]
    expect(filterAttemptReviewQuestions(entries, 'All questions')).toBe(entries)
    expect(filterAttemptReviewQuestions(entries, 'No Answer')).toEqual([entries[0]])
  })

  it('groups original evidence associations and leaves missing legacy metadata unassigned', () => {
    const groups = groupRemediationEvidence([
      { quizTitle: 'Place value check', topicId: 't1', topicLabel: 'Place value', objective: 'Read hundreds', questionLabel: 'Q1' },
      { quizTitle: 'Place value check', topicId: 't1', topicLabel: 'Place value', objective: null, questionLabel: 'Q2' },
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].topics[0].objectives.map((row) => row.label)).toEqual(['Read hundreds', 'Not recorded'])
    expect(groups[0].topics[0].objectives[1].items[0].questionLabel).toBe('Q2')
    expect(groupRemediationEvidence([
      { quizId: 'quiz-1', quizTitle: 'Same title', topicId: 't1', topicLabel: 'Place value', objective: null },
      { quizId: 'quiz-2', quizTitle: 'Same title', topicId: 't1', topicLabel: 'Place value', objective: null },
    ])).toHaveLength(2)
  })
})
