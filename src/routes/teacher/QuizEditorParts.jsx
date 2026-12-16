/**
 * Presentation for the quiz editor (2026-12-12, quiz management redesign),
 * built to the owner-approved prototype: the navy header, the section nav,
 * numbered section cards, switches and steppers, the Bloom's panel, the
 * question rows and the side panel. No data of its own; every value and
 * every check comes from BuilderForm and lib/quizEditorChecks.js.
 */
import { Link } from 'react-router-dom'
import { BLOOMS_LEVELS } from '@/components/BloomsBreakdown'
import { bloomCounts } from '@/lib/quizEditorChecks'
import { navy, ink, gold, goldDeep, green, red, sansFamily as sans } from '@/theme'

/* The prototype's own greys, kept literal so the build matches it. */
const MUTED = '#4E5D78'
const SOFT = '#3A4A6B'
const LINE = '#E3E6EE'
const FIELD_LINE = '#D5DAE5'
const TINT = '#EEF1F7'
const PAPER = '#FAFAF6'

/* Light to dark as the level rises: the same ramp as the Generate dialog. */
const LEVELS = BLOOMS_LEVELS.map((b) => ({
  ...b,
  color: { remember: '#C9D6EC', understand: '#9AB2DA', apply: '#6A8DC4', analyze: '#3F68A8', evaluate: '#1E4A8A', create: navy }[b.key],
  fg: b.level >= 3 ? '#FFFFFF' : navy,
}))

const card = { background: '#FFFFFF', border: `1px solid ${LINE}`, borderRadius: 16 }
/**
 * The navy band at the top of the editor: breadcrumb, status, title, the
 * counts and the actions. `rowClassName` is the class of the row holding the
 * title and the actions (the published view keeps the one its tests read).
 */
export function EditorHeader({ title, status, note, noteTone = 'calm', meta, actions, footer, rowClassName = 'mt-3.5 flex flex-wrap items-end justify-between gap-5' }) {
  return (
    <header style={{ background: navy, color: '#FFFFFF', borderRadius: 18, padding: '22px 28px 50px', marginTop: 4 }}>
      <nav aria-label="Breadcrumb" className="flex items-center gap-2" style={{ fontSize: 13, color: '#B9C5DC' }}>
        <Link to="/teacher/quizzes" style={{ color: '#B9C5DC', textDecoration: 'none' }}>Quizzes</Link>
        <span aria-hidden="true">/</span>
        <span className="truncate" style={{ color: '#FFFFFF' }}>{title}</span>
      </nav>
      <div className={rowClassName}>
        <div style={{ minWidth: 0, flex: '999 1 520px' }}>
          <div className="flex flex-wrap items-center gap-2">
            <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', background: gold, color: ink, padding: '4px 10px', borderRadius: 999 }}>{status}</span>
            {note && <span style={{ fontSize: 12.5, color: noteTone === 'warn' ? gold : '#B9C5DC', fontWeight: noteTone === 'warn' ? 700 : 500 }}>{note}</span>}
          </div>
          <h1 style={{ margin: '10px 0 0', fontSize: 32, lineHeight: 1.15, fontWeight: 800, letterSpacing: '-0.01em', color: '#FFFFFF', overflowWrap: 'anywhere' }}>{title}</h1>
          {meta}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
      {footer}
    </header>
  )
}

/** "12 Questions · 40 Points · 2 Classes · Mathematics 10 · Module 2.1" */
export function HeaderStats({ stats, context }) {
  return (
    <div className="flex flex-wrap" style={{ gap: '6px 18px', marginTop: 12, fontSize: 13.5, color: '#DCE3F0' }}>
      {stats.map((s) => (
        <span key={s.label}><strong style={{ color: gold }}>{s.value}</strong> {s.label}</span>
      ))}
      {context && <span>{context}</span>}
    </div>
  )
}

