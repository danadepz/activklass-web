/**
 * Client side of the shared syllabus-validation contract (Phase 1).
 *
 * Every creation path -- typed, AI-generated, uploaded -- funnels its draft
 * through `validationRequest()` and then `validateSyllabus()`. The backend
 * normalizes the canonical tree itself; this module's only job is to turn the
 * editor's in-memory draft into that canonical shape without leaking editor-only
 * keys (`_key`), resources, or the `objectivesText` textarea representation.
 *
 * Phase 1 is structural only. `validateSyllabus` therefore returns a report
 * where curriculum alignment is explicitly `not_configured`; the panel must
 * present that honestly rather than as a pass.
 *
 * Nothing here is allowed to gate saving. The editor calls this on demand and
 * renders the result beside the form.
 */
import { api } from './api'
import { SYLLABUS_SCOPE_KEYS } from './syllabusScope'

export const VALIDATION_CONTRACT = 'activklass.syllabus_validation'
export const VALIDATION_SCHEMA_VERSION = 1

const SCOPE_TEXT_KEYS = SYLLABUS_SCOPE_KEYS.filter((key) => key !== 'quarter')

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The objectives a topic currently holds, in the one array the contract uses.
 *
 * The editor keeps objectives as newline-separated `objectivesText` until save.
 * Saved and generated trees use `learning_objectives`, and older documents use
 * `objectives`. Supporting all three here means the validator sees identical
 * input whether the teacher is mid-edit, re-checking a saved syllabus, or
 * reviewing a fresh AI draft.
 */
export function objectiveTexts(topic) {
  const canonical = topic?.learning_objectives
  if (Array.isArray(canonical)) {
    return canonical.map((entry) => text(entry)).filter(Boolean)
  }
  if (typeof canonical === 'string') {
    const one = text(canonical)
    return one ? [one] : []
  }

  const legacy = topic?.objectives
  if (Array.isArray(legacy)) {
    return legacy.map((entry) => text(entry)).filter(Boolean)
  }
  if (typeof legacy === 'string') {
    const one = text(legacy)
    return one ? [one] : []
  }

  if (typeof topic?.objectivesText === 'string') {
    return topic.objectivesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  }

  return []
}

/**
 * Strip editor state down to the canonical tree the backend validates.
 *
 * Resources are deliberately omitted: they are not part of this check and a
 * large attachment URL list would only bloat the request. Module and topic
 * order is preserved so the backend's source indices line up with the editor.
 */
export function syllabusPayload(tree) {
  return {
    title: text(tree?.title),
    description: text(tree?.description),
    modules: (Array.isArray(tree?.modules) ? tree.modules : []).map((module) => ({
      title: text(module?.title),
      description: text(module?.description),
      topics: (Array.isArray(module?.topics) ? module.topics : []).map((topic) => ({
        title: text(topic?.title),
        melc_code: text(topic?.melc_code),
        learning_objectives: objectiveTexts(topic),
      })),
    })),
  }
}

/**
 * The exact request body `POST /api/syllabus/validate` expects.
 *
 * `scope` is optional in Phase 1 -- structure and duplicates need no curriculum
 * context -- but it is carried now so later phases can select a reference
 * corpus without changing the contract.
 */
export function validationRequest(tree, scope = {}) {
  const cleanScope = {}
  for (const key of SCOPE_TEXT_KEYS) {
    const value = text(scope?.[key])
    if (value) cleanScope[key] = value
  }

  const quarter = Number(scope?.quarter)
  if (
    typeof scope?.quarter !== 'boolean' &&
    Number.isInteger(quarter) &&
    quarter >= 1 &&
    quarter <= 4
  ) {
    cleanScope.quarter = quarter
  }

  return {
    schema_version: VALIDATION_SCHEMA_VERSION,
    scope: cleanScope,
    syllabus: syllabusPayload(tree),
  }
}

/**
 * Stable identity for "the tree the last report was about".
 *
 * The editor compares this with the current draft to mark results stale. It is
 * intentionally the canonical payload, not the raw state: typing in a resource
 * title or reordering React `_key`s must not invalidate a check.
 */
export function treeFingerprint(tree) {
  return JSON.stringify(syllabusPayload(tree))
}

/** Run the shared check. Resolves to the report, not the response envelope. */
export async function validateSyllabus({ tree, scope = {} } = {}) {
  const result = await validateSyllabusFull({ tree, scope })
  return result.validation
}

/**
 * Run the Phase 4 shared check and return both halves of the response.
 *
 * `validation` is the Phase 1 structural report; `semantic` is the Phase 3
 * candidate report or an explicit `insufficient_reference` / `model_unavailable`
 * explanation. The semantic half is never a correctness decision.
 */
export async function validateSyllabusFull({ tree, scope = {} } = {}) {
  const response = await api('/api/syllabus/validate', {
    method: 'POST',
    body: validationRequest(tree, scope),
  })
  return {
    validation: response?.validation ?? null,
    semantic: response?.semantic ?? null,
    // Syllabus-internal mapping (objective placement, related sub-modules).
    internal: response?.internal ?? null,
  }
}

/**
 * Flatten a validation report into the rows a teacher can act on.
 *
 * Only findings are returned. A clean objective produces no row, which keeps a
 * 40-objective syllabus readable; the summary chips carry the totals.
 */
export function validationFindings(report) {
  if (!report) return []

  const findings = []
  const seen = new Set()
  const push = (id, where, message, severity = 'error') => {
    if (seen.has(id)) return
    seen.add(id)
    findings.push({ id, where, message, severity })
  }

  for (const warning of report.warnings ?? []) {
    push(`warning:${warning}`, 'Syllabus', warning, 'warning')
  }

  for (const module of report.modules ?? []) {
    const moduleLabel = module.title || `Module ${(module.module_index ?? 0) + 1}`
    for (const issue of module.issues ?? []) {
      push(
        `module:${module.module_index}:${issue.code}`,
        moduleLabel,
        issue.message,
        issue.severity,
      )
    }

    for (const topic of module.topics ?? []) {
      const topicLabel = topic.title || `Sub-module ${(topic.topic_index ?? 0) + 1}`
      for (const issue of topic.issues ?? []) {
        push(
          `topic:${module.module_index}:${topic.topic_index}:${issue.code}`,
          `${moduleLabel} / ${topicLabel}`,
          issue.message,
          issue.severity,
        )
      }

      for (const objective of topic.objectives ?? []) {
        if (!['structural_issue', 'duplicate'].includes(objective.status)) continue
        push(
          `objective:${module.module_index}:${topic.topic_index}:${objective.objective_index}`,
          `${moduleLabel} / ${topicLabel} / Objective ${(objective.objective_index ?? 0) + 1}`,
          objective.message,
          objective.status === 'duplicate' ? 'warning' : 'error',
        )
      }
    }
  }

  return findings
}
