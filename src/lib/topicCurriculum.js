/**
 * Teacher-decided curriculum matches on a syllabus sub-module (topic).
 *
 * The semantic check (`POST /api/syllabus/validate`) only *proposes* candidate
 * curriculum references for each objective. Nothing here is a match until the
 * teacher presses Confirm. Decisions are stored on the topic itself:
 *
 *   syllabi/{id}.modules[].topics[].curriculum_refs = [{
 *     objective,                 // the objective text the decision is about
 *     decision,                  // 'confirmed' | 'rejected'
 *     reference_id, version, document_id, document_title,
 *     issuing_authority, original_text,
 *     similarity,                // raw, uncalibrated cosine; evidence only
 *     model_id, corpus_id,       // what produced the candidate
 *     decided_at,                // ISO time of the teacher's click
 *   }]
 *
 * A rejection is kept so the same candidate is not offered as new again. Every
 * consumer (quizzes, performance evidence, remediation, scaffolds) reads
 * through `curriculumFor`, which returns confirmed rows only. A row whose
 * objective is no longer on the topic is stale and is dropped at save
 * (`pruneCurriculumRefs`): the decision was about wording that no longer exists.
 */

export const CONFIRMED = 'confirmed'
export const REJECTED = 'rejected'

const clean = (value) => (typeof value === 'string' ? value.trim() : '')

/** The record one Confirm/Reject click stores. */
export function curriculumRefRecord({ objective, candidate, decision, semantic = null, now = new Date() }) {
  if (decision !== CONFIRMED && decision !== REJECTED) throw new Error('decision must be confirmed or rejected')
  const text = clean(objective)
  if (!text) throw new Error('a curriculum decision needs its objective text')
  if (!candidate?.reference_id) throw new Error('a curriculum decision needs a reference_id')
  return {
    objective: text,
    decision,
    reference_id: candidate.reference_id,
    version: candidate.version ?? null,
    document_id: candidate.document_id ?? null,
    document_title: candidate.document_title ?? null,
    issuing_authority: candidate.issuing_authority ?? null,
    original_text: candidate.original_text ?? null,
    similarity: typeof candidate.similarity === 'number' ? candidate.similarity : null,
    model_id: semantic?.model?.model_id ?? null,
    corpus_id: semantic?.reference?.corpus_id ?? null,
    decided_at: now.toISOString(),
  }
}

const sameRow = (a, b) => a.objective === b.objective && a.reference_id === b.reference_id

/** Replace any earlier decision on the same objective + reference with this one. */
export function applyCurriculumDecision(refs, record) {
  return [...(Array.isArray(refs) ? refs : []).filter((row) => !sameRow(row, record)), record]
}

/** Undo a decision entirely (the candidate goes back to undecided). */
export function clearCurriculumDecision(refs, objective, referenceId) {
  const text = clean(objective)
  return (Array.isArray(refs) ? refs : []).filter((row) => !(row.objective === text && row.reference_id === referenceId))
}

/**
 * What one Confirm / Reject / Undo click does to a topic's `curriculum_refs`.
 * Returned as a change function so the editor can apply it with a functional
 * state update. `decision` null means Undo (back to undecided).
 */
export function curriculumDecisionChange({ objective, candidate, decision, semantic = null, now = new Date() }) {
  if (decision == null) return (refs) => clearCurriculumDecision(refs, objective, candidate.reference_id)
  const record = curriculumRefRecord({ objective, candidate, decision, semantic, now })
  return (refs) => applyCurriculumDecision(refs, record)
}

/** The stored decision for one objective + reference, or null. */
export function decisionFor(refs, objective, referenceId) {
  const text = clean(objective)
  return (Array.isArray(refs) ? refs : []).find((row) => row.objective === text && row.reference_id === referenceId)?.decision ?? null
}

/**
 * Drop decisions whose objective is no longer one of the topic's objectives.
 * Exact text after trimming: an edited objective is a different objective.
 */
export function pruneCurriculumRefs(refs, objectives) {
  const live = new Set((objectives ?? []).map(clean).filter(Boolean))
  return (Array.isArray(refs) ? refs : []).filter((row) => live.has(clean(row?.objective)))
}

function findTopic(syllabus, topicId) {
  if (!syllabus || !topicId) return null
  for (const module of syllabus.modules ?? []) {
    for (const topic of module.topics ?? []) {
      if (topic?.id === topicId) return topic
    }
  }
  return null
}

/**
 * Confirmed curriculum matches for a topic, optionally for one objective.
 * Accepts a syllabus document (`{ modules }`) or a topic object directly.
 * Stale rows (objective no longer on the topic) are never returned, even if a
 * document saved by an older client still carries them.
 */
export function curriculumFor(syllabusOrTopic, topicId = null, objective = null) {
  const topic = topicId ? findTopic(syllabusOrTopic, topicId) : syllabusOrTopic
  if (!topic) return []
  const objectives = topic.learning_objectives ?? topic.objectives ?? []
  const rows = pruneCurriculumRefs(topic.curriculum_refs, objectives).filter((row) => row.decision === CONFIRMED)
  const text = clean(objective)
  return text ? rows.filter((row) => row.objective === text) : rows
}

/**
 * `curriculumFor` across several syllabus documents (a quiz assigned to more
 * than one class can draw its topic from any of their syllabi). The first
 * syllabus that holds the topic answers; nulls are skipped.
 */
export function curriculumForAny(syllabi, topicId, objective = null) {
  for (const syllabus of syllabi ?? []) {
    if (findTopic(syllabus, topicId)) return curriculumFor(syllabus, topicId, objective)
  }
  return []
}

/** Distinct confirmed competencies (one per reference), for labels and prompts. */
export function confirmedCompetencies(refs) {
  const seen = new Set()
  const out = []
  for (const row of refs ?? []) {
    if (row?.decision !== CONFIRMED || seen.has(row.reference_id)) continue
    seen.add(row.reference_id)
    out.push({
      reference_id: row.reference_id,
      version: row.version ?? null,
      text: row.original_text || row.reference_id,
      source: row.document_title || row.issuing_authority || null,
    })
  }
  return out
}

/** One-line label: "Competency text (Source)" or "N curriculum competencies". */
export function curriculumLabel(refs) {
  const list = confirmedCompetencies(refs)
  if (list.length === 0) return ''
  if (list.length === 1) return list[0].source ? `${list[0].text} (${list[0].source})` : list[0].text
  return `${list.length} curriculum competencies`
}
