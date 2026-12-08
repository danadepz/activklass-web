import { ink, heading } from '@/theme'
import { Edit, Trash } from '@/components/icons'
import { isSafeLink } from '@/lib/attachments'
import { SYLLABUS_SCOPE_FIELDS, normalizeScope } from '@/lib/syllabusScope'
import { isDraftSyllabus } from '@/lib/syllabusStatus'

const SOURCE_LABEL = {
  ai_generated: 'Generated with AI',
  uploaded: 'Uploaded from a file',
  manual: 'Added manually',
}

const RESOURCE_ICON = { link: '🔗', rich_text: '✍️', file: '📄' }

function objectivesOf(topic) {
  return (topic.learning_objectives ?? topic.objectives ?? []).filter((o) => typeof o === 'string' && o.trim())
}

function Material({ resource }) {
  const icon = RESOURCE_ICON[resource.resource_type] ?? RESOURCE_ICON.file
  const title = resource.title || 'Untitled material'
  if (resource.resource_type === 'rich_text') {
    return (
      <li className="rounded border border-slate-150 bg-white px-2.5 py-1.5 text-xs">
        <details>
          <summary className="cursor-pointer font-semibold text-slate-700">
            <span className="mr-1.5">{icon}</span>{title}
          </summary>
          <p className="mt-1 whitespace-pre-wrap text-slate-600">{resource.content_markdown}</p>
        </details>
      </li>
    )
  }
  return (
    <li className="rounded border border-slate-150 bg-white px-2.5 py-1.5 text-xs">
      <span className="mr-1.5">{icon}</span>
      {/* Only an http(s) address becomes a link -- the same rule the editor
          applies when a material is added. */}
      {isSafeLink(resource.url) ? (
        <a href={resource.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-700 hover:underline">
          {title}
        </a>
      ) : (
        <span className="font-semibold text-slate-700">{title}</span>
      )}
    </li>
  )
}

/**
 * A syllabus, read-only (owner request 2026-12-07): the teacher looks first
 * and decides to edit from here. Opened from a card's View button; Edit and
 * Delete do what the card's own buttons do.
 */
export default function SyllabusView({ syllabus, classes = [], onBack, onEdit, onDelete, deleting = false }) {
  const draft = isDraftSyllabus(syllabus)
  const modules = syllabus.modules ?? []
  const topicCount = modules.reduce((sum, m) => sum + (m.topics?.length ?? 0), 0)
  const assigned = classes.filter((c) => c.syllabus_id === syllabus.id)
  const scope = normalizeScope(syllabus.scope)
  const details = SYLLABUS_SCOPE_FIELDS.filter((f) => scope[f.key]).map((f) => ({ label: f.label, value: scope[f.key] }))

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-12">
      <button onClick={onBack} className="text-indigo-600 font-bold hover:underline flex items-center gap-1">
        ← Back to Syllabus List
      </button>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[clamp(22px,3vw,28px)]" style={{ ...heading, color: ink }}>{syllabus.title}</h2>
              {draft && (
                <span className="text-xs font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">Draft</span>
              )}
            </div>
            {syllabus.description && <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap">{syllabus.description}</p>}
            <p className="text-xs text-slate-400 mt-2">
              {SOURCE_LABEL[syllabus.source] ?? SOURCE_LABEL.manual} · {modules.length} Modules · {topicCount} Sub-modules
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={onDelete}
              disabled={deleting}
              className="flex items-center gap-1 px-3 py-2 border border-red-200 text-red-600 rounded-lg hover:bg-red-50 font-medium text-sm disabled:opacity-40"
            >
              <Trash className="h-4 w-4" /> Delete
            </button>
            <button
              onClick={onEdit}
              className="flex items-center gap-1 px-4 py-2 rounded-lg font-medium text-sm transition hover:brightness-110"
              style={{ background: '#0E2A5C', color: '#FAFAF6', border: 'none', cursor: 'pointer' }}
            >
              <Edit className="h-4 w-4" /> Edit
            </button>
          </div>
        </div>

        {details.length > 0 && (
          <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 text-sm">
            {details.map((d) => (
              <div key={d.label}>
                <dt className="text-xs text-slate-400">{d.label}</dt>
                <dd className="text-slate-700">{d.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mt-4 pt-4 border-t border-slate-100">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Applied to</h3>
          {draft ? (
            <p className="text-sm text-slate-500">A draft is not shown to any class. Edit it and save it as a syllabus to apply it.</p>
          ) : assigned.length === 0 ? (
            <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-100">Not assigned</span>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {assigned.map((c) => (
                <span key={c.id} className="text-xs font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                  {c.section}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {modules.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          This syllabus has no modules yet.
        </div>
      ) : (
        modules.map((module, mIdx) => (
          <section key={module.id ?? mIdx} className="bg-white rounded-xl border border-slate-200 p-5">
            <div className="flex items-start gap-2">
              <span className="rounded-lg bg-indigo-100 text-indigo-700 text-xs font-bold px-2 py-1">M{mIdx + 1}</span>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-slate-800">{module.title || `Module ${mIdx + 1}`}</h3>
                  {/* The per-module switch in the editor. Not called "Draft"
                      here: that word now means the whole syllabus. */}
                  {module.published === false && (
                    <span className="text-[11px] font-semibold text-slate-500 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">Hidden from students</span>
                  )}
                </div>
                {module.description && <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap">{module.description}</p>}
              </div>
            </div>

            {(module.topics ?? []).length > 0 && (
              <ol className="mt-3 space-y-3 pl-9">
                {module.topics.map((topic, tIdx) => {
                  const objectives = objectivesOf(topic)
                  const resources = topic.resources ?? []
                  return (
                    <li key={topic.id ?? tIdx} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-400">{mIdx + 1}.{tIdx + 1}</span>
                        <span className="font-semibold text-sm text-slate-800">{topic.title || `Sub-module ${tIdx + 1}`}</span>
                        {topic.melc_code && (
                          <span className="font-mono text-[11px] text-slate-600 bg-white px-1.5 py-0.5 rounded border border-slate-200">{topic.melc_code}</span>
                        )}
                      </div>
                      {objectives.length > 0 && (
                        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
                          {objectives.map((o, i) => <li key={i}>{o}</li>)}
                        </ul>
                      )}
                      {resources.length > 0 && (
                        <ul className="mt-2 space-y-1.5">
                          {resources.map((r, i) => <Material key={r.id ?? i} resource={r} />)}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
        ))
      )}
    </div>
  )
}
