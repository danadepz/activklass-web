import { BLOOMS_ORDER } from '@/lib/bloomsAllocation'

const uniqueText = (values) => [...new Set(values
  .filter((value) => typeof value === 'string')
  .map((value) => value.trim())
  .filter(Boolean))]

/** Carry edited assessment metadata into the remediation Regenerate request. */
export function assessmentRegenerationInputs(review, fallback) {
  const questions = review?.questions ?? []
  const topicLabels = uniqueText(questions.map((question) => question.topic_label ?? ''))
  const objectives = uniqueText(questions.map((question) => question.objective ?? ''))
  const hasCompleteBloomTags = questions.length > 0
    && questions.every((question) => BLOOMS_ORDER.includes(question.blooms_level))

  if (!hasCompleteBloomTags) {
    return {
      topic: topicLabels.length ? topicLabels.join('; ') : fallback.topic,
      objectives: review ? objectives : fallback.objectives,
      bloomsLevels: fallback.bloomsLevels,
      bloomAllocation: fallback.bloomAllocation,
      bloomIssue: review ? 'Choose a Bloom level for each reviewed question before regenerating.' : null,
    }
  }

  const bloomAllocation = Object.fromEntries(BLOOMS_ORDER.map((level) => [
    level,
    questions.filter((question) => question.blooms_level === level).length,
  ]))
  return {
    topic: topicLabels.length ? topicLabels.join('; ') : fallback.topic,
    objectives: objectives,
    bloomsLevels: BLOOMS_ORDER.filter((level) => bloomAllocation[level] > 0),
    bloomAllocation,
    bloomIssue: null,
  }
}


export function attachReviewedTopicMetadata(questions, review, topicId, fallbackTopic) {
  const labels = uniqueText((review?.questions ?? []).map((question) => question.topic_label ?? ''))
  // The model response is not positionally tied to the reviewed questions.
  // Carry a reviewed label only when it unambiguously describes every item;
  // otherwise retain the known plan topic instead of inventing associations.
  const topicLabel = labels.length === 1 ? labels[0] : fallbackTopic ?? null
  return questions.map((question) => ({ ...question, topic_id: topicId ?? null, topic_label: topicLabel }))
}
