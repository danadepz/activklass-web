/**
 * What the admin's Users table downloads (2026-12-05). Both are Excel files,
 * not CSV -- the same format the teacher's roster upload takes, so what the
 * admin saves is what a teacher uploads.
 *
 *  1. The users list: whatever the table is showing (role tab + search).
 *  2. A Student Number/LRN list: the students an admin hands a teacher, whose
 *     first column is exactly the roster upload's template column
 *     (lib/rosterUpload.js), so the teacher can upload it as it is.
 *
 * Pure functions; the file itself is written by downloadXlsx (lib/xlsx.js).
 */
import { ROSTER_ID_COLUMN } from '@/lib/rosterUpload'

/** The users list's columns, in order. Login, ID number and LRN are written as
 *  Text (indexes 2-4): Excel otherwise turns an LRN into 1.2E+11. */
export const USER_EXPORT_COLUMNS = ['Last name', 'First name', 'Login', 'ID number', 'LRN', 'Role', 'Status']
export const USER_EXPORT_TEXT_COLUMNS = [2, 3, 4]

/** The identifier a registrar has on paper (same rule as the table's ID cell). */
const idNumberOf = (u) => u.student_number || u.employee_number || ''

/** One row per user shown in the table. */
export function userExportRows(users) {
  return users.map((u) => [
    u.last_name, u.first_name, u.login_id ?? u.email, idNumberOf(u), u.lrn ?? '', u.role, u.status ?? 'active',
  ])
}

/** The student list's columns: the roster upload's ID column first, then the
 *  names, so the admin can tell the rows apart (and trim the sheet to one
 *  class) before handing it over. The upload ignores the names. */
export const STUDENT_ID_EXPORT_COLUMNS = [ROSTER_ID_COLUMN, 'last_name', 'first_name']
export const STUDENT_ID_TEXT_COLUMNS = [0]

/**
 * The value a teacher's upload matches a student by. The LRN when there is one
 * (a Grade 12 & below student's identifier of record -- their login comes from
 * it), else the student number (College). The upload tries either, so a
 * student created with the one combined field and one created before it both
 * match.
 */
export function studentIdOf(u) {
  return String(u.lrn || u.student_number || '').trim()
}

/**
 * The rows for the students to hand a teacher. `students` is the caller's
 * list of role-student accounts matching the search box (UsersTab uses
 * filterUsers(…, 'student', search), whichever role tab is open -- an admin on
 * the Teacher tab can still want the list). Deactivated accounts are left out
 * (the upload would only list them as "account is deactivated"), as is anyone
 * with no ID, and an ID is listed once. Sorted by last name, then first.
 */
export function studentIdRows(students) {
  const seen = new Set()
  const rows = []
  for (const u of students) {
    if (u.status === 'inactive') continue
    const id = studentIdOf(u)
    if (!id || seen.has(id)) continue
    seen.add(id)
    rows.push([id, u.last_name ?? '', u.first_name ?? ''])
  }
  return rows.sort((a, b) => a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]))
}
