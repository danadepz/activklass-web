/**
 * Leaving the quiz editor: what to ask, and when (owner request 2026-12-07).
 *
 * Generate Quiz with AI and Create Quiz (routes/teacher/quizzes.jsx) both
 * write the quiz to Firestore before the editor opens -- the editor needs the
 * document, and a reload must not cost the teacher the generation. Before
 * this, every quiz a teacher looked at and walked away from stayed in the
 * Drafts tab. Now the editor is opened with a `newQuiz` marker in its history
 * state, and until the teacher keeps the quiz (Save, Publish, or Save as Draft
 * in the popup) leaving asks Save as Draft / Discard / Keep Editing.
 *
 * The marker lives in history state, not a Firestore field: it needs no rules
 * change, it survives a reload of the same tab, and a quiz opened from the
 * list never carries it. Closing the tab or the browser's own Back button is
 * not intercepted (BrowserRouter has no blocker); the quiz then stays in
 * Drafts, which is what happened to every quiz before.
 *
 * Pure, no Firebase: the editor's listeners delegate here so the decisions are
 * testable without a DOM library (quizLeaveGuard.test.js).
 */

const KEY = 'newQuiz'

/**
 * History state for an editor opened on a quiz that was just created.
 * `bank` is the Quiz Bank save the Generate dialog asked for, deferred until
 * the teacher keeps the quiz so a Discard leaves nothing in the bank:
 * `{ topicId, topicLabel, syllabusId }`, or null.
 */
export function newQuizState(bank = null) {
  return { [KEY]: { bank } }
}

export function isUnconfirmedNewQuiz(state) {
  return !!state && typeof state === 'object' && !!state[KEY]
}

export function deferredBank(state) {
  return isUnconfirmedNewQuiz(state) ? state[KEY].bank ?? null : null
}

/** The same state without the marker; other keys (remediationReturn) stay. */
export function withoutNewQuiz(state) {
  if (!state || typeof state !== 'object') return null
  const rest = { ...state }
  delete rest[KEY]
  return Object.keys(rest).length ? rest : null
}

/**
 * 'save-or-discard' for a quiz that was never kept, 'discard-changes' for a
 * kept quiz with unsaved edits, null when leaving costs nothing.
 */
export function leaveGuardMode({ dirty, unconfirmed }) {
  if (unconfirmed) return 'save-or-discard'
  if (dirty) return 'discard-changes'
  return null
}

/**
 * The in-app path a click is leaving for, or null if the click is not leaving
 * the editor in this tab: a modified or non-primary click, a link that opens
 * elsewhere or downloads, another origin, or a link back to this same page.
 */
export function leaveTarget(e, currentPath) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null
  const anchor = e.target?.closest?.('a[href]')
  if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return null
  const href = anchor.getAttribute('href')
  if (!href?.startsWith('/') || href.startsWith('//') || href === currentPath) return null
  return href
}
