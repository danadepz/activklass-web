import { classEducationalContext } from '@/lib/classForm'
import { confirmedCompetencies } from '@/lib/topicCurriculum'

/**
 * Build the scaffold-material request while keeping evidence provenance explicit.
 *
 * `curriculumRefs` are the teacher-confirmed curriculum matches for the plan's
 * topic (the plan's own snapshot, or the topic's current ones for an older
 * plan). They travel in the topic text the same way selected objectives do;
 * only confirmed rows are ever sent. `relatedTopics` are the sub-modules the
 * teacher LINKED to this one (lib/topicRelations.js); suggestions never are.
 */
export function scaffoldMaterialRequest({ plan, evidence, objectives = [], clazz, curriculumRefs = [], relatedTopics = [] }) {
  const evidenceBased = plan.mastery_at_creation != null && evidence?.hasScoredEvidence === true
  const competencies = confirmedCompetencies(curriculumRefs)
  return {
    topic: [
      plan.topic,
      objectives.length ? `Selected learning objectives:\n${objectives.map((objective) => `- ${objective}`).join('\n')}` : '',
      competencies.length ? `Teacher-confirmed curriculum competencies:\n${competencies.map((c) => `- ${c.text}`).join('\n')}` : '',
      relatedContext(relatedTopics),
    ].filter(Boolean).join('\n\n'),
    difficultyLevel: evidenceBased ? 'Targeted from recorded results' : 'Apply',
    ...(evidenceBased ? { learningEvidence: evidence.aiEvidence } : {}),
    staged: true,
    ...classEducationalContext(clazz),
  }
}

function relatedContext(relatedTopics) {
  const rows = (Array.isArray(relatedTopics) ? relatedTopics : []).filter((t) => t?.title?.trim())
  if (!rows.length) return ''
  return `Related sub-modules the teacher linked (prerequisite context, not new content):\n${rows
    .map((t) => `- ${t.title.trim()}${t.objectives?.length ? `: ${t.objectives.join('; ')}` : ''}`)
    .join('\n')}`
}
