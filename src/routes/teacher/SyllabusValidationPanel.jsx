/**
 * Advisory syllabus check for the existing editor.
 *
 * Shows structure and duplicate findings, plus a small curriculum status. Curriculum
 * suggestions appear only from verified (never synthetic) references, collapsed. This panel is deliberately a sibling of the form: it owns its own
 * request, state and errors, and never touches `save()`. A failed or unfinished
 * check leaves Save exactly as it was.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  treeFingerprint,
  validateSyllabusFull,
  validationFindings,
} from '@/lib/syllabusValidation'
import {
  CONFIRMED,
  REJECTED,
  curriculumDecisionChange,
  decisionFor,
} from '@/lib/topicCurriculum'
import { topicsLinked } from '@/lib/topicRelations'

function scopeKey(scope) {
  const clean = scope && typeof scope === 'object' ? scope : {}
  return JSON.stringify(
    Object.keys(clean)
      .sort()
      .map((key) => [key, clean[key]]),
  )
}

/**
 * A reference from the synthetic test corpus is never a curriculum match a
 * teacher should see. shortcut: recognised by the synthetic corpus's own
 * labels (tests/synthetic_curriculum.py in the backend); a server-side
 * provenance flag would replace this once real references are ingested.
 */
const SYNTHETIC = /synthetic/i
function isTestReference(candidate) {
  return SYNTHETIC.test(candidate?.document_title ?? '') || SYNTHETIC.test(candidate?.issuing_authority ?? '')
}

function topicRefs(tree, objective) {
  return tree?.modules?.[objective.module_index]?.topics?.[objective.topic_index]?.curriculum_refs ?? []
}

function DecisionControls({ decision, onDecide }) {
  const button = 'rounded border px-2 py-0.5 text-[11px] font-semibold transition disabled:opacity-50'
  if (decision === CONFIRMED || decision === REJECTED) {
    return (
      <span className="ml-1 inline-flex items-center gap-1">
        <span className={decision === CONFIRMED ? 'font-semibold text-emerald-700' : 'font-semibold text-slate-500'}>
          {decision === CONFIRMED ? 'Confirmed by you' : 'Rejected by you'}
        </span>
        <button type="button" className={`${button} border-slate-200 text-slate-600 hover:bg-slate-50`} onClick={() => onDecide(null)}>
          Undo
        </button>
      </span>
    )
  }
  return (
    <span className="ml-1 inline-flex items-center gap-1">
      <button type="button" className={`${button} border-emerald-200 text-emerald-700 hover:bg-emerald-50`} onClick={() => onDecide(CONFIRMED)}>
        Confirm
      </button>
      <button type="button" className={`${button} border-slate-200 text-slate-600 hover:bg-slate-50`} onClick={() => onDecide(REJECTED)}>
        Reject
      </button>
    </span>
  )
}

function Status({ children }) {
  return <p className="text-xs text-slate-500">{children}</p>
}

const NO_REFERENCES = 'Curriculum suggestions: no verified curriculum references are available for this subject and level yet.'

/**
 * The teacher-facing face of curriculum matching. Matching runs on the server
 * as before; the editor shows only what a teacher can act on: one suggestion
 * per objective from VERIFIED references, inside an optional, collapsed
 * review. No ranks, scores, model names or synthetic references are shown;
 * when nothing verified is available, one small status line is all there is.
 */