/** Jump links to each section, lifted over the header's bottom edge. */
export function EditorNav({ sections, active, onPick }) {
  const go = (id) => {
    onPick?.(id)
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return (
    <nav aria-label="Quiz editor sections" className="relative flex flex-wrap gap-1.5" style={{ ...card, borderRadius: 14, padding: 6, margin: '-26px 0 22px', boxShadow: '0 6px 20px rgba(14,42,92,0.08)' }}>
      {sections.map((s) => {
        const on = active === s.id
        return (
          <button
            key={s.id}
            type="button"
            onClick={() => go(s.id)}
            aria-current={on ? 'true' : undefined}
            className="inline-flex items-center gap-2 transition hover:bg-slate-50"
            style={{ fontFamily: sans, padding: '10px 14px', borderRadius: 9, border: 0, fontSize: 13.5, fontWeight: on ? 700 : 600, background: on ? TINT : 'transparent', color: on ? navy : SOFT, cursor: 'pointer' }}
          >
            {s.step} · {s.label}
            {s.warn && <span title="Needs a look" style={{ width: 7, height: 7, borderRadius: 99, background: gold }}><span className="sr-only">(needs a look)</span></span>}
          </button>
        )
      })}
    </nav>
  )
}

/** One numbered block: "01  Details / What students see at the top of the quiz." */
export function EditorSection({ id, step, title, hint, extra, children }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-4" style={{ ...card, padding: 24 }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-baseline" style={{ gap: 14 }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: goldDeep }}>{String(step).padStart(2, '0')}</span>
          <div>
            <h2 id={`${id}-title`} style={{ margin: 0, fontSize: 18, fontWeight: 800, color: ink }}>{title}</h2>
            {hint && <p style={{ margin: '4px 0 0', fontSize: 13.5, color: MUTED }}>{hint}</p>}
          </div>
        </div>
        {extra}
      </div>
      <div style={{ marginTop: 18 }}>{children}</div>
    </section>
  )
}

/** An on/off switch. */
export function Switch({ on, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="disabled:cursor-not-allowed disabled:opacity-50"
      style={{ flex: 'none', width: 48, height: 28, borderRadius: 999, border: 0, padding: 3, cursor: 'pointer', display: 'flex', background: on ? navy : '#C9D0DE', justifyContent: on ? 'flex-end' : 'flex-start' }}
    >
      <span style={{ width: 22, height: 22, borderRadius: 999, background: '#FFFFFF', boxShadow: '0 1px 3px rgba(0,0,0,0.25)' }} />
    </button>
  )
}

/** A labelled row with a switch at its right: "Shuffle Questions". */
export function SwitchRow({ label, hint, on, onChange, boxed = false, children }) {
  return (
    <div style={boxed ? { padding: '12px 14px', borderRadius: 12, background: PAPER, border: '1px solid #EEF0F4' } : { padding: '14px 0', borderBottom: '1px solid #EEF0F4' }}>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: ink }}>{label}</div>
          {hint && <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>{hint}</div>}
        </div>
        <Switch on={on} onChange={onChange} label={label} />
      </div>
      {children}
    </div>
  )
}

/** "− 1 Attempt +" */
export function Stepper({ label, onDec, onInc, decLabel, incLabel, disabled = false }) {
  const btn = { width: 44, height: 44, border: 0, background: '#FFFFFF', fontSize: 20, cursor: disabled ? 'not-allowed' : 'pointer', color: navy }
  return (
    <div className="flex items-center overflow-hidden" style={{ border: `1px solid ${FIELD_LINE}`, borderRadius: 12, opacity: disabled ? 0.45 : 1 }}>
      <button type="button" onClick={onDec} disabled={disabled} aria-label={decLabel} style={btn}>−</button>
      <div aria-live="polite" style={{ minWidth: 110, textAlign: 'center', fontSize: 14, fontWeight: 700, color: ink }}>{label}</div>
      <button type="button" onClick={onInc} disabled={disabled} aria-label={incLabel} style={btn}>+</button>
    </div>
  )
}

/** Two choices side by side: "Everyone in These Classes | Specific Students Only". */
export function Segmented({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap" style={{ background: TINT, borderRadius: 11, padding: 4, gap: 4 }}>
      {options.map((o) => {
        const on = value === o.value
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            style={{ minHeight: 40, padding: '0 16px', border: 0, borderRadius: 8, fontWeight: 700, fontSize: 13.5, fontFamily: sans, cursor: 'pointer', background: on ? navy : 'transparent', color: on ? '#FFFFFF' : SOFT }}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** A class to tick, as a card: section, subject and roster size, Grade Config state. */
export function ClassCard({ section, subject, count, note, noteOk, on, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className="flex flex-col text-left"
      style={{ borderRadius: 12, padding: 14, cursor: 'pointer', border: `2px solid ${on ? navy : LINE}`, background: on ? '#F3F6FC' : '#FFFFFF', gap: 6, minHeight: 96, fontFamily: sans }}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <strong style={{ fontSize: 14.5, color: ink }}>{section}</strong>
        <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: 6, background: on ? navy : FIELD_LINE, color: '#FFFFFF', fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✓</span>
      </span>
      <span style={{ fontSize: 12.5, color: MUTED }}>{subject ? `${subject} · ` : ''}{count} {count === 1 ? 'student' : 'students'}</span>
      {note && <span style={{ fontSize: 12, fontWeight: 700, color: noteOk ? '#166534' : '#A85410' }}>{note}</span>}
    </button>
  )
}

/** A choice as a tile: the Results release options. */
export function OptionTile({ label, hint, on, onPick }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={on}
      className="flex flex-col text-left"
      style={{ padding: 14, borderRadius: 12, cursor: 'pointer', border: `2px solid ${on ? navy : LINE}`, background: on ? '#F3F6FC' : '#FFFFFF', minHeight: 92, gap: 4, fontFamily: sans }}
    >
      <strong style={{ fontSize: 13.5, color: ink }}>{label}</strong>
      <span style={{ fontSize: 12, color: MUTED, lineHeight: 1.4 }}>{hint}</span>
    </button>
  )
}

/** A question's level: "L3 · Applying", or Untagged. */
export function BloomChip({ level }) {
  const found = LEVELS.find((b) => b.key === level)
  if (!found) {
    return <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 6, color: MUTED, border: `1px dashed ${FIELD_LINE}` }}>Untagged</span>
  }
  return <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 6, background: found.color, color: found.fg }}>L{found.level} · {found.label}</span>
}

