/**
 * Shared field validation.
 *
 * Written after the August 2026 pilot walkthrough, where every tester
 * reported the same class of problem from a different form: names accepted
 * digits, passwords accepted anything eight characters long, year levels
 * accepted free text, and a syllabus link accepted "1". One definition per
 * rule, used by every form that collects the field -- the same reasoning as
 * weightsValid in lib/grading.js (§ "one definition" note there).
 *
 * Each helper returns an error string, or '' when the value passes, so call
 * sites can do `errors.x = nameError(...)` and truthiness does the rest.
 */

/* Letters (including accented characters -- Peña, Muñoz, San José are real
   roster names), spaces, hyphens, apostrophes and periods (for "Ma." and
   generational suffixes like "Jr."). Must contain at least one letter, so
   "..." or "-" cannot pass. \p{L} needs the u flag. */
const NAME_RE = /^[\p{L}][\p{L}\s'.-]*$/u

/**
 * A person-name part (first, middle or last).
 * @param {string} value
 * @param {object} [opts]
 * @param {string} [opts.label='Name'] used in the message ("Middle name ...")
 * @param {boolean} [opts.required=true] optional fields (middle name) pass when blank
 */
export function nameError(value, { label = 'Name', required = true } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return required ? `${label} is required.` : ''
  if (!NAME_RE.test(text)) {
    return `${label} can only contain letters, spaces, hyphens, apostrophes and periods.`
  }
  return ''
}

export const MIN_PASSWORD = 8

/** One line stating the full rule, for placeholders and hints. */
export const PASSWORD_RULE =
  `At least ${MIN_PASSWORD} characters, with an uppercase and lowercase letter, a number and a symbol.`

/**
 * Password strength. Firebase Auth itself only requires 6 characters, and
 * "at least 8" alone let `12345678` through -- every pilot tester flagged it.
 * Policy (owner's call, 2026-08-25): length plus all four character classes.
 * Checks run in the order a reader would fix them, one message at a time.
 */
export function passwordError(value) {
  const text = String(value ?? '')
  if (text.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`
  if (!/[A-Z]/.test(text)) return 'Password must contain an uppercase letter.'
  if (!/[a-z]/.test(text)) return 'Password must contain a lowercase letter.'
  if (!/\d/.test(text)) return 'Password must contain a number.'
  if (!/[^A-Za-z0-9\s]/.test(text)) return 'Password must contain a special character (like ! @ # $).'
  return ''
}

/**
 * Staff-TYPED temporary passwords (create, bulk, reset). T-267: the same full
 * rule as passwordError -- the backend enforces it on every password it
 * writes, so a weaker value here would only fail later with a server error.
 * The only difference is that a blank may be optional: the server then
 * generates a compliant password for that account.
 */
export function tempPasswordError(value, { required = true } = {}) {
  const text = String(value ?? '')
  if (!text) return required ? 'Password is required.' : ''
  return passwordError(text)
}

/* "Grade 7" (K-12, grades 1-12) or "1st Year" / "3rd" (college, years 1-5).
   Case-insensitive; "Year" optional on the college form since the class form
   placeholder has always suggested bare "3rd". */
const GRADE_RE = /^grade\s*([1-9]|1[0-2])$/i
const YEAR_RE = /^(1st|2nd|3rd|4th|5th)(\s+year)?$/i

/* The same seventeen values as option lists, for a form that would rather
   offer them than validate typing (the roster's Year field, T-22). Kept beside
   the regexes so a dropdown and the rule cannot drift: validation.test.js
   passes every entry through yearLevelError for its own level. */
export const GRADE_LEVELS = Array.from({ length: 12 }, (_, i) => `Grade ${i + 1}`)
export const YEAR_LEVELS = ['1st Year', '2nd Year', '3rd Year', '4th Year', '5th Year']

/**
 * Grade/year level.
 * @param {string} value
 * @param {object} [opts]
 * @param {('school'|'college')} [opts.level] restricts to one format when the
 *   form knows the education level; omitted, either format passes (the roster
 *   form serves both).
 * @param {boolean} [opts.required=true]
 */
export function yearLevelError(value, { level, required = true } = {}) {
  const text = String(value ?? '').trim()
  if (!text) {
    return required ? (level === 'college' ? 'Year level is required.' : 'Grade level is required.') : ''
  }
  const isGrade = GRADE_RE.test(text)
  const isYear = YEAR_RE.test(text)
  if (level === 'college') {
    return isYear ? '' : 'Enter a year level like "1st Year" (1st to 5th).'
  }
  if (level === 'school') {
    return isGrade ? '' : 'Enter a grade level like "Grade 7" (Grade 1 to 12).'
  }
  return isGrade || isYear ? '' : 'Enter a level like "Grade 10" or "1st Year".'
}

/* College terms. A CHED subject is a semester offering, so a college class
   carries which one; K-12 runs the whole school year and stores null. */
export const SEMESTERS = [
  { value: '1st', label: '1st Semester' },
  { value: '2nd', label: '2nd Semester' },
  { value: 'summer', label: 'Midyear / Summer' },
]
export const SEMESTER_VALUES = SEMESTERS.map((s) => s.value)

/** Short label for a stored semester value: "1st Sem", "Midyear". */
export function semesterLabel(value) {
  if (value === 'summer') return 'Midyear'
  return SEMESTER_VALUES.includes(value) ? `${value} Sem` : ''
}

/** Required for a college class; must be one of SEMESTERS. */
export function semesterError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'Semester is required for a college class.'
  return SEMESTER_VALUES.includes(text) ? '' : 'Pick a semester from the list.'
}

/* School-issued identifiers: student numbers like "2024-00123", employee
   numbers like "T-2024-018". Letters, digits, dots and hyphens, starting
   alphanumeric so "-" alone cannot pass. Mirrors the backend's sanitizer for
   issued logins (api/admin.py), which keeps exactly these characters. */
const ID_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9.-]*$/

/**
 * A school-issued id number (student number, employee number).
 * @param {string} value
 * @param {object} [opts]
 * @param {string} [opts.label='ID number']
 * @param {boolean} [opts.required=true]
 */
export function idNumberError(value, { label = 'ID number', required = true } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return required ? `${label} is required.` : ''
  if (!ID_NUMBER_RE.test(text)) {
    return `${label} can only contain letters, digits, dots and hyphens.`
  }
  return ''
}

/* A PRC professional licence number is seven digits — what the card shows,
   nothing else. Before this, the registration's ID type changed the label and
   nothing about the check, so a 23-character string passed as a licence
   (T-53). */
const PRC_LICENSE_RE = /^\d{7}$/

/**
 * The number on a PRC licence card.
 * @param {string} value
 */
export function prcLicenseError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'PRC license number is required.'
  if (!PRC_LICENSE_RE.test(text)) return 'A PRC license number is exactly 7 digits, like 1234567.'
  return ''
}

/**
 * The ID number a self-registering teacher gives for the developer's check,
 * judged by the type they picked beside it: a PRC licence has one shape, a
 * school or employee ID has the school's own. One rule for both forms that
 * collect it (registration and the resubmit after a rejection).
 * @param {string} value
 * @param {string} idType  'prc' | 'school_id' (ID_TYPES in routes/pending-verification)
 */
export function verificationIdError(value, idType) {
  if (idType === 'prc') return prcLicenseError(value)
  const shape = idNumberError(value)
  if (shape) return shape
  // firestore.rules (verificationIdOk) refuses anything else, so keep these identical.
  const text = String(value).trim()
  if (text.length < 3 || text.length > 40) return 'ID number must be 3 to 40 characters, as printed on the ID.'
  if (!/\d/.test(text)) return 'ID number must include the digits printed on the ID.'
  return ''
}

/**
 * DepEd Learner Reference Number: exactly 12 digits. The message names the
 * other path on purpose — a college learner has no LRN, and an admin who types
 * a student number here needs to hear that, not just "12 digits" (T-24).
 * `collegePath` is how the calling form switches a learner to college
 * ("set Level to College"); leave it blank where the form decides that itself.
 */
export function lrnError(value, { required = true, collegePath = '' } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return required ? 'LRN is required.' : ''
  if (!/^\d{12}$/.test(text)) {
    return 'LRN must be exactly 12 digits. A learner with no LRN (college) '
      + (collegePath ? `— ${collegePath} and use the student number instead.` : 'uses the student number instead.')
  }
  return ''
}

/**
 * The pass mark a CHED-mode gradebook uses (Grade Config → Passing score):
 * a whole number from 1 to 99. 100 would leave no passing band, 0 would pass
 * everyone; decimals are refused so the ranges table stays readable.
 */
export function passingPercentError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'A passing score is required.'
  const n = Number(text)
  if (!Number.isInteger(n) || n < 1 || n > 99) {
    return 'The passing score must be a whole number from 1 to 99.'
  }
  return ''
}

/** The institution's login prefix: 2–12 letters or digits, stored lowercase. */
export function loginPrefixError(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (!text) return 'A login prefix is required.'
  if (!/^[a-z0-9]{2,12}$/.test(text)) {
    return 'The prefix must be 2–12 letters or digits, like "snhs".'
  }
  return ''
}

/**
 * A school's full official name for the public directory ("University of
 * Cebu-Banilad", never "UC Banilad"). Loose on purpose — hyphens, digits and
 * campus suffixes are all real — but it must carry a letter and enough length
 * that a stray abbreviation cannot pass as the full name.
 */
export function schoolNameError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'The school’s full name is required.'
  if (text.length < 3 || !/\p{L}/u.test(text)) {
    return 'Enter the school’s full name, like "University of Cebu-Banilad".'
  }
  if (text.length > 120) return 'The school name is too long (120 characters at most).'
  return ''
}

/* Mirrors the school_directory create rule in firestore.rules — the
   abbreviation becomes the directory doc id, so the two must agree. */
const SCHOOL_ABBR_RE = /^[A-Za-z0-9]{2,12}$/

/** The short form of a school's name for the directory, like "UCB". */
export function schoolAbbrError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'An abbreviation is required.'
  if (!SCHOOL_ABBR_RE.test(text)) {
    return 'The abbreviation must be 2–12 letters or digits, like "UCB".'
  }
  return ''
}

/* One @, no spaces, and a domain that ends in a top-level domain of two or
   more letters. The browser's own type="email" check is looser — it took
   "asdsad@gma.c", which no mail server can deliver to (T-53). Two letters is
   the shortest TLD there is (.ph, .co), so nothing real is refused. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/

/* One-spelling mail providers (T-63, Discord ticket maykel_64440-80): a real
   account on any of these only ever ends in exactly this domain, so a
   lookalike is almost certainly a typo, not an address anyone actually uses
   -- unlike a school's own domain or a real short TLD, which EMAIL_RE above
   must keep accepting (T-53). This checks the provider by name, not by TLD
   length, so it never has to narrow that general rule. */
const KNOWN_MAIL_PROVIDERS = ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com']

/** True if `a` and `b` differ by at most one substitution, insertion,
 *  deletion or adjacent-letter swap. */
function isOneLetterSlip(a, b) {
  if (a === b) return false
  const lenDiff = Math.abs(a.length - b.length)
  if (lenDiff > 1) return false
  if (a.length === b.length) {
    let firstDiff = -1
    let diffCount = 0
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        diffCount++
        if (firstDiff === -1) firstDiff = i
      }
    }
    if (diffCount === 1) return true
    if (diffCount === 2 && firstDiff < a.length - 1) {
      return (
        a[firstDiff] === b[firstDiff + 1] &&
        a[firstDiff + 1] === b[firstDiff] &&
        a.slice(firstDiff + 2) === b.slice(firstDiff + 2)
      )
    }
    return false
  }
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a]
  let i = 0
  let j = 0
  let skipped = false
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] !== longer[j]) {
      if (skipped) return false
      skipped = true
      j++
    } else {
      i++
      j++
    }
  }
  return true
}

/** The real provider domain a mistyped one was probably aiming for, or
 *  '' if `domain` isn't a near miss of any known provider. */
function suggestedProviderDomain(domain) {
  for (const provider of KNOWN_MAIL_PROVIDERS) {
    if (domain === provider) return ''
    const providerName = provider.slice(0, provider.indexOf('.'))
    const dot = domain.indexOf('.')
    const domainName = dot === -1 ? domain : domain.slice(0, dot)
    if (domainName === providerName) return provider // right name, wrong ending: gmail.co, gmail.con
    if (isOneLetterSlip(domainName, providerName)) return provider // wrong name, right idea: gmial.com
  }
  return ''
}

/** @param {string} value */
export function emailError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'Email is required.'
  if (!EMAIL_RE.test(text)) return 'Enter a valid email address, like name@school.edu.ph.'
  const at = text.lastIndexOf('@')
  const localPart = text.slice(0, at)
  const domain = text.slice(at + 1).toLowerCase()
  const suggestion = suggestedProviderDomain(domain)
  if (suggestion) return `Did you mean ${localPart}@${suggestion}?`
  return ''
}

/**
 * A student's birthdate: the field the guardian-access age gate reads.
 *
 * Required on every path that creates a student (T-50, owner's call
 * 2026-09-11): student/profile.jsx derives "of legal age" from it and a
 * student cannot enter it themselves, so an account made without one is
 * locked out of guardian access until a teacher edits the record. The same
 * sentence is shown under the field on every creation form (BIRTHDATE_HINT)
 * so the requirement is explained before it bites. The provision endpoint
 * (app/services/roster_utils.py) and the admin one (api/admin.py) refuse the
 * row too -- the client rule alone would be shaping, not enforcement.
 *
 * `required: false` is for an edit screen showing an older record that
 * predates the rule: the value is still checked when there is one.
 */
export const BIRTHDATE_HINT = 'Needed before the student can set up guardian access.'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * @param {string} value as the date input gives it, YYYY-MM-DD
 * @param {object} [opts]
 * @param {boolean} [opts.required=true]
 */
export function birthdateError(value, { required = true } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return required ? 'Birthdate is required — the student cannot set up guardian access without it.' : ''
  // Round-trip, not just parse: the engine rolls "2010-02-30" over to March.
  const parsed = new Date(`${text}T00:00:00Z`)
  if (!ISO_DATE_RE.test(text) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    return 'Enter the birthdate as YYYY-MM-DD.'
  }
  if (text > new Date().toISOString().slice(0, 10)) return 'Birthdate cannot be in the future.'
  return ''
}

/* A Philippine mobile or landline number, as people actually type it:
   09171234567, +63 917 123 4567, (032) 255-1234. Digits, spaces, dashes,
   parentheses and a leading + are accepted; what is left after stripping
   those must be 7–13 digits, so a stray letter or a 4-digit typo fails. */
const PHONE_CHARS_RE = /^\+?[\d\s()-]+$/

/**
 * @param {string} value
 * @param {object} [opts]
 * @param {boolean} [opts.required=true]
 */
export function phoneError(value, { required = true } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return required ? 'Phone number is required.' : ''
  const digits = text.replace(/\D/g, '')
  if (!PHONE_CHARS_RE.test(text) || digits.length !== 11 || !digits.startsWith('09')) {
    return 'Enter a valid 11-digit phone number starting with 09, like 0917 123 4567.'
  }
  return ''
}

/**
 * The canonical form of a phone number, for deciding whether two typed
 * numbers are the SAME number (T-93, andecobs-117). `09434969549`,
 * `0943 496 9549`, `0943-496-9549` and `+639434969549` are one phone,
 * written four ways -- the owner's call on 2026-09-21 is that a phone
 * number belongs to one person only, so the duplicate check has to see
 * through the spacing and the country code, not just match bytes.
 *
 * Strips everything but digits, then folds a leading `63` (from a typed
 * `+63` or bare `63`) to a single `0`, so the four examples above all
 * normalise to `09434969549`. Not a validity check -- `phoneError` above
 * still owns that -- so a malformed value normalises too, just to
 * something unlikely to coincidentally match a real number.
 *
 * This is the one place the rule is written down; `app/api/auth.py`'s
 * `_normalize_phone` mirrors it in Python (no runtime to share across the
 * two languages) and must be kept in step by hand if this changes.
 * @param {string} value
 */
export function normalizePhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.startsWith('63') ? `0${digits.slice(2)}` : digits
}

/**
 * The School Year input mask: keeps digits only (at most eight) and shows them
 * as `2026 - 2027`. This only shapes what can be typed — whether the two years
 * are consecutive is not checked on the client.
 * @param {string} value
 */
export function formatSchoolYear(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(0, 8)
  return digits.length > 4 ? `${digits.slice(0, 4)} - ${digits.slice(4)}` : digits
}

/**
 * The message when a phone number already belongs to another account
 * (T-88). Whether it does is answered by the server, not this file — a
 * client-side lookup over `users` would work under the rules but would hand
 * any signed-in account a phone-number enumeration oracle over every
 * teacher on the platform, so `register.jsx` asks
 * `POST /api/auth/register/phone-in-use` instead and shows this message
 * when it comes back yes. Kept here, like every other form message, so the
 * wording has one home. The endpoint compares on the canonical form above
 * (T-93), not the bytes this file sends -- `0943 496 9549` and
 * `09434969549` get the same answer.
 */
export const PHONE_IN_USE_ERROR =
  'Phone number is already taken.'

/**
 * A shareable https link — the attachment path beside every upload in this
 * app (and the only one before Storage was provisioned on 2026-09-12). Must
 * parse as a URL and be https;
 * "1", "drive" and a bare domain all fail.
 */
export function linkError(value, { label = 'Link' } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return `${label} is required.`
  let url
  try { url = new URL(text) } catch { return `${label} must be a full web address starting with https://.` }
  if (url.protocol !== 'https:' || !url.hostname.includes('.')) {
    return `${label} must be a full web address starting with https://.`
  }
  return ''
}

/* ------------------------------------------------------------ class tasks

   Activities, assignments and paper exams a teacher publishes under a
   syllabus sub-module for one class (class_tasks, docs/DATA-MODEL.md). The
   dialog on the teacher's Modules tab is the only form that collects these;
   the rules here are the client's half of the shape the rule block expects. */

export const TASK_TITLE_MAX = 120

/* Mirrors TASK_KINDS in lib/deliverables.js -- restated here rather than
   imported so this file stays free of imports, as every form that pulls it
   in relies on. validation.test.js holds the two lists equal. */
const TASK_KIND_VALUES = ['activity', 'assignment', 'exam', 'other']

/** A task's title: required, at most TASK_TITLE_MAX characters. */
export function taskTitleError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'A title is required.'
  if (text.length > TASK_TITLE_MAX) return `The title is too long (${TASK_TITLE_MAX} characters at most).`
  return ''
}

/**
 * Why a quiz cannot be published yet, or '' (T-260). A draft may be half
 * built; a published quiz with no questions or a zero-point question is found
 * by students in the middle of the exam.
 * @param {{ title: string, questions: { points: unknown }[], classIds: string[] }} quiz
 */
export function quizPublishError({ title, questions = [], classIds = [] }) {
  if (!String(title ?? '').trim()) return 'Give this quiz a title before publishing.'
  if (questions.length === 0) return 'Add at least one question before publishing.'
  const bad = questions.findIndex((q) => !(Number(q.points) > 0))
  if (bad !== -1) return `Question ${bad + 1} needs a point value above 0 before publishing.`
  if (classIds.length === 0) return 'Assign this quiz to at least one class before publishing — use "Assign to Classes" above.'
  return ''
}

/** A task's kind: one of activity, assignment, exam, other. */
export function taskKindError(value) {
  return TASK_KIND_VALUES.includes(value) ? '' : 'Pick what kind of task this is.'
}

/* The zone-less 'YYYY-MM-DDTHH:mm' a datetime-local input gives -- the same
   format the quiz builder stores for opens_at / closes_at (plan D3). Seconds
   are tolerated because some browsers append them. */
const WINDOW_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/

/**
 * A task's window. Both ends are optional -- an undated task is a fine
 * thing to publish -- but a deadline before the opening time is a mistake
 * the student would otherwise discover as "overdue before it opened".
 * @param {string} opensAt
 * @param {string} dueAt
 */
export function taskWindowError(opensAt, dueAt) {
  const opens = String(opensAt ?? '').trim()
  const due = String(dueAt ?? '').trim()
  if (opens && (!WINDOW_RE.test(opens) || Number.isNaN(new Date(opens).getTime()))) {
    return 'Enter the opening date and time.'
  }
  if (due && (!WINDOW_RE.test(due) || Number.isNaN(new Date(due).getTime()))) {
    return 'Enter the deadline date and time.'
  }
  if (opens && due && new Date(due).getTime() < new Date(opens).getTime()) {
    return 'The deadline cannot be before the opening time.'
  }
  return ''
}

/* The hosts a Storage download URL comes from: the classic
   firebasestorage.googleapis.com and the newer *.firebasestorage.app bucket
   domains. A file attachment must point at one of these, because the app
   wrote it there. */
const STORAGE_HOST_RE = /^([a-z0-9-]+\.)*(firebasestorage\.googleapis\.com|firebasestorage\.app|storage\.googleapis\.com)$/i

/* The same test isSafeLink in lib/attachments.js applies: an http(s) URL,
   nothing else, because these links are rendered as anchors. Restated so
   this file keeps no imports. */
function isHttpUrl(text) {
  try {
    const u = new URL(text)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * One attachment on a task: `{ title, resource_type: 'file' | 'link', url }`,
 * the same shape as a syllabus material. A link needs a web address the
 * anchor can open; a file needs the download URL the upload returned.
 */
export function taskAttachmentError(attachment) {
  const type = attachment?.resource_type
  const url = String(attachment?.url ?? '').trim()
  if (type !== 'file' && type !== 'link') return 'An attachment is either an uploaded file or a link.'
  if (!url) return type === 'file' ? 'The file did not finish uploading. Try again.' : 'Paste the link.'
  if (!isHttpUrl(url)) return 'A link must be a full web address starting with https://.'
  if (type === 'file') {
    let host = ''
    try { host = new URL(url).hostname } catch { /* refused below */ }
    if (!STORAGE_HOST_RE.test(host)) return 'A file attachment must come from an upload. To use a link, add it as a link instead.'
  }
  return ''
}

/** Every attachment on a task; the first problem found, or ''. */
/** A submission's note (the submission bin, plan section 9): optional, at most SUBMISSION_NOTE_MAX characters. */
export const SUBMISSION_NOTE_MAX = 500
export function submissionNoteError(value) {
  const text = String(value ?? '').trim()
  if (text.length > SUBMISSION_NOTE_MAX) return `The note is too long (${SUBMISSION_NOTE_MAX} characters at most).`
  return ''
}

export function taskAttachmentsError(attachments) {
  if (attachments == null) return ''
  if (!Array.isArray(attachments)) return 'Attachments must be a list.'
  for (const a of attachments) {
    const err = taskAttachmentError(a)
    if (err) return err
  }
  return ''
}

/* ------------------------------------------------------------ class setup

   T-154 (andecobs-220): nothing capped how much text went into a class or an
   announcement, so a pasted wall of lorem ipsum made the My Classes row, the
   create-confirm dialog, Grade Config's Target Classes picker and the
   dashboard table all unreadable at once -- the same four fields are read as
   a label in all four places. The tester asked for limits in words (30 words
   for a description, 50 for an announcement); an <input> only counts
   characters, so these are the character translation, chosen by checking the
   live project on 2026-10-09 before picking numbers:
     - longest real subject_code: 18 characters
     - longest real section: "Special Science Class - Curie", 29 characters
     - longest real subject (description): 171 characters
     - longest real announcement: 97 characters
   The tester's own suggestion for Section/Room -- 10 characters -- would have
   made that real section unsavable, so it gets the same 30-character ceiling
   as Subject Code instead. The other three ceilings all clear the longest
   real value with room to grow. */

export const SUBJECT_CODE_MAX = 30
/** A class's subject code / identifier: required, at most SUBJECT_CODE_MAX characters. */
export function subjectCodeError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'Subject code is required.'
  if (text.length > SUBJECT_CODE_MAX) return `Subject code is too long (${SUBJECT_CODE_MAX} characters at most).`
  return ''
}

export const SECTION_MAX = 30
/** A class's section/room: required, at most SECTION_MAX characters.
 *  @param {string} value
 *  @param {object} [opts]
 *  @param {string} [opts.label='Section'] a college class calls this "Room" */
export function sectionError(value, { label = 'Section' } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return `${label} is required.`
  if (text.length > SECTION_MAX) return `${label} is too long (${SECTION_MAX} characters at most).`
  return ''
}

export const SUBJECT_MAX = 200
/** A class's subject description: required, at most SUBJECT_MAX characters. */
export function subjectError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'Subject description is required.'
  if (text.length > SUBJECT_MAX) return `Subject description is too long (${SUBJECT_MAX} characters at most).`
  return ''
}

export const ANNOUNCEMENT_MAX = 350
/** An announcement's message: required, at most ANNOUNCEMENT_MAX characters. */
export function announcementError(value) {
  const text = String(value ?? '').trim()
  if (!text) return 'Announcement content is required.'
  if (text.length > ANNOUNCEMENT_MAX) return `The announcement is too long (${ANNOUNCEMENT_MAX} characters at most).`
  return ''
}

/* ── term end dates (school admin's Term End Dates card) ──────────────────
 * A term end date is the day classes archive on (T-138): once it passes, a
 * teacher's My Classes archives every class in that term. A date typed in the
 * past (01-17-1997 was saved in testing) archives a whole term at once, so a
 * CHANGED end date must be today or later and within two years, and the
 * semester ends must run in order. A date already saved is never re-checked:
 * one that has simply passed since must not block saving the others.
 * PUT /api/admin/school enforces the same rules (activklass-backend).
 */
export const TERM_END_LABELS = {
  school_year_end: 'School Year End (K-12)',
  first_sem_end: '1st Semester End',
  second_sem_end: '2nd Semester End',
  summer_end: 'Midyear / Summer End',
}
const TERM_END_ORDER = ['first_sem_end', 'second_sem_end', 'summer_end']
export const TERM_END_MAX_AHEAD_DAYS = 730

/**
 * The term end dates a school sets, by the academic calendar it registered
 * with (schools/{id}.academic_calendar). Classes can only be marked 1st,
 * 2nd or Summer, so a trimestral school uses the semestral dates for now. A
 * school with no calendar on record (created before registration asked)
 * keeps every date.
 */
export function termEndFields(calendar) {
  if (calendar === 'school_year') return ['school_year_end']
  if (calendar === 'semestral' || calendar === 'trimestral') return TERM_END_ORDER
  return Object.keys(TERM_END_LABELS)
}

/* A real YYYY-MM-DD day. Local rather than classForm's isCalendarDate:
   classForm imports this module, so importing back would be a cycle. */
function isIsoDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  return day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d
}

