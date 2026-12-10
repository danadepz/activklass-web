import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { saveSchoolSettings } from '@/lib/admin'
import { SCHOOL_CURRICULA } from '@/lib/schoolCurriculum'
import { ink, muted, blueText } from '@/theme'
import { BookOpen } from '@/components/icons'
import { card, field, btnPrimary, btnGhost } from './ui'
import CardHead from './CardHead'
import Notice from './Notice'

const LEVELS = [
  { key: 'k12', label: 'K-12 Classes' },
  { key: 'college', label: 'College Classes' },
]

/* 2026-12-10 (owner): the admin chooses the curriculum the school's teachers
   generate a syllabus against, one for K-12 and one for College. A teacher
   then sees it fixed in the Generate dialog instead of choosing. */
export default function CurriculumCard({ settings, pending, error: loadError, onRetry, onSaved }) {
  const school = settings?.school
  const saved = school?.curricula ?? {}
  const [picks, setPicks] = useState(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const current = picks ?? saved

  const mut = useMutation({
    mutationFn: (curricula) => saveSchoolSettings({ curricula }),
    onSuccess: () => {
      setPicks(null)
      setError('')
      setDone('Saved. Your teachers see this curriculum when they generate a syllabus.')
      onSaved()
    },
    onError: (e) => { setError(e.message); setDone('') },
  })

  function submit(e) {
    e.preventDefault()
    setDone('')
    mut.mutate({ k12: current.k12 ?? '', college: current.college ?? '' })
  }

  return (
    <form onSubmit={submit} style={{ ...card, padding: 22 }}>
      <CardHead
        icon={<BookOpen className="w-5 h-5" style={{ color: blueText }} />}
        tint="rgba(63,169,245,0.15)"
        title="Curriculum"
        sub={
          loadError ? 'Your school’s details could not be loaded, so the curriculum cannot be shown yet.'
            : pending ? 'Checking the curriculum…'
            : school ? 'Choose the curriculum your teachers follow. They see it when they generate a syllabus and cannot change it.'
            : 'This admin account is not linked to a school yet, so the curriculum cannot be set.'
        }
        style={{ marginBottom: school || loadError ? 16 : 0 }}
      />
      {loadError && <Notice>{loadError.message}</Notice>}
      {loadError && <button type="button" onClick={onRetry} style={{ ...btnGhost, marginTop: 8 }}>Try again</button>}
      {school && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, alignItems: 'end' }}>
          {LEVELS.map((lv) => (
            <label key={lv.key} style={{ fontSize: 13, fontWeight: 600, color: ink, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {lv.label}
              <select
                name={lv.key}
                style={{ ...field, padding: '9px 12px' }}
                value={current[lv.key] ?? ''}
                onChange={(e) => { setDone(''); setPicks({ ...current, [lv.key]: e.target.value }) }}
              >
                {/* Owner, 2026-12-10: the admin picks one of the four; no "Teachers choose". */}
                <option value="" disabled>Choose a curriculum…</option>
                {SCHOOL_CURRICULA.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
          ))}
          <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: 12.5, color: muted, lineHeight: 1.5 }}>
            If only one level is set, it applies to every class. Until you save one, teachers choose for themselves.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, gridColumn: '1 / -1', marginTop: 4 }}>
            <button type="submit" style={btnPrimary} disabled={mut.isPending}>
              {mut.isPending ? 'Saving…' : 'Save Curriculum'}
            </button>
            <Notice>{error}</Notice>
            <Notice tone="ok">{done}</Notice>
          </div>
        </div>
      )}
    </form>
  )
}
