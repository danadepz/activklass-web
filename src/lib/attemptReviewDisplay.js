import { matchingLefts } from '@/lib/quizGrading'

export function attemptQuestionStatus(question, result, answer) {
  if (result?.pending === true || result?.graded === false) return 'Pending Manual Grading'
  const hasAnswer = question?.qtype === 'true_false'
    ? typeof answer === 'boolean'
    : question?.qtype === 'matching'
      ? matchingLefts(question).some((_, index) => String(answer?.[index] ?? '').trim())
      : question?.qtype === 'mcq'
        ? answer != null && String(answer).trim() !== ''
        : String(answer ?? '').trim() !== ''
  if (!hasAnswer) return 'No Answer'
  const earned = Number(result?.earned)
  const possible = Number(result?.possible ?? question?.points)
  if (Number.isFinite(earned) && Number.isFinite(possible) && earned > 0 && earned < possible) return 'Partially Correct'
  if (result?.correct === true || (Number.isFinite(earned) && Number.isFinite(possible) && possible > 0 && earned >= possible)) return 'Correct'
  return 'Incorrect'
}

export function filterAttemptReviewQuestions(entries, filter) {
  return filter === 'All questions' ? entries : entries.filter((entry) => entry.status === filter)
}

export function matchingAnswerRows(question, answer, correctPairs = []) {
  return matchingLefts(question).map((left, index) => ({
    left: String(left ?? ''),
    given: String(answer?.[index] ?? ''),
    correct: String(correctPairs[index]?.right ?? ''),
  }))
}

const displayValue = (value) => value == null || String(value).trim() === '' ? 'Not recorded' : String(value)

export function groupRemediationEvidence(items = []) {
  const byQuiz = new Map()
  for (const item of items) {
    const quizKey = item.quizId ?? item.quizTitle ?? 'unknown-quiz'
    if (!byQuiz.has(quizKey)) byQuiz.set(quizKey, { label: displayValue(item.quizTitle), topics: new Map() })
    const quiz = byQuiz.get(quizKey)
    const topicKey = item.topicId ?? item.topicLabel ?? 'unknown-topic'
    if (!quiz.topics.has(topicKey)) quiz.topics.set(topicKey, { label: displayValue(item.topicLabel), objectives: new Map() })
    const topic = quiz.topics.get(topicKey)
    const objectiveKey = item.objective ?? 'unknown-objective'
    if (!topic.objectives.has(objectiveKey)) topic.objectives.set(objectiveKey, { label: displayValue(item.objective), items: [] })
    topic.objectives.get(objectiveKey).items.push(item)
  }
  return [...byQuiz.values()].map((quiz) => ({
    label: quiz.label,
    topics: [...quiz.topics.values()].map((topic) => ({
      label: topic.label,
      objectives: [...topic.objectives.values()],
    })),
  }))
}