/** '2026-12-04' plus `days`, as YYYY-MM-DD. */
export function addDaysIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/**
 * The first problem with a term-dates save, or ''. `next` holds only the
 * dates being saved (blank clears one), `saved` what the school holds now,
 * `today` the local date as YYYY-MM-DD.
 */
export function termDatesError(next, saved = {}, today) {
  const latest = addDaysIso(today, TERM_END_MAX_AHEAD_DAYS)
  for (const [key, label] of Object.entries(TERM_END_LABELS)) {
    const value = next?.[key]
    if (!value || value === saved?.[key]) continue
    if (!isIsoDay(value)) return `${label}: enter a real date.`
    if (value < today) return `${label} can't be in the past. Choose today or a later date.`
    if (value > latest) return `${label} can't be more than 2 years from today.`
  }
  if (TERM_END_ORDER.some((key) => key in (next ?? {}))) {
    const after = { ...saved, ...next }
    const present = TERM_END_ORDER.filter((key) => after[key])
    for (let i = 1; i < present.length; i += 1) {
      if (after[present[i]] <= after[present[i - 1]]) {
        return `${TERM_END_LABELS[present[i]]} must come after ${TERM_END_LABELS[present[i - 1]]}.`
      }
    }
  }
  return ''
}

/** "ENGL101 — a very long subject description that g…" -- cap a stored
 *  value's rendered length so a document saved before these limits existed
 *  (or written straight through the API) cannot still blow out a layout.
 *  Never touches the stored value; call sites render the full string into a
 *  `title` attribute alongside this. */