export function SemanticSummary({ semantic, tree = null, onCurriculumChange = null }) {
  if (!semantic) return null
  const status = semantic.status

  if (status === 'ok') {
    const suggestions = (semantic.objectives ?? [])
      .map((objective) => ({
        objective,
        candidate: (objective.candidates ?? []).find((candidate) => !isTestReference(candidate)),
      }))
      .filter(({ objective, candidate }) => objective.semantic_status === 'candidates' && candidate)

    if (suggestions.length === 0) return <Status>{NO_REFERENCES}</Status>

    return (
      <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-700">
          Curriculum suggestions for {suggestions.length} objective{suggestions.length === 1 ? '' : 's'} (optional)
        </summary>
        <p className="mt-1.5">
          {onCurriculumChange
            ? 'Confirm a suggestion to link it to its sub-module for quizzes and scaffolds. Nothing is linked until you confirm.'
            : 'Suggestions from verified curriculum references.'}
        </p>
        <ul className="mt-2 space-y-2">
          {suggestions.map(({ objective, candidate }) => (
            <li key={`${objective.module_index}:${objective.topic_index}:${objective.objective_index}`} className="rounded border border-slate-200 bg-white px-2.5 py-2">
              <p className="font-semibold text-slate-800">{objective.text}</p>
              <p className="mt-1">
                {candidate.original_text && <span className="text-slate-700">“{candidate.original_text}”</span>}
                {candidate.document_title && <span className="text-slate-500"> · {candidate.document_title}</span>}
                {onCurriculumChange && (
                  <DecisionControls
                    decision={decisionFor(topicRefs(tree, objective), objective.text, candidate.reference_id)}
                    onDecide={(decision) => onCurriculumChange(
                      objective.module_index,
                      objective.topic_index,
                      curriculumDecisionChange({ objective: objective.text, candidate, decision, semantic }),
                    )}
                  />
                )}
              </p>
            </li>
          ))}
        </ul>
      </details>
    )
  }

  if (status === 'language_not_supported') {
    return <Status>Curriculum suggestions are off until Language of Instruction is set to English or Tagalog. You can still edit and save the syllabus.</Status>
  }

  if (status === 'no_verified_reference' || status === 'insufficient_reference') {
    return <Status>{NO_REFERENCES}</Status>
  }

  return <Status>Curriculum suggestions are unavailable right now. You can still edit and save the syllabus.</Status>
}

const position = (item) => ({ moduleIndex: item.module_index, topicIndex: item.topic_index })
const pairKey = (a, b) => [`${a.module_index}:${a.topic_index}`, `${b.module_index}:${b.topic_index}`].sort().join('|')

function topicName(tree, item) {
  return tree?.modules?.[item.module_index]?.topics?.[item.topic_index]?.title || item.title || 'Untitled sub-module'
}

function LinkControls({ linked, onLink, onDismiss }) {
  const button = 'rounded border px-2 py-0.5 text-[11px] font-semibold transition'
  if (linked) {
    return (
      <span className="ml-1 inline-flex items-center gap-1">
        <span className="font-semibold text-emerald-700">Linked by you</span>
        <button type="button" className={`${button} border-slate-200 text-slate-600 hover:bg-slate-50`} onClick={() => onLink(false)}>Undo</button>
      </span>
    )
  }
  return (
    <span className="ml-1 inline-flex flex-wrap items-center gap-1">
      <button type="button" className={`${button} border-emerald-200 text-emerald-700 hover:bg-emerald-50`} onClick={() => onLink(true)}>Confirm</button>
      <button type="button" className={`${button} border-slate-200 text-slate-600 hover:bg-slate-50`} onClick={onDismiss}>Dismiss</button>
    </span>
  )
}

/**
 * Suggestions from comparing the syllabus with itself: an objective that may
 * fit another sub-module, and sub-modules in different modules that look
 * related. Collapsed and optional. Confirm only LINKS two sub-modules (used as
 * prerequisite context for scaffolds); nothing is moved. Dismiss hides a
 * suggestion for this session and stores nothing. No scores or model names.
 */
