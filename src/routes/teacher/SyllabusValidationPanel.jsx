/**
 * Advisory syllabus check for the existing editor.
 *
 * Phase 1 shows structure and duplicate findings. Phase 4 adds the Phase 3
 * semantic candidate report when verified references and an approved model are
 * available. This panel is deliberately a sibling of the form: it owns its own
 * request, state and errors, and never touches `save()`. A failed or unfinished
 * check leaves Save exactly as it was.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  treeFingerprint,
  validateSyllabusFull,
  validationFindings,
} from '@/lib/syllabusValidation'

const STATUS_TONES = {
  structural_issue: 'border-red-200 bg-red-50 text-red-800',
  duplicate: 'border-amber-200 bg-amber-50 text-amber-900',
  insufficient_reference: 'border-slate-200 bg-slate-50 text-slate-600',
  unavailable: 'border-slate-200 bg-slate-50 text-slate-600',
}

function Chip({ label, value, tone }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${tone}`}>
      {label}
      <span className="font-bold">{value}</span>
    </span>
  )
}

function scopeKey(scope) {
  const clean = scope && typeof scope === 'object' ? scope : {}
  return JSON.stringify(
    Object.keys(clean)
      .sort()
      .map((key) => [key, clean[key]]),
  )
}

function locatorText(locator) {
  if (!locator || typeof locator !== 'object') return ''
  const parts = []
  if (locator.page != null) parts.push(`p. ${locator.page}`)
  if (locator.line != null) parts.push(`line ${locator.line}`)
  if (locator.paragraph != null) parts.push(`paragraph ${locator.paragraph}`)
  if (locator.section) parts.push(locator.section)
  return parts.join(', ')
}

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '—'
}

/**
 * Candidate references are evidence for a teacher to inspect, not a grade.
 * The words "similarity" and "margin" are kept literal; no percentage or
 * correctness label is produced anywhere in this component.
 */