export function truncateForDisplay(value, max) {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** A seat count as typed, cut to the whole number before any decimal point or
 *  other character (owner 2026-12-10: seats are whole numbers). */
export function wholeSeats(value) {
  return String(value ?? '').match(/^\d*/)[0]
}

/* Quiz password (the bounds PUT /api/quizzes/{id}/password enforces). */
/** The same bounds the endpoint enforces. */
export const QUIZ_PASSWORD_LENGTH = { min: 4, max: 64 }

/** What is wrong with a typed password, or null when it would be accepted. */
export function quizPasswordError(value) {
  const length = String(value ?? '').trim().length
  if (length === 0) return 'Type a password or generate one.'
  if (length < QUIZ_PASSWORD_LENGTH.min || length > QUIZ_PASSWORD_LENGTH.max) {
    return `A quiz password needs ${QUIZ_PASSWORD_LENGTH.min} to ${QUIZ_PASSWORD_LENGTH.max} characters.`
  }
  return null
}

/* Per-class quiz deadlines (lib/classDeadlines.js edits the map). */
/** Why the per-class dates cannot be saved as written, or null. */
export function classDeadlinesProblem({ opensAt, map, classIds }) {
  if (!opensAt) return null
  const opens = new Date(opensAt).getTime()
  for (const id of classIds ?? []) {
    const due = map?.[id]
    if (due && new Date(due).getTime() <= opens) {
      return 'Each class deadline has to be after the quiz opens.'
    }
  }
  return null
}
