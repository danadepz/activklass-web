import { SYLLABUS_SCOPE_FIELDS, normalizeScope } from '@/lib/syllabusScope'

const GROUP_LABELS = {
  identity: 'Subject',
  level: 'Level',
  area: 'Program or area',
  framework: 'Curriculum or framework',
  location: 'Institution and location',
  period: 'Term',
}

const GROUP_ORDER = ['identity', 'level', 'area', 'framework', 'location', 'period']

/**
 * Optional syllabus context. Every field is free text and optional; no
 * framework is inferred from a subject, code, grade or institution.
 *
 * The component is controlled by raw editor state so typing spaces works. The
 * save path normalizes and caps the object before it reaches Firestore.
 */
export default function SyllabusScopeFields({ scope = {}, onChange }) {
  const supplied = Object.keys(normalizeScope(scope)).length
  const update = (key, value) => onChange({ ...scope, [key]: value })

  return (
    <details className="bg-white rounded-xl border border-slate-200 p-5">
      <summary className="cursor-pointer select-none">
        <span className="text-lg font-bold text-slate-800">Syllabus Context</span>
        <span className="ml-2 text-xs font-normal text-slate-500">
          Optional {supplied > 0 ? `- ${supplied} field${supplied === 1 ? '' : 's'} supplied` : ''}
        </span>
      </summary>
      <div className="mt-4 space-y-4">
        <p className="text-xs text-slate-500">
          Used by the advisory check and Generate Module. Leave a field blank when you
          do not want to supply it; explicit values here win. An assigned class can fill
          a blank field only when the value is unambiguous. No subject, grade, code or
          institution is used to guess a curriculum.
        </p>
        {GROUP_ORDER.map((group) => {
          const fields = SYLLABUS_SCOPE_FIELDS.filter((field) => field.group === group)
          if (!fields.length) return null
          return (
            <fieldset key={group} className="space-y-2">
              <legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {GROUP_LABELS[group]}
              </legend>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {fields.map((field) => (
                  <label key={field.key} className="block">
                    <span className="text-xs font-medium text-slate-600">{field.label}</span>
                    <input
                      data-scope-field={field.key}
                      value={scope[field.key] ?? ''}
                      maxLength={field.max}
                      onChange={(event) => update(field.key, event.target.value)}
                      placeholder={field.placeholder}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          )
        })}
      </div>
    </details>
  )
}