/**
 * Thinking Levels (Bloom's Taxonomy): the spread of the questions, and a tile
 * per level that filters the list below to that level.
 */
export function BloomMix({ questions, filter, onFilter }) {
  const { counts, total, tagged } = bloomCounts(questions)
  const allTagged = total > 0 && tagged === total
  return (
    <div style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: 16, background: PAPER }}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <div style={{ fontSize: 14, fontWeight: 800, color: ink }}>Thinking Levels (Bloom&apos;s Taxonomy)</div>
          <div style={{ fontSize: 12.5, color: MUTED, marginTop: 2 }}>How the questions spread from recall to original work. Pick a level to see its questions.</div>
        </div>
        <span style={{ fontSize: 12.5, fontWeight: 800, color: allTagged ? '#166534' : goldDeep }}>{tagged} of {total} Tagged</span>
      </div>
      <div aria-hidden="true" className="flex overflow-hidden" style={{ height: 12, borderRadius: 999, marginTop: 14, background: TINT }}>
        {LEVELS.filter((l) => counts[l.key] > 0).map((l) => (
          <div key={l.key} style={{ height: 12, width: `${(counts[l.key] / Math.max(total, 1)) * 100}%`, background: l.color }} />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6" style={{ marginTop: 12 }}>
        {LEVELS.map((l) => {
          const on = filter === l.key
          return (
            <button
              key={l.key}
              type="button"
              onClick={() => onFilter(on ? null : l.key)}
              aria-pressed={on}
              className="text-left"
              style={{ padding: 10, borderRadius: 10, cursor: 'pointer', border: `2px solid ${on ? navy : LINE}`, background: on ? '#F3F6FC' : '#FFFFFF', opacity: counts[l.key] === 0 ? 0.55 : 1, fontFamily: sans }}
            >
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: l.color }} />
                <span style={{ fontSize: 11, fontWeight: 800, color: MUTED }}>Level {l.level}</span>
              </span>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: ink, marginTop: 4 }}>{l.label}</span>
              <span style={{ display: 'block', fontSize: 20, fontWeight: 800, color: navy, marginTop: 2 }}>{counts[l.key]}</span>
            </button>
          )
        })}
      </div>
      {total > 0 && counts.create === 0 && (
        <p style={{ margin: '12px 0 0', fontSize: 12.5, color: '#6B5200' }}>No Creating question yet. Creating needs an essay question.</p>
      )}
      {total > tagged && (
        <p style={{ margin: '6px 0 0', fontSize: 12.5, color: MUTED }}>
          {total - tagged} {total - tagged === 1 ? 'question has' : 'questions have'} no level yet. Open a question to tag it.
        </p>
      )}
    </div>
  )
}

/**
 * One question, folded to a line: number, type, level, what it assesses,
 * its text and points. Pressing it opens the full editor below it.
 */
