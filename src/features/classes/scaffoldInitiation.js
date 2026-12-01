/** Select recipients without widening a student-focused scaffold to classmates. */
export function scaffoldRecipients({ mode, focusId, focusIsEligible, topicAffectedIds = [], rosterIds = [] }) {
  if (focusId && !focusIsEligible) return null
  const allowed = new Set(rosterIds)
  if (focusId) return allowed.has(focusId) ? [focusId] : null
  if (mode === 'teacher') return []
  return [...new Set(topicAffectedIds)].filter((id) => allowed.has(id))
}
