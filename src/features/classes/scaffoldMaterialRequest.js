import { classEducationalContext } from '@/lib/classForm'

/** Build the scaffold-material request while keeping evidence provenance explicit. */
export function scaffoldMaterialRequest({ plan, evidence, objectives = [], clazz }) {
  const evidenceBased = plan.mastery_at_creation != null && evidence?.hasScoredEvidence === true
  return {
    topic: [plan.topic, objectives.length ? `Selected learning objectives:\n${objectives.map((objective) => `- ${objective}`).join('\n')}` : ''].filter(Boolean).join('\n\n'),
    difficultyLevel: evidenceBased ? 'Targeted from recorded results' : 'Apply',
    ...(evidenceBased ? { learningEvidence: evidence.aiEvidence } : {}),
    ...classEducationalContext(clazz),
  }
}
