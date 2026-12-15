/**
 * The teacher's side of a quiz password (T-259), as the Quiz Password card
 * shows it. The password itself is only ever read and written through Flask
 * (app/api/quiz_password.py); these helpers shape what the card shows.
 */

/** The same bounds the endpoint enforces. */
export const QUIZ_PASSWORD_LENGTH = { min: 4, max: 64 }

/** The endpoint's own alphabet: no 0/O or 1/l/I, since it is read aloud or written on a board. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
const GENERATED_LENGTH = 8

/** Wrong tries in this window pause a student on the quiz (the endpoint's MAX_FAILS / FAIL_WINDOW). */
export const PAUSE_AFTER_WRONG = 5
export const PAUSE_WINDOW_MS = 15 * 60 * 1000

const defaultRandom = (n) => crypto.getRandomValues(new Uint32Array(n))

/**
 * An 8-character password from the endpoint's alphabet. Made in the browser so
 * the teacher sees it in the field before anything is saved.
 */
export function generateQuizPassword(random = defaultRandom) {
  return Array.from(random(GENERATED_LENGTH), (n) => ALPHABET[n % ALPHABET.length]).join('')
}

/** What is wrong with a typed password, or null when it would be accepted. */
export function quizPasswordError(value) {
  const length = String(value ?? '').trim().length
  if (length === 0) return 'Type a password or generate one.'
  if (length < QUIZ_PASSWORD_LENGTH.min || length > QUIZ_PASSWORD_LENGTH.max) {
    return `A quiz password needs ${QUIZ_PASSWORD_LENGTH.min} to ${QUIZ_PASSWORD_LENGTH.max} characters.`
  }
  return null
}

const timeOf = (at) => {
  const ms = at ? new Date(at).getTime() : NaN
  return Number.isFinite(ms) ? ms : null
}

/**
 * The entry log, one row per student, newest first:
 * `{ rows: [{ student_id, class_id, gotIn, lastOk, wrongTries, lastAt, paused }], gotIn, wrongTries }`.
 * - `lastOk`: whether their latest entry was right.
 * - `gotIn`: they have entered it right at least once.
 * - `paused`: five wrong tries in the last 15 minutes, the endpoint's own
 *   test, so the teacher can see why a student is stuck.
 * The log carries no password version, so a right entry from before a
 * password change still reads as having got in.
 */
export function summarizePasswordLog(log = [], now = Date.now()) {
  const byStudent = new Map()
  for (const entry of log) {
    if (!entry?.student_id) continue
    const row = byStudent.get(entry.student_id) ?? { student_id: entry.student_id, class_id: entry.class_id ?? null, gotIn: false, lastOk: false, wrongTries: 0, lastAt: null, recentWrong: 0 }
    const at = timeOf(entry.at)
    if (entry.ok) row.gotIn = true
    else {
      row.wrongTries += 1
      if (at !== null && now - at < PAUSE_WINDOW_MS) row.recentWrong += 1
    }
    if (at !== null && (row.lastAt === null || at > row.lastAt)) {
      row.lastAt = at
      row.lastOk = !!entry.ok
      row.class_id = entry.class_id ?? row.class_id
    }
    byStudent.set(entry.student_id, row)
  }
  const rows = [...byStudent.values()]
    .map(({ recentWrong, ...row }) => ({ ...row, paused: recentWrong >= PAUSE_AFTER_WRONG }))
    .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
  return {
    rows,
    gotIn: rows.filter((r) => r.gotIn).length,
    wrongTries: rows.reduce((sum, r) => sum + r.wrongTries, 0),
  }
}

/* ---------------------------------------------------------------------------
 * The card's settings (2026-12-12, owner: "Add this three"). GET
 * /api/quizzes/{id}/password returns `required`, `password`, `every_attempt`,
 * `per_class`, `class_passwords`, `expire_minutes` and `expires_at`; the card
 * edits a copy and Save Password Settings sends only what changed.
 * ------------------------------------------------------------------------- */

/**
 * The classes a quiz is assigned to: `class_ids`, or the legacy `class_id` on
 * a quiz saved before the list existed (the endpoint's assigned_classes()).
 */
export function quizClassIds(quiz) {
  if (Array.isArray(quiz?.class_ids)) return quiz.class_ids.filter((id) => typeof id === 'string' && id)
  return typeof quiz?.class_id === 'string' && quiz.class_id ? [quiz.class_id] : []
}

/** The minutes offered for Auto-Expire; the endpoint accepts 5 to 480. */
export const EXPIRY_CHOICES = [15, 30, 45, 60, 90, 120, 180, 240]
export const DEFAULT_EXPIRY_MINUTES = 30

