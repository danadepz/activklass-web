/**
 * What the quiz editor's side panel, Bloom's panel and the Quizzes list read
 * (2026-12-12, quiz management redesign). Nothing here decides anything new:
 * the checklist restates the checks Publish already makes (quizPublishError,
 * the Grade Config refusal in the publish dialog, and the warnings shown
 * under the fields), so the panel and the button cannot disagree.
 */
import { BLOOMS_ORDER } from '@/lib/bloomsAllocation'

export const UNTAGGED = 'untagged'

/** The level a question counts under; anything not a Bloom key is untagged. */
export function bloomKeyOf(question) {
  const level = question?.blooms_level
  return BLOOMS_ORDER.includes(level) ? level : UNTAGGED
}

/** How many questions sit at each Bloom level, plus the untagged ones. */
export function bloomCounts(questions = []) {
  const counts = Object.fromEntries([...BLOOMS_ORDER, UNTAGGED].map((k) => [k, 0]))
  for (const q of questions) counts[bloomKeyOf(q)] += 1
  return { counts, total: questions.length, tagged: questions.length - counts[UNTAGGED] }
}

/** Whether a question shows under the Bloom filter (null shows everything). */
export function matchesBloomFilter(question, filter) {
  return !filter || bloomKeyOf(question) === filter
}

/** "Levels 1–5 · No Creating", for At a Glance. */
export function bloomSummary(questions = []) {
  const { counts, tagged } = bloomCounts(questions)
  if (tagged === 0) return 'Not tagged yet'
  const present = BLOOMS_ORDER.map((k, i) => (counts[k] > 0 ? i + 1 : 0)).filter(Boolean)
  const lo = present[0]
  const hi = present[present.length - 1]
  const range = lo === hi ? `Level ${lo}` : `Levels ${lo}–${hi}`
  return counts.create === 0 ? `${range} · No Creating` : range
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/**
 * The Ready to Publish? list, as `{ id, ok, text, linkTo? }`.
 * `missingConfig` lists the assigned classes with no Grade Config as
 * `{ id, name }`, or is null while the gradebooks load (the row is left out
 * rather than accusing every class as the page settles). `warnings` are the
 * editor's own field warnings; the row appears only when one is showing.
 */
export function publishChecklist({ title, questions = [], classIds = [], missingConfig = null, warnings = [] }) {
  const items = []
  items.push({ id: 'title', ok: !!String(title ?? '').trim(), text: String(title ?? '').trim() ? 'Title set' : 'Add a title' })

  const unpointed = questions.findIndex((q) => !(Number(q.points) > 0))
  items.push({
    id: 'questions',
    ok: questions.length > 0 && unpointed === -1,
    text: questions.length === 0
      ? 'Add at least one question'
      : unpointed !== -1
        ? `Question ${unpointed + 1} has no points yet`
        : `${plural(questions.length, 'question', 'questions')}, every one with points`,
  })

  if (questions.length > 0) {
    const untagged = bloomCounts(questions).counts[UNTAGGED]
    items.push({
      id: 'bloom',
      ok: untagged === 0,
      text: untagged === 0
        ? 'Every question has a Bloom level'
        : `${plural(untagged, 'question has', 'questions have')} no Bloom level`,
    })
  }

  items.push({
    id: 'classes',
    ok: classIds.length > 0,
    text: classIds.length > 0 ? `Assigned to ${plural(classIds.length, 'class', 'classes')}` : 'Assign at least one class',
  })

  if (classIds.length > 0 && missingConfig != null) {
    const names = missingConfig.map((c) => c.name)
    const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
    items.push(missingConfig.length === 0
      ? { id: 'config', ok: true, text: 'Every class has a Grade Config' }
      : { id: 'config', ok: false, text: `${list} ${names.length === 1 ? 'has' : 'have'} no Grade Config yet.`, linkTo: missingConfig[0].id })
  }

  const open = warnings.filter(Boolean)
  if (open.length) {
    items.push({ id: 'settings', ok: false, text: `${plural(open.length, 'setting needs', 'settings need')} a look. See the amber notes.` })
  }
  return items
}

/**
 * A draft's readiness on the Quizzes list: the four things Publish refuses
 * without (title, a question, points on every question, a class).
 */
export function draftReadiness(quiz) {
  const questions = quiz?.questions ?? []
  const checks = [
    !!String(quiz?.title ?? '').trim(),
    questions.length > 0,
    questions.length > 0 && questions.every((q) => Number(q.points) > 0),
    (quiz?.class_ids ?? []).length > 0,
  ]
  return { done: checks.filter(Boolean).length, total: checks.length }
}
