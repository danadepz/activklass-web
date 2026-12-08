/**
 * Teacher-confirmed links between sub-modules (topics) of one syllabus.
 *
 * The backend's syllabus-internal mapping only suggests; a link exists only
 * once the teacher confirms it. Stored on BOTH topics:
 *   related_topic_ids    the linked topic ids (what downstream reads)
 *   related_topic_links  what each link was confirmed against:
 *     { topic_id, own_title, other_title, own_objective, other_objective }
 * A link stays valid only while both topics exist, keep the titles it was
 * confirmed on, and (for an objective-placement link) the objective is still
 * on its topic word for word. Anything else is dropped at save and ignored on
 * read -- an edited title or objective is a different thing than the one the
 * teacher confirmed. Nothing here moves a topic or an objective.
 */

const clean = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '')

/** A topic's objectives in whichever shape it holds them (editor or saved). */
export function objectivesOf(topic) {
  const list = topic?.learning_objectives ?? topic?.objectives
  if (Array.isArray(list)) return list.map(clean).filter(Boolean)
  if (typeof topic?.objectivesText === 'string') return topic.objectivesText.split('\n').map(clean).filter(Boolean)
  return []
}

const linksOf = (topic) => (Array.isArray(topic?.related_topic_links) ? topic.related_topic_links.filter((l) => l?.topic_id) : [])

function linkValid(topic, link, byId) {
  const other = byId.get(link.topic_id)
  if (!other || other === topic || !topic?.id || link.topic_id === topic.id) return false
  if (clean(topic.title) !== clean(link.own_title) || clean(other.title) !== clean(link.other_title)) return false
  if (link.own_objective && !objectivesOf(topic).includes(clean(link.own_objective))) return false
  if (link.other_objective && !objectivesOf(other).includes(clean(link.other_objective))) return false
  return true
}

function topicIndex(modules) {
  const byId = new Map()
  for (const m of modules ?? []) for (const t of m?.topics ?? []) if (t?.id) byId.set(t.id, t)
  return byId
}

/** The still-valid links of one topic, de-duplicated by linked topic. */
function validLinks(topic, byId) {
  const seen = new Set()
  return linksOf(topic).filter((link) => {
    if (seen.has(link.topic_id) || !linkValid(topic, link, byId)) return false
    seen.add(link.topic_id)
    return true
  })
}

function topicAt(modules, p) {
  return modules?.[p.moduleIndex]?.topics?.[p.topicIndex] ?? null
}

function withIds(modules, positions, makeId) {
  return modules.map((m, i) => ({
    ...m,
    topics: m.topics.map((t, j) => (
      positions.some((p) => p.moduleIndex === i && p.topicIndex === j) && !t.id ? { ...t, id: makeId() } : t
    )),
  }))
}

/**
 * Link (linked=true) or unlink two topics. `objective` is the objective of
 * topic `a` a placement suggestion was about; null for a related-topics link.
 * Returns new modules; only the two topics' link fields change.
 */
export function setTopicLink(modules, a, b, linked, makeId, objective = null) {
  const next = linked ? withIds(modules, [a, b], makeId) : modules
  const first = topicAt(next, a)
  const second = topicAt(next, b)
  if (!first || !second || first === second || !first.id || !second.id || first.id === second.id) return modules
  const update = (topic, other, ownObjective, otherObjective) => {
    const links = linksOf(topic).filter((l) => l.topic_id !== other.id)
    const ids = (Array.isArray(topic.related_topic_ids) ? topic.related_topic_ids : []).filter((id) => id !== other.id)
    if (!linked) return { ...topic, related_topic_links: links, related_topic_ids: ids }
    return {
      ...topic,
      related_topic_links: [...links, {
        topic_id: other.id,
        own_title: clean(topic.title),
        other_title: clean(other.title),
        own_objective: ownObjective ? clean(ownObjective) : null,
        other_objective: otherObjective ? clean(otherObjective) : null,
      }],
      related_topic_ids: [...ids, other.id],
    }
  }
  return next.map((m, i) => ({
    ...m,
    topics: m.topics.map((t, j) => {
      if (i === a.moduleIndex && j === a.topicIndex) return update(t, second, objective, null)
      if (i === b.moduleIndex && j === b.topicIndex) return update(t, first, null, objective)
      return t
    }),
  }))
}

/** Are two topics linked by a link that is still valid in the current tree? */
export function topicsLinked(modules, a, b) {
  const first = topicAt(modules, a)
  const second = topicAt(modules, b)
  if (!first?.id || !second?.id) return false
  return validLinks(first, topicIndex(modules)).some((l) => l.topic_id === second.id)
}

/**
 * Keep only valid links and derive related_topic_ids from them. Runs on the
 * saved modules, where every topic already has its final id and objectives.
 */
export function pruneRelatedTopicIds(savedModules) {
  const byId = topicIndex(savedModules)
  return savedModules.map((m) => ({
    ...m,
    topics: (m.topics ?? []).map((t) => {
      const links = validLinks(t, byId)
      return { ...t, related_topic_links: links, related_topic_ids: links.map((l) => l.topic_id) }
    }),
  }))
}

/**
 * The confirmed, still-valid related topics of one topic, for downstream use
 * (scaffolds): `[{ id, title, objectives }]`. Accepts any `{ modules }`.
 * Unconfirmed or dismissed suggestions are never stored, so never returned.
 */
export function confirmedRelatedTopics(syllabus, topicId) {
  if (!syllabus || !topicId) return []
  const byId = topicIndex(syllabus.modules)
  const topic = byId.get(topicId)
  if (!topic) return []
  return validLinks(topic, byId).map((link) => {
    const other = byId.get(link.topic_id)
    return { id: other.id, title: clean(other.title), objectives: objectivesOf(other) }
  })
}
