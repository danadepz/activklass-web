import { pruneCurriculumRefs } from './topicCurriculum'
import { pruneRelatedTopicIds } from './topicRelations'

/**
 * The `modules` a save writes, from editor state. One function for every
 * creation path (typed, AI draft, upload) so they cannot save differently.
 * A curriculum decision whose objective was edited away is dropped here: it
 * was a decision about wording that no longer exists.
 */
export function toSavedModules(modules, makeId) {
  // Links to a deleted topic are dropped once every topic has its final id.
  return pruneRelatedTopicIds((modules ?? []).map((m) => ({
    id: m.id || makeId(),
    title: m.title,
    description: m.description,
    // Per-module release. Defaults to published so existing syllabi do not
    // silently vanish from students the first time one is re-saved.
    published: m.published !== false,
    topics: m.topics.map((t) => {
      const learning_objectives = (t.objectivesText ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      return {
        id: t.id || makeId(),
        title: t.title,
        melc_code: t.melc_code ?? '',
        melc_status: t.melc_status ?? null,
        learning_objectives,
        curriculum_refs: pruneCurriculumRefs(t.curriculum_refs, learning_objectives),
        related_topic_ids: t.related_topic_ids ?? [],
        related_topic_links: t.related_topic_links ?? [],
        resources: (t.resources ?? []).map((r) => ({
          id: r.id || makeId(),
          title: r.title,
          resource_type: r.resource_type,
          url: r.url ?? '',
          content_markdown: r.content_markdown ?? '',
        })),
      }
    }),
  })))
}
