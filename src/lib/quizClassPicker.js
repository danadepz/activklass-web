/**
 * Helpers for the Generate dialog's class picker (routes/teacher/QuizClassPicker.jsx):
 * one class, searchable, grouped by subject (2026-12-12). Kept out of the
 * component file so it exports components only.
 */

const NO_SUBJECT = 'Other classes'

/** A class's own one-line name: "Block A · Mathematics 10", or the section alone. */
export function classLabel(c) {
  if (!c) return ''
  return c.subject ? `${c.section} · ${c.subject}` : (c.section || c.id)
}

/**
 * The classes matching `search`, grouped by subject in the order subjects
 * first appear, each group's classes sorted by section. Pure, for the test.
 */
export function groupClassesBySubject(classes = [], search = '') {
  const needle = search.trim().toLowerCase()
  const groups = new Map()
  for (const c of classes) {
    const haystack = [c.section, c.subject, c.subject_code, c.grade_level].filter(Boolean).join(' ').toLowerCase()
    if (needle && !haystack.includes(needle)) continue
    const key = c.subject || NO_SUBJECT
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(c)
  }
  return [...groups.entries()].map(([subject, items]) => ({
    subject,
    items: [...items].sort((a, b) => String(a.section ?? '').localeCompare(String(b.section ?? ''), undefined, { numeric: true })),
  }))
}