/** The editable copy of what the server returned. */
export function settingsForm(settings = {}) {
  const minutes = settings?.expire_minutes ?? null
  return {
    password: settings?.password ?? '',
    every_attempt: settings?.every_attempt === true,
    per_class: settings?.per_class === true,
    class_passwords: { ...(settings?.class_passwords ?? {}) },
    expire: minutes != null,
    expire_minutes: minutes ?? DEFAULT_EXPIRY_MINUTES,
    restart_expiry: false,
  }
}

/**
 * The PUT body for what the form changed, or null when nothing did. A blank
 * password is never sent (the endpoint cannot remove one; settingsProblems
 * names it instead), and only the quiz's own classes are sent. Class passwords
 * are sent only while the form is per class: rows hidden by switching it off
 * must not bump those classes or restart the expiry clock. The shared password
 * is sent in both modes, since per class it is what a class without its own uses.
 */
export function settingsBody(saved, form, classIds = []) {
  const base = settingsForm(saved)
  const body = {}
  const password = String(form.password ?? '').trim()
  if (password && password !== base.password) body.password = password
  const classPasswords = {}
  for (const id of form.per_class ? classIds : []) {
    const value = String(form.class_passwords?.[id] ?? '').trim()
    if (value && value !== (base.class_passwords[id] ?? '')) classPasswords[id] = value
  }
  if (Object.keys(classPasswords).length) body.class_passwords = classPasswords
  if (form.every_attempt !== base.every_attempt) body.every_attempt = form.every_attempt
  if (form.per_class !== base.per_class) body.per_class = form.per_class
  const minutes = form.expire ? Number(form.expire_minutes) : null
  if (minutes !== (saved?.expire_minutes ?? null)) body.expire_minutes = minutes
  if (form.restart_expiry && minutes) body.restart_expiry = true
  return Object.keys(body).length ? body : null
}

/**
 * What would make the server refuse the form, or null:
 * `{ password?: string, classes?: { [classId]: string }, noClasses?: true }`.
 * A password the teacher emptied is a problem when one was saved, since the
 * endpoint cannot clear it. Per class, a class with no password of its own
 * uses the shared one (as the endpoint does), so it is a problem only while
 * protection is on and there is no shared password either.
 */
export function settingsProblems(form, { saved = {}, required = false, classIds = [] } = {}) {
  const out = {}
  const shared = String(form.password ?? '')
  if (shared.trim()) {
    const problem = quizPasswordError(shared)
    if (problem) out.password = problem
  } else if (saved?.password || (required && !form.per_class)) {
    out.password = 'Type a password or generate one.'
  }
  if (form.per_class) {
    if (classIds.length === 0) out.noClasses = true
    const hasShared = !!shared.trim() && !out.password
    const classes = {}
    for (const id of classIds) {
      const value = String(form.class_passwords?.[id] ?? '')
      if (value.trim()) {
        const problem = quizPasswordError(value)
        if (problem) classes[id] = problem
      } else if (saved?.class_passwords?.[id] || (required && !hasShared)) {
        classes[id] = 'This class needs a password, or set a shared one.'
      }
    }
    if (Object.keys(classes).length) out.classes = classes
  }
  return Object.keys(out).length ? out : null
}

/** Whether every class has a password to type, so protection can be on. */
export function passwordReady(saved, classIds = []) {
  if (!saved) return false
  if (saved.per_class) return classIds.length > 0 && classIds.every((id) => !!saved.class_passwords?.[id] || !!saved.password)
  return !!saved.password
}

/** What a student in each class types, per class: its own, else the shared one. */
export function classEntryPassword(saved, classId) {
  return saved?.class_passwords?.[classId] || saved?.password || ''
}

/** 'active', 'expired' (entry has closed) or 'off'. */
export function passwordStatus(settings, now = Date.now()) {
  if (!settings?.required) return 'off'
  const closes = timeOf(settings.expires_at)
  return closes !== null && now >= closes ? 'expired' : 'active'
}

/** What the header says a student meets, from the saved settings or the quiz document. */
export function passwordSummary({ status, everyAttempt, perClass }) {
  if (status === 'off') return 'Anyone assigned can start without a password.'
  if (status === 'expired') return 'Password entry has closed. Students already let in can carry on.'
  const base = everyAttempt ? 'Students type it before every attempt.' : 'Students type it once before they start.'
  return perClass ? `${base} Each class has its own password.` : base
}

/** Shown when Start fails because the password pass did not count. */
export const PASSWORD_AGAIN_MESSAGE = 'The quiz could not start. Enter the password again.'

/**
 * Whether a failed Start should ask for the password again: the database
 * refused the attempt on a password quiz, so the pass it needs did not count
 * (the teacher changed the password, or it was entered for another attempt).
 * A refusal from the unlock itself (wrong password, too many tries, closed)
 * carries the server's own message and is not this.
 */
export function startNeedsPasswordAgain(quiz, err) {
  return quiz?.password_required === true && err?.code === 'permission-denied'
}
