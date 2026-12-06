import { SYLLABUS_SCOPE_FIELDS, normalizeScope } from '@/lib/syllabusScope'

// Shown on the page; everything else waits under "More details".
const PRIMARY = ['subject', 'education_level', 'grade_level', 'year_level', 'program', 'language']

const GROUP_LABELS = {
  identity: 'Codes',
  area: 'Strand and training',
  framework: 'Curriculum or framework',
  location: 'Institution and location',
  period: 'Term',
}

const GROUP_ORDER = ['identity', 'area', 'framework', 'location', 'period']

const INPUT = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500'

function Field({ field, value, onChange }) {
  if (field.options) {
    // Shown, never written: a saved alias (Filipino) displays as its option and
    // the stored value changes only when the teacher picks another one.
    const key = (value ?? '').trim().toLowerCase()
    const shown = field.options.find((option) => option.toLowerCase() === key) ?? field.aliases?.[key] ?? value ?? ''
    // Any other saved value (e.g. Taglish) stays selected so saving never erases
    // it; it cannot be picked again, and curriculum suggestions stay off.
    const legacy = shown && !field.options.includes(shown) ? shown : null
    return (
      <label className="block">
        <span className="text-sm font-medium text-slate-700">{field.label}</span>
        <select
          data-scope-field={field.key}
          value={shown}
          onChange={(event) => onChange(field.key, event.target.value)}
          className={INPUT}
        >
          <option value="">Not set</option>
          {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
          {legacy && <option value={legacy} disabled>{legacy} (not supported - choose English or Tagalog)</option>}
        </select>
      </label>
    )
  }
  return (
    <label className="block">
      <span className="text-sm font-medium text-slate-700">{field.label}</span>
      <input
        data-scope-field={field.key}
        value={value ?? ''}
        maxLength={field.max}
        onChange={(event) => onChange(field.key, event.target.value)}
        placeholder={field.placeholder}
        className={INPUT}
      />
    </label>
  )
}

/**
 * Syllabus information. Every field is free text and optional; no framework is
 * inferred from a subject, code, grade or institution.
 *
 * The component is controlled by raw editor state so typing spaces works. The
 * save path normalizes and caps the object before it reaches Firestore.
 */
export default function SyllabusScopeFields({ scope = {}, onChange }) {
  const update = (key, value) => onChange({ ...scope, [key]: value })
  const primary = PRIMARY.map((key) => SYLLABUS_SCOPE_FIELDS.find((field) => field.key === key))
  const more = SYLLABUS_SCOPE_FIELDS.filter((field) => !PRIMARY.includes(field.key))
  const filled = more.filter((field) => normalizeScope({ [field.key]: scope[field.key] })[field.key]).length

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {primary.map((field) => (
          <Field key={field.key} field={field} value={scope[field.key]} onChange={update} />
        ))}
      </div>
      <details className="rounded-lg border border-slate-200 px-3 py-2">
        <summary className="cursor-pointer select-none text-sm font-medium text-slate-600">
          More details{filled > 0 ? ` (${filled} filled in)` : ''}
        </summary>
        <div className="mt-3 space-y-3">
          {GROUP_ORDER.map((group) => {
            const fields = more.filter((field) => field.group === group)
            if (!fields.length) return null
            return (
              <fieldset key={group} className="space-y-2">
                <legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {GROUP_LABELS[group]}
                </legend>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {fields.map((field) => (
                    <Field key={field.key} field={field} value={scope[field.key]} onChange={update} />
                  ))}
                </div>
              </fieldset>
            )
          })}
        </div>
      </details>
    </div>
  )
}
