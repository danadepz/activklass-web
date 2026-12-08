/**
 * Optional, universal syllabus context.
 *
 * A syllabus can describe its own subject, level and framework without being
 * tied to one country, school system, grade or subject. Every field is
 * optional: a missing value means "not supplied", never a guessed framework.
 *
 * This module is deliberately pure. The editor owns the state, Firestore owns
 * persistence, and the validation/Generate Module paths receive the resolved
 * scope from here.
 */

export const SYLLABUS_SCOPE_FIELDS = [
  { key: 'subject', label: 'Subject / Learning Area', group: 'identity', max: 200, placeholder: 'e.g. Science, Filipino, Philosophy, Bread and Pastry' },
  { key: 'subject_code', label: 'Subject Code', group: 'identity', max: 80, placeholder: 'Optional code' },
  { key: 'course_code', label: 'Course Code', group: 'identity', max: 80, placeholder: 'Optional course code' },
  // Picks the curriculum-matching model: English or Tagalog. A saved Filipino is
  // shown as Tagalog (the server routes it the same) but stored as it was; any
  // other saved value (e.g. Taglish) is kept as-is and matching stays off.
  { key: 'language', label: 'Language of Instruction', group: 'identity', max: 40, options: ['English', 'Tagalog'], aliases: { filipino: 'Tagalog', fil: 'Tagalog' } },
  { key: 'education_level', label: 'Education Level', group: 'level', max: 60, placeholder: 'e.g. High School, College, TVET' },
  { key: 'grade_level', label: 'Grade Level', group: 'level', max: 60, placeholder: 'e.g. Grade 8' },
  { key: 'year_level', label: 'Year Level', group: 'level', max: 60, placeholder: 'e.g. 2nd Year' },
  { key: 'program', label: 'Program', group: 'area', max: 120, placeholder: 'Optional program or qualification' },
  { key: 'strand', label: 'Strand / Track', group: 'area', max: 80, placeholder: 'Optional strand or track' },
  { key: 'training_level', label: 'Training Level', group: 'area', max: 80, placeholder: 'e.g. TVET' },
  { key: 'qualification_level', label: 'Qualification Level', group: 'area', max: 80, placeholder: 'e.g. NC II' },
  { key: 'institution_id', label: 'Institution ID', group: 'location', max: 200, placeholder: 'Optional stable institution identifier' },
  { key: 'curriculum', label: 'Curriculum / Framework', group: 'framework', max: 120, placeholder: 'Only when explicitly selected' },
  { key: 'curriculum_version', label: 'Curriculum Version', group: 'framework', max: 120, placeholder: 'Optional version or edition' },
  { key: 'curriculum_family', label: 'Curriculum Family', group: 'framework', max: 120, placeholder: 'Optional broad family' },
  { key: 'country', label: 'Country', group: 'location', max: 80, placeholder: 'Optional country' },
  { key: 'jurisdiction', label: 'Jurisdiction', group: 'location', max: 120, placeholder: 'Optional state, region or system' },
  { key: 'semester', label: 'Semester / Term', group: 'period', max: 40, placeholder: 'Optional term' },
  { key: 'quarter', label: 'Quarter', group: 'period', max: 20, placeholder: 'Optional quarter' },
]

export const SYLLABUS_SCOPE_KEYS = SYLLABUS_SCOPE_FIELDS.map((field) => field.key)

const FIELD_BY_KEY = Object.fromEntries(SYLLABUS_SCOPE_FIELDS.map((field) => [field.key, field]))

/**
 * Normalize a scope object.
 *
 * - trims every value;
 * - drops empty values;
 * - keeps only known scope keys;
 * - caps each value;
 * - accepts a numeric quarter from the older AI draft path.
 *
 * Unknown keys are dropped deliberately so arbitrary client data cannot become
 * a de facto syllabus metadata store. A new applicable field is an explicit
 * schema decision, not silently accepted input.
 */
export function normalizeScope(scope) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) return {}
  const clean = {}
  for (const [key, raw] of Object.entries(scope)) {
    const field = FIELD_BY_KEY[key]
    if (!field) continue
    const value = typeof raw === 'number' && key === 'quarter' ? String(raw) : raw
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (!trimmed) continue
    clean[key] = trimmed.slice(0, field.max)
  }
  return clean
}

/** Context a class document can contribute. No framework is inferred here. */
export function scopeFromClass(clazz) {
  if (!clazz || typeof clazz !== 'object') return {}
  return normalizeScope({
    subject: clazz.subject,
    subject_code: clazz.subject_code,
    course_code: clazz.course_code,
    education_level: clazz.education_level,
    grade_level: clazz.grade_level,
    year_level: clazz.year_level,
    program: clazz.program,
    strand: clazz.strand,
    training_level: clazz.training_level,
    qualification_level: clazz.qualification_level,
    institution_id: clazz.institution_id,
    curriculum: clazz.curriculum,
    curriculum_version: clazz.curriculum_version,
    curriculum_family: clazz.curriculum_family,
    country: clazz.country,
    jurisdiction: clazz.jurisdiction,
    semester: clazz.semester,
    quarter: clazz.quarter,
  })
}

/**
 * Resolve the context used for validation and Generate Module.
 *
 * Precedence:
 *   1. explicitly saved/edited syllabus scope;
 *   2. a single assigned class fills missing fields;
 *   3. multiple assigned classes fill a field only when every class agrees;
 *   4. conflicting or unavailable values stay unset.
 *
 * The returned object includes fallback values. Callers must persist only the
 * editor's explicit scope, never this resolved object, so class data does not
 * get copied onto the syllabus by accident.
 */
export function resolveSyllabusScope(explicitScope, classes = [], classIds = []) {
  const explicit = normalizeScope(explicitScope)
  const ids = Array.isArray(classIds) ? classIds : []
  const assigned = (Array.isArray(classes) ? classes : []).filter(
    (clazz) => clazz && ids.includes(clazz.id),
  )

  const fallback = {}
  if (assigned.length === 1) {
    const fromClass = scopeFromClass(assigned[0])
    for (const [key, value] of Object.entries(fromClass)) {
      if (!explicit[key]) fallback[key] = value
    }
  } else if (assigned.length > 1) {
    const perClass = assigned.map(scopeFromClass)
    for (const key of SYLLABUS_SCOPE_KEYS) {
      if (explicit[key]) continue
      const values = perClass.map((classScope) => classScope[key])
      // Every assigned class must supply the same value. A missing value on
      // one class is not agreement, and must not make the first class win.
      if (values.every(Boolean) && new Set(values).size === 1) {
        fallback[key] = values[0]
      }
    }
  }

  return { ...fallback, ...explicit }
}

/** A stable key for validation-panel staleness checks. */
export function scopeFingerprint(scope) {
  const clean = normalizeScope(scope)
  return JSON.stringify(
    Object.keys(clean)
      .sort()
      .map((key) => [key, clean[key]]),
  )
}
