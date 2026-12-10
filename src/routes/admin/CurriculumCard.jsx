import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { saveSchoolSettings } from '@/lib/admin'
import { SCHOOL_CURRICULA, allowedCurricula } from '@/lib/schoolCurriculum'
import { ink, muted, blueText } from '@/theme'
import { BookOpen } from '@/components/icons'
import { card, btnPrimary, btnGhost } from './ui'
import CardHead from './CardHead'
import Notice from './Notice'

/* 2026-12-10 (owner): the admin, not the teachers, chooses the curricula the
   school's teachers generate a syllabus against -- any of the four, several
   allowed. A teacher sees one choice fixed, picks among several, and cannot
   generate until at least one is chosen here. */
export default function CurriculumCard({ settings, pending, error: loadError, onRetry, onSaved }) {
  const school = settings?.school
  const saved = school ? allowedCurricula(school) : []
  const [picks, setPicks] = useState(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const current = picks ?? saved

  const mut = useMutation({
    mutationFn: (curricula) => saveSchoolSettings({ curricula }),
    onSuccess: () => {
      setPicks(null)
      setError('')
      setDone('Saved. Your teachers use these curricula when they generate a syllabus.')
      onSaved()
    },
    onError: (e) => { setError(e.message); setDone('') },
  })

  function toggle(value, on) {
    setDone('')
    setPicks(on ? [...current, value] : current.filter((v) => v !== value))
  }

  function submit(e) {
    e.preventDefault()
    setDone('')
    if (!current.length) {
      setError('Choose at least one curriculum.')
      return
    }
    setError('')
    // In the list's own order, so the teacher's dropdown reads the same way.
    mut.mutate(SCHOOL_CURRICULA.map((c) => c.value).filter((v) => current.includes(v)))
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
            : school ? 'Choose the curricula your teachers follow. They use only these when they generate a syllabus.'
            : 'This admin account is not linked to a school yet, so the curriculum cannot be set.'
        }
        style={{ marginBottom: school || loadError ? 16 : 0 }}
      />
      {loadError && <Notice>{loadError.message}</Notice>}
      {loadError && <button type="button" onClick={onRetry} style={{ ...btnGhost, marginTop: 8 }}>Try again</button>}
      {school && (
        <div style={{ display: 'grid', gap: 10 }}>
          <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
            <legend style={{ fontSize: 13, fontWeight: 600, color: ink, marginBottom: 6 }}>Curricula</legend>
            {SCHOOL_CURRICULA.map((c) => (
              <label key={c.value} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: ink, cursor: 'pointer' }}>
                <input type="checkbox" name="curricula" value={c.value}
                       checked={current.includes(c.value)}
                       onChange={(e) => toggle(c.value, e.target.checked)} />
                {c.label}
              </label>
            ))}
          </fieldset>
          <p style={{ margin: 0, fontSize: 12.5, color: muted, lineHeight: 1.5 }}>
            {saved.length
              ? 'With one chosen, teachers see it fixed. With more, they pick one of these.'
              : 'None chosen yet: your teachers cannot generate a syllabus until you choose at least one.'}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 4 }}>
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
