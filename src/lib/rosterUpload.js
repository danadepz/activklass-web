/**
 * The teacher's bulk roster upload (2026-12-05): ONE column, the student's
 * Student Number/LRN, is all a file needs.
 *
 * The upload only enrolls students who already have an account, and the ID was
 * always the only thing that decided the match -- names were labels nothing
 * checked. So the template is one column, `student_number/lrn`, the same value
 * the admin types into Add User's single Student Number/LRN field. Files made
 * for the old template (separate `student_number` and `lrn` columns, names,
 * email) still work: their extra columns are ignored, and BOTH ids are tried.
 *
 * Parsing and matching live here, as pure functions over injected lookups, so
 * they are tested without rendering the modal (routes/teacher/classes/$classId).
 */

/** The template's one column. Downloaded as STUDENT_NUMBER/LRN. */
export const ROSTER_ID_COLUMN = 'student_number/lrn'

/** The columns the downloaded template carries: just the ID. */
export const ROSTER_TEMPLATE_COLUMNS = [ROSTER_ID_COLUMN]

/* Header spellings that carry an ID, in the order their values are tried for a
   row that fills several: the combined column first, then the two older ones. */
const ID_HEADERS = [ROSTER_ID_COLUMN, 'student_number', 'lrn']

/** "Student Number/LRN", " STUDENT_NUMBER/LRN " and "student number/lrn" all
 *  read as `student_number/lrn`; a BOM from a CSV saved by Excel is dropped. */
export function normalizeHeader(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, '_')
}

/* Excel turns a long run of digits typed into a General-format cell into
   scientific notation, and a CSV saved from it keeps the damaged text. The
   original number is gone, so name the cause instead of "no student account". */
const SCIENTIFIC = /^\d(\.\d+)?e\+\d+$/i

/**
 * The upload's rows, read from a parsed sheet (array of arrays of strings).
 * Throws an Error whose message is for the teacher.
 *
 * @returns {{ entries: Array<{ ids: string[], garbled: string[], email: string,
 *   first_name: string, middle_name: string, last_name: string }>, blankRows: number }}
 */
export function parseRosterRows(rows) {
  if (!Array.isArray(rows) || rows.length < 2) {
    throw new Error('The file needs a header row plus at least one student ID.')
  }
  const header = rows[0].map(normalizeHeader)
  const col = (name) => header.indexOf(name)
  const idCols = ID_HEADERS.map(col).filter((i) => i !== -1)
  if (!idCols.length && col('email') === -1) {
    throw new Error(`The file needs a "${ROSTER_ID_COLUMN.toUpperCase()}" column — that ID is how each row is matched to a student account.`)
  }
  const cell = (row, name) => (col(name) === -1 ? '' : String(row[col(name)] ?? '').trim())

  const entries = []
  let blankRows = 0
  for (const row of rows.slice(1)) {
    const ids = []
    const garbled = []
    for (const name of ID_HEADERS) {
      const value = cell(row, name)
      if (!value) continue
      if (SCIENTIFIC.test(value)) { garbled.push(value); continue }
      if (!ids.includes(value)) ids.push(value)
    }
    const email = cell(row, 'email').toLowerCase()
    if (!ids.length && !garbled.length && !email) { blankRows++; continue }
    entries.push({
      ids,
      garbled,
      email,
      first_name: cell(row, 'first_name'),
      middle_name: cell(row, 'middle_name'),
      last_name: cell(row, 'last_name'),
      // Read only by a solo teacher's upload, which creates a missing account
      // and the provision endpoint requires it (T-50).
      birthdate: cell(row, 'birthdate'),
    })
  }
  if (!entries.length) throw new Error('No student IDs found under the header row.')
  return { entries, blankRows }
}

/** What the preview calls a row: the names the file carried, else its first ID. */
export function entryLabel(entry) {
  const named = `${entry.last_name}, ${entry.first_name}`.replace(/^, |, $/g, '').trim()
  return named || entry.ids[0] || entry.garbled[0] || entry.email || ''
}

/**
 * Find the account a row's IDs refer to, trying each in turn: a row that fills
 * both columns is matched on whichever one finds an account (it used to try
 * only the student number, so a wrong number beside a right LRN failed).
 *
 * `lookup(id)` -> { students, teacherMatch }, `pick(students)` -> { match,
 * ambiguous } -- the page's own findStudentsByNumber and pickMatch. A clean
 * match on any ID wins; "more than one account" only stands if none was clean.
 */
export async function findAccountByIds(ids, lookup, pick) {
  let ambiguous = false
  let teacherMatch = false
  for (const id of ids) {
    const res = await lookup(id)
    teacherMatch = teacherMatch || res.teacherMatch === true
    const picked = pick(res.students ?? [])
    // `teacherMatch` is reported even beside a student match, on purpose: an ID
    // that also names a staff account is exactly the case that once enrolled
    // "the teacher" (api/classes.py lookup_student), and the caller refuses it.
    if (picked.match) return { account: picked.match, ambiguous: false, teacherMatch }
    ambiguous = ambiguous || picked.ambiguous
  }
  return { account: null, ambiguous, teacherMatch }
}

/**
 * Which reader the teacher's roster file needs: 'xlsx' (the template, and the
 * admin's Student Number/LRN list) or 'csv' (kept for files teachers already
 * have). Both go through parseRosterRows. Throws the message for the teacher
 * on anything else.
 */
export function rosterFileKind(fileName) {
  const name = String(fileName ?? '').toLowerCase()
  if (name.endsWith('.xlsx')) return 'xlsx'
  if (name.endsWith('.csv')) return 'csv'
  throw new Error('Upload an Excel (.xlsx) or CSV (.csv) file.')
}