export function SemanticSummary({ semantic }) {
  if (!semantic) return null
  const status = semantic.status

  if (status === 'ok') {
    const objectives = (semantic.objectives ?? []).filter(
      (objective) => objective.semantic_status === 'candidates' && objective.candidates?.length,
    )

    return (
      <div className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3">
        <div>
          <h4 className="text-sm font-bold text-indigo-900">Curriculum candidates</h4>
          <p className="mt-0.5 text-xs text-indigo-800">
            Uncalibrated evidence from the shared semantic matcher. Raw cosine similarity is
            not a correctness probability, and no threshold has been applied. You decide
            whether a candidate is useful.
          </p>
        </div>
        {objectives.length === 0 ? (
          <p className="text-xs text-indigo-800">
            No objective received a candidate reference for this scope.
          </p>
        ) : (
          <ul className="space-y-2">
            {objectives.slice(0, 12).map((objective) => (
              <li key={`${objective.module_index}:${objective.topic_index}:${objective.objective_index}`} className="rounded-lg border border-indigo-100 bg-white p-2.5">
                <p className="text-xs font-semibold text-slate-800">{objective.text}</p>
                <ul className="mt-1.5 space-y-1">
                  {objective.candidates.map((candidate) => (
                    <li key={`${objective.objective_index}:${candidate.reference_id}:${candidate.version}`} className="text-xs text-slate-600">
                      <span className="font-semibold text-slate-700">
                        #{candidate.rank} {candidate.document_title || candidate.reference_id}
                      </span>
                      {candidate.issuing_authority && <span> · {candidate.issuing_authority}</span>}
                      {locatorText(candidate.source_locator) && (
                        <span> · {locatorText(candidate.source_locator)}</span>
                      )}
                      <span className="ml-1 text-slate-500">
                        Raw cosine {number(candidate.similarity)}
                      </span>
                      {candidate.rank === 1 && candidate.margin != null && (
                        <span className="ml-1 text-slate-500"> · margin {number(candidate.margin)}</span>
                      )}
                      {candidate.rank === 1 && candidate.tied_top && (
                        <span className="ml-1 font-medium text-amber-800"> · top two are tied</span>
                      )}
                      {candidate.original_text && (
                        <span className="block text-slate-500">“{candidate.original_text}”</span>
                      )}
                    </li>
                  ))}
                </ul>
                {objective.ambiguity?.status === 'not_assessed' && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Ambiguity was not assessed: no calibrated threshold exists.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {objectives.length > 12 && (
          <p className="text-xs text-indigo-800">
            Showing the first 12 objectives with candidates. {objectives.length - 12} more
            have candidates; narrow the syllabus or review them in the editor.
          </p>
        )}
      </div>
    )
  }

  if (status === 'no_verified_reference' || status === 'insufficient_reference') {
    return (
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        No verified curriculum reference is available for this scope. Semantic matching
        was not run; no similarity scores are being shown.
        {semantic.reason ? ` ${semantic.reason}` : ''}
      </p>
    )
  }

  if (status === 'model_unavailable') {
    return (
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        Semantic curriculum matching is not configured yet. No similarity scores were
        produced and no keyword fallback was substituted.
      </p>
    )
  }

  if (status === 'reference_load_failed' || status === 'semantic_unavailable') {
    return (
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        The curriculum reference check could not be completed. No similarity scores are
        being shown.
        {semantic.reason ? ` ${semantic.reason}` : ''}
      </p>
    )
  }

  return (
    <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
      The semantic check could not be completed. No similarity scores are being shown.
      {semantic.reason ? ` ${semantic.reason}` : ''}
    </p>
  )
}

/** The result summary, exported so its contract can be tested without a click. */
export function ValidationSummary({ report, semantic = null }) {
  if (!report) return null
  const counts = report.summary?.by_status ?? {}
  const findings = validationFindings(report)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Chip
          label="Structural"
          value={report.summary?.structural_issues ?? counts.structural_issue ?? 0}
          tone={STATUS_TONES.structural_issue}
        />
        <Chip
          label="Duplicates"
          value={counts.duplicate ?? 0}
          tone={STATUS_TONES.duplicate}
        />
        <Chip
          label="Not checked"
          value={counts.insufficient_reference ?? 0}
          tone={STATUS_TONES.insufficient_reference}
        />
      </div>

      {report.reference?.alignment_evaluated === false && !semantic && (
        <p className="text-xs text-slate-500">
          Curriculum alignment is not configured yet. This check covers structure and
          duplicate wording only - it does not confirm that an objective matches your
          curriculum.
        </p>
      )}

      {findings.length === 0 ? (
        <p className="text-sm text-emerald-700">
          No structural or duplicate problems were found.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {findings.slice(0, 12).map((finding) => (
            <li
              key={finding.id}
              className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                finding.severity === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              <span className="font-semibold">{finding.where}</span>
              <span className="mx-1">·</span>
              {finding.message}
            </li>
          ))}
          {findings.length > 12 && (
            <li className="text-xs text-slate-500">
              .and {findings.length - 12} more finding
              {findings.length - 12 === 1 ? '' : 's'}.
            </li>
          )}
        </ul>
      )}

      <SemanticSummary semantic={semantic} />
    </div>
  )
}

export default function SyllabusValidationPanel({ tree, scope = {}, autoCheck = false }) {
  const [report, setReport] = useState(null)
  const [semantic, setSemantic] = useState(null)
  const [checkedKey, setCheckedKey] = useState(null)
  const autoAttempted = useRef(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const currentKey = `${treeFingerprint(tree)}|${scopeKey(scope)}`
  const stale = !!report && checkedKey !== currentKey

  const runCheck = useCallback(async () => {
    const requestKey = `${treeFingerprint(tree)}|${scopeKey(scope)}`
    setBusy(true)
    setError(null)
    try {
      const result = await validateSyllabusFull({ tree, scope })
      if (!result.validation) throw new Error('The server returned no validation report.')
      setReport(result.validation)
      setSemantic(result.semantic)
      setCheckedKey(requestKey)
    } catch (err) {
      // Deliberately not a toast and deliberately not a block: this panel is
      // self-contained so a backend outage cannot become a save outage.
      setError(err?.message || 'The check could not be completed.')
      setReport(null)
      setSemantic(null)
      setCheckedKey(null)
    } finally {
      setBusy(false)
    }
  }, [tree, scope])

  // AI-generated and uploaded drafts are checked as soon as they enter the
  // editor. Typed syllabi keep the explicit button, but once a check exists,
  // edits and scope changes trigger one debounced re-check below.
  useEffect(() => {
    if (!autoCheck || autoAttempted.current) return
    autoAttempted.current = true
    void runCheck()
  }, [autoCheck, runCheck])

  useEffect(() => {
    if (!report || busy || checkedKey === currentKey) return
    const timer = setTimeout(() => {
      void runCheck()
    }, 700)
    return () => clearTimeout(timer)
  }, [report, busy, checkedKey, currentKey, runCheck])

  return (
    <section
      aria-label="Syllabus check"
      className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-slate-800">Syllabus Check</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Advisory only - you can always save. This checks structure, duplicate wording,
            and curriculum candidates when a verified reference and model are available.
          </p>
        </div>
        <button
          type="button"
          onClick={runCheck}
          disabled={busy}
          className="shrink-0 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50"
        >
          {busy ? 'Checking...' : report ? 'Check Again' : 'Check Syllabus'}
        </button>
      </div>

      {error && (
        <p role="status" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          Could not run the check: {error} You can still edit and save the syllabus.
        </p>
      )}

      {stale && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          The draft changed since the last check. Run it again to see current results.
        </p>
      )}

      {report && !stale && <ValidationSummary report={report} semantic={semantic} />}
    </section>
  )
}