export function InternalSummary({ internal, tree = null, onTopicLinkChange = null }) {
  const [dismissed, setDismissed] = useState(() => new Set())
  if (internal?.status !== 'ok') return null
  const hide = (key) => setDismissed((d) => new Set(d).add(key))
  const linked = (a, b) => topicsLinked(tree?.modules, position(a), position(b))
  const link = (a, b, objective = null) => (on) => onTopicLinkChange?.(position(a), position(b), on, objective)

  const placements = (internal.placements ?? []).filter((p) => p.alternative_ranks_higher && p.alternative
    && !dismissed.has(`p:${p.module_index}:${p.topic_index}:${p.objective_index}`))
  const seen = new Set()
  const related = []
  for (const topic of internal.related ?? []) {
    const other = topic.related?.[0]
    if (!other) continue
    const key = pairKey(topic, other)
    if (seen.has(key) || dismissed.has(`r:${key}`)) continue
    seen.add(key)
    related.push({ topic, other, key })
  }
  if (!placements.length && !related.length) return null
  const actions = Boolean(onTopicLinkChange)
  const box = 'rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600'
  const row = 'rounded border border-slate-200 bg-white px-2.5 py-2'

  return (
    <div className="space-y-2">
      {placements.length > 0 && (
        <details className={box}>
          <summary className="cursor-pointer font-medium text-slate-700">
            Objective placement: {placements.length} to review (optional)
          </summary>
          <p className="mt-1.5">These objectives read closer to another sub-module. Nothing is moved; edit the syllabus yourself if you agree.{actions ? ' Confirm links the two sub-modules for scaffolds.' : ''}</p>
          <ul className="mt-2 space-y-2">
            {placements.map((p) => (
              <li key={`${p.module_index}:${p.topic_index}:${p.objective_index}`} className={row}>
                <p className="font-semibold text-slate-800">{p.text}</p>
                <p className="mt-1">
                  In <span className="text-slate-700">{topicName(tree, p)}</span>; may also fit <span className="text-slate-700">{topicName(tree, p.alternative)}</span>.
                  {actions && <LinkControls linked={linked(p, p.alternative)} onLink={link(p, p.alternative, p.text)} onDismiss={() => hide(`p:${p.module_index}:${p.topic_index}:${p.objective_index}`)} />}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
      {related.length > 0 && (
        <details className={box}>
          <summary className="cursor-pointer font-medium text-slate-700">
            Related topics: {related.length} to review (optional)
          </summary>
          <p className="mt-1.5">Sub-modules in different modules that look related.{actions ? ' Confirm links them, so a scaffold on one can draw on the other. Nothing is linked until you confirm.' : ''}</p>
          <ul className="mt-2 space-y-2">
            {related.map(({ topic, other, key }) => (
              <li key={key} className={row}>
                <span className="font-semibold text-slate-800">{topicName(tree, topic)}</span>
                <span className="mx-1 text-slate-500">and</span>
                <span className="font-semibold text-slate-800">{topicName(tree, other)}</span>
                {actions && <LinkControls linked={linked(topic, other)} onLink={link(topic, other)} onDismiss={() => hide(`r:${key}`)} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

/** The result summary, exported so its contract can be tested without a click. */
export function ValidationSummary({ report, semantic = null, internal = null, tree = null, onCurriculumChange = null, onTopicLinkChange = null }) {
  if (!report) return null
  const findings = validationFindings(report)

  return (
    <div className="space-y-2">
      {findings.length === 0 ? (
        <p className="text-xs text-emerald-700">
          No structure problems or repeated wording found.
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
              ...and {findings.length - 12} more finding
              {findings.length - 12 === 1 ? '' : 's'}.
            </li>
          )}
        </ul>
      )}

      <SemanticSummary semantic={semantic} tree={tree} onCurriculumChange={onCurriculumChange} />
      <InternalSummary internal={internal} tree={tree} onTopicLinkChange={onTopicLinkChange} />
    </div>
  )
}

export default function SyllabusValidationPanel({ tree, scope = {}, autoCheck = false, onCurriculumChange = null, onTopicLinkChange = null }) {
  const [report, setReport] = useState(null)
  const [semantic, setSemantic] = useState(null)
  const [internal, setInternal] = useState(null)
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
      setInternal(result.internal ?? null)
      setCheckedKey(requestKey)
    } catch (err) {
      // Deliberately not a toast and deliberately not a block: this panel is
      // self-contained so a backend outage cannot become a save outage.
      setError(err?.message || 'The check could not be completed.')
      setReport(null)
      setSemantic(null)
      setInternal(null)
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
      className="rounded-xl border border-slate-200 bg-white px-4 py-3 space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-700">
          <span className="font-semibold">Syllabus Check</span>
          <span className="ml-2 text-xs text-slate-500">Advisory only - you can always save.</span>
        </p>
        <button
          type="button"
          onClick={runCheck}
          disabled={busy}
          className="shrink-0 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50"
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
        <p role="status" className="text-xs text-amber-800">
          The syllabus changed since the last check.
        </p>
      )}

      {report && !stale && <ValidationSummary report={report} semantic={semantic} internal={internal} tree={tree} onCurriculumChange={onCurriculumChange} onTopicLinkChange={onTopicLinkChange} />}
    </section>
  )
}