export function QuestionRow({ n, type, level, objective, flagged, text, points, open, onToggle, children }) {
  return (
    <div style={{ border: `1px solid ${open ? navy : LINE}`, borderRadius: 12, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-start text-left transition hover:bg-slate-50"
        style={{ gap: 14, padding: '14px 16px', border: 0, background: '#FFFFFF', cursor: 'pointer', fontFamily: sans }}
      >
        <span style={{ flex: 'none', width: 30, height: 30, borderRadius: 8, background: navy, color: gold, fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{n}</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="flex flex-wrap items-center gap-2">
            <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: SOFT, background: TINT, padding: '3px 8px', borderRadius: 6 }}>{type}</span>
            <BloomChip level={level} />
            {flagged && <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 6, background: 'rgba(245,197,24,0.2)', color: '#6B5200' }}>Check Objective</span>}
            {objective && <span style={{ fontSize: 12, color: MUTED }}>Assesses: {objective}</span>}
          </span>
          <span style={{ display: 'block', fontSize: 14.5, marginTop: 6, lineHeight: 1.45, color: text ? ink : MUTED }}>{text || 'No question text yet.'}</span>
        </span>
        <span className="flex flex-col items-end gap-1.5" style={{ flex: 'none' }}>
          <span style={{ fontSize: 13, fontWeight: 800, color: navy, background: '#FFF6D1', padding: '5px 10px', borderRadius: 999, whiteSpace: 'nowrap' }}>{points}</span>
          <span style={{ fontSize: 12, fontWeight: 700, color: navy }}>{open ? 'Done' : 'Edit'}</span>
        </span>
      </button>
      {open && <div style={{ borderTop: `1px solid ${LINE}`, padding: '0 14px 14px', background: PAPER }}>{children}</div>}
    </div>
  )
}

/** What a Student Sees: the quiz card as it shows on the student's screen. */
export function StudentView({ title, context, due, rules, note }) {
  return (
    <div style={{ background: '#061840', color: '#FFFFFF', borderRadius: 16, padding: 22 }}>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: gold }}>What a Student Sees</div>
      <div style={{ marginTop: 14, background: '#FFFFFF', color: ink, borderRadius: 12, padding: 16 }}>
        <div style={{ fontSize: 15, fontWeight: 800, overflowWrap: 'anywhere' }}>{title}</div>
        {context && <div style={{ fontSize: 12.5, color: MUTED, marginTop: 4 }}>{context}</div>}
        <div className="flex flex-wrap gap-2" style={{ marginTop: 12 }}>
          <span style={{ fontSize: 12, fontWeight: 700, background: '#FFF6D1', color: '#6B5200', padding: '4px 9px', borderRadius: 999 }}>{due}</span>
          <span style={{ fontSize: 12, fontWeight: 700, background: TINT, color: navy, padding: '4px 9px', borderRadius: 999 }}>{rules}</span>
        </div>
        <div aria-hidden="true" style={{ marginTop: 14, minHeight: 40, borderRadius: 10, background: navy, color: '#FFFFFF', fontWeight: 800, fontSize: 13.5, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Start Quiz</div>
      </div>
      {note && <p style={{ margin: '12px 0 0', fontSize: 12.5, color: '#B9C5DC', lineHeight: 1.5 }}>{note}</p>}
    </div>
  )
}

/** Ready to Publish? -- the checks Publish makes, ticked off. */
export function PublishChecklist({ items, linkFor }) {
  const done = items.filter((i) => i.ok).length
  return (
    <div style={{ ...card, padding: 20 }}>
      <div className="flex items-center justify-between">
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: ink }}>Ready to Publish?</h3>
        <span style={{ fontSize: 12, fontWeight: 800, color: done === items.length ? '#166534' : goldDeep }}>{done} of {items.length}</span>
      </div>
      <div aria-hidden="true" style={{ height: 6, background: TINT, borderRadius: 999, marginTop: 12 }}>
        <div style={{ width: `${(done / Math.max(items.length, 1)) * 100}%`, height: 6, background: green, borderRadius: 999 }} />
      </div>
      <ul className="flex flex-col" style={{ listStyle: 'none', margin: '14px 0 0', padding: 0, gap: 10, fontSize: 13.5, color: ink }}>
        {items.map((i) => (
          <li key={i.id} className="flex" style={{ gap: 10 }}>
            <span aria-hidden="true" style={{ color: i.ok ? green : red, fontWeight: 800 }}>{i.ok ? '✓' : '!'}</span>
            <span>
              <span className="sr-only">{i.ok ? 'Done: ' : 'To do: '}</span>{i.text}
              {i.linkTo && <> <Link to={linkFor(i.linkTo)} style={{ fontWeight: 700, color: navy }}>Set It Up</Link></>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** At a Glance: the settings in one list. */
export function AtAGlance({ rows }) {
  return (
    <div style={{ ...card, padding: 20 }}>
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: ink }}>At a Glance</h3>
      <dl className="grid" style={{ margin: '12px 0 0', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '10px 16px', fontSize: 13 }}>
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'contents' }}>
            <dt style={{ color: MUTED }}>{r.label}</dt>
            <dd style={{ margin: 0, fontWeight: 700, color: ink }}>{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
