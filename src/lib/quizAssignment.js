/**
 * Who a quiz is for: everyone in its classes, or specific students.
 *
 * Stored as the existing `quizzes.assigned_to` -- `'all'` (or absent) for
 * everyone, or an array of student uids. Every reader already honours it:
 * `canStart` and the server's start/submit check refuse anyone not listed,
 * Up next and the class page hide it from them, the results table lists only
 * them, the publish notice goes only to them, and the risk model does not
 * count it as missed work for anyone else. What was missing was a way for the
 * teacher to set it; this is the editor's side of that.
 *
 * Students are still picked from the quiz's classes, because a student opens
 * a quiz through a class (the player checks the class roster), so the classes
 * stay the place the list comes from.
 */

export const ASSIGN_ALL = 'all'
export const ASSIGN_STUDENTS = 'students'

/** 'all' or 'students', from the stored value. */
export function assignmentMode(assignedTo) {
  return Array.isArray(assignedTo) ? ASSIGN_STUDENTS : ASSIGN_ALL
}

/** The chosen student uids (empty when the quiz is for everyone). */
export function assignedStudentIds(assignedTo) {
  return Array.isArray(assignedTo) ? [...new Set(assignedTo.filter((id) => typeof id === 'string' && id))].sort() : []
}

/** One student ticked or unticked; the list stays sorted and free of repeats. */
export function toggleStudent(ids, studentId) {
  const set = new Set(ids ?? [])
  if (set.has(studentId)) set.delete(studentId)
  else set.add(studentId)
  return [...set].sort()
}

/** Every student on the given classes' rosters, dropped students left out. */
export function rosterIds(classes) {
  const out = new Set()
  for (const c of classes ?? []) {
    const dropped = new Set(c?.dropped_student_ids ?? [])
    for (const id of c?.student_ids ?? []) if (id && !dropped.has(id)) out.add(id)
  }
  return out
}

/**
 * The value to store. A student no longer on any assigned class is dropped
 * from the list -- otherwise removing a class from the quiz would leave its
 * students "assigned" to a quiz they can no longer open. Without a roster to
 * check against (`roster` null) the list is kept as chosen.
 */
export function assignmentPayload(mode, ids, roster = null) {
  if (mode !== ASSIGN_STUDENTS) return ASSIGN_ALL
  const chosen = assignedStudentIds(ids)
  return roster ? chosen.filter((id) => roster.has(id)) : chosen
}

/** Why the choice cannot be saved, or null. */
export function assignmentProblem(mode, ids, roster = null) {
  if (mode !== ASSIGN_STUDENTS) return null
  if (assignmentPayload(mode, ids, roster).length === 0) {
    return 'Pick at least one student, or assign the quiz to everyone in its classes.'
  }
  return null
}

/** "Everyone in 2 classes" / "3 students" -- the line under the control. */
export function describeAssignedTo(assignedTo, classCount = 1) {
  if (!Array.isArray(assignedTo)) {
    return classCount > 1 ? `Everyone in ${classCount} classes` : 'Everyone in the class'
  }
  const n = assignedStudentIds(assignedTo).length
  return `${n} student${n === 1 ? '' : 's'}`
}
