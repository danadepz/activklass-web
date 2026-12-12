/**
 * Pick ONE class, searching and grouped by subject (2026-12-12, owner: "pick
 * one class and searchable and group the classes by subject").
 *
 * Replaces the Generate dialog's plain class <select>, which listed every
 * section in one undivided run -- fine at three classes, slow at ten. The
 * trigger shows the choice; opening it shows a search box over the classes,
 * grouped under their subject. Typing narrows by section, subject or code.
 *
 * Keyboard: the search box takes focus on open; Up/Down move through the
 * visible classes, Enter picks, Escape closes and returns focus to the
 * trigger. A click outside closes it too.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { faint, gold, goldDeep, ink, line, muted, navy } from '@/theme'
import { classLabel, groupClassesBySubject } from '@/lib/quizClassPicker'

export default function QuizClassPicker({ classes = [], value = '', onChange, placeholder = 'Choose a Class' }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const searchRef = useRef(null)
  const listId = useId()

  const picked = classes.find((c) => c.id === value) ?? null
  const groups = useMemo(() => groupClassesBySubject(classes, search), [classes, search])
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const subjectCount = useMemo(() => groupClassesBySubject(classes).length, [classes])

  useEffect(() => {
    if (!open) return undefined
    searchRef.current?.focus()
    function onDocMouseDown(e) {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return () => document.removeEventListener('mousedown', onDocMouseDown)
  }, [open])

  function openList() {
    setSearch('')
    setActive(Math.max(0, classes.findIndex((c) => c.id === value)))
    setOpen(true)
  }
  function close() {
    setOpen(false)
    triggerRef.current?.focus()
  }
  function pick(c) {
    onChange?.(c.id)
    close()
  }
  function onSearchKeyDown(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(flat.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[active]) pick(flat[active]) }
  }

  const subline = picked
    ? [picked.grade_level, picked.subject_code].filter(Boolean).join(' · ') || 'Class chosen'
    : `${classes.length} ${classes.length === 1 ? 'class' : 'classes'} in ${subjectCount} ${subjectCount === 1 ? 'subject' : 'subjects'}`

  return (
    <div ref={rootRef} style={{ position: 'relative', maxWidth: 580 }}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? close() : openList())}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className="flex w-full items-center justify-between gap-3 text-left transition"
        style={{ minHeight: 56, padding: '8px 14px', borderRadius: 12, background: '#FFFFFF', cursor: 'pointer', border: `2px solid ${open || picked ? navy : 'rgba(14,42,92,0.18)'}` }}
      >
        <span style={{ minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: 14.5, fontWeight: 800, color: picked ? ink : muted }}>{picked ? classLabel(picked) : placeholder}</span>
          <span style={{ display: 'block', fontSize: 12, color: faint, marginTop: 2 }}>{subline}</span>
        </span>
        <span aria-hidden style={{ flexShrink: 0, fontSize: 12, color: navy }}>{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div
          style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, top: '100%', marginTop: 6, background: '#FFFFFF', border: `1px solid ${line}`, borderRadius: 12, boxShadow: '0 14px 34px rgba(14,42,92,0.18)', overflow: 'hidden' }}
        >
          <div style={{ padding: 10, borderBottom: `1px solid ${line}` }}>
            <input
              ref={searchRef}
              type="search"
              aria-label="Search classes"
              aria-controls={listId}
              placeholder="Search by Section, Subject or Code"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setActive(0) }}
              onKeyDown={onSearchKeyDown}
              className="ak-input w-full"
              style={{ height: 40, borderRadius: 9, padding: '0 12px', fontSize: 13.5, border: '1px solid #D5DAE5' }}
            />
          </div>
          <div id={listId} role="listbox" aria-label="Classes" style={{ maxHeight: 320, overflowY: 'auto', padding: '4px 0 8px' }}>
            {groups.map((g) => (
              <div key={g.subject} role="group" aria-label={g.subject}>
                <div style={{ padding: '10px 14px 4px', fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: goldDeep }}>
                  {g.subject} · {g.items.length} {g.items.length === 1 ? 'class' : 'classes'}
                </div>
                {g.items.map((c) => {
                  const index = flat.indexOf(c)
                  const isPicked = c.id === value
                  const isActive = index === active
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="option"
                      aria-selected={isPicked}
                      onClick={() => pick(c)}
                      onMouseEnter={() => setActive(index)}
                      className="flex w-full items-center justify-between gap-3 text-left"
                      style={{ padding: '9px 14px', border: 0, cursor: 'pointer', background: isActive ? 'rgba(14,42,92,0.06)' : '#FFFFFF', boxShadow: isActive ? `inset 3px 0 0 ${gold}` : 'none' }}
                    >
                      <span>
                        <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: ink }}>{c.section || c.id}</span>
                        <span style={{ display: 'block', fontSize: 12, color: faint, marginTop: 1 }}>
                          {[c.subject_code, c.grade_level, `${(c.student_ids ?? []).length} students`].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      {isPicked && <span aria-hidden style={{ fontSize: 14, fontWeight: 800, color: navy }}>✓</span>}
                    </button>
                  )
                })}
              </div>
            ))}
            {flat.length === 0 && (
              <p role="status" style={{ margin: 0, padding: '14px', fontSize: 13, color: muted }}>No class matches “{search}”.</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
