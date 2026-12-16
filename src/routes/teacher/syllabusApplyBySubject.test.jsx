/**
 * Apply to Classes lists only the classes of the syllabus's subject (owner,
 * 2026-12-16). Before this the card listed every class the teacher had, so an
 * English syllabus was offered to Math and Filipino sections too.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SyllabusEditor, toDraftState } from './syllabus'

const classes = [
  { id: 'e6', subject_code: 'English', subject: 'English 6', section: 'Gold-English' },
  { id: 'e7', subject_code: 'English 7', subject: 'English 7', section: 'Ruby-English' },
  { id: 'm6', subject_code: 'Math 6', subject: 'Math 6', section: 'Gold-Math' },
]

function editor({ subjectCode, classIds = [] }) {
  const initial = {
    ...toDraftState({ title: 'Grade 6 English', modules: [] }, 'ai_generated'),
    teacher_id: 'T1',
    class_ids: classIds,
    scope: subjectCode ? { subject_code: subjectCode } : {},
  }
  return renderToStaticMarkup(
    <SyllabusEditor
      syllabusId="draft-1"
      initial={initial}
      isAiDraft
      isNewDraft
      classes={classes}
      onSaved={() => {}}
      onCancel={() => {}}
    />,
  )
}

describe('Apply to Classes — only the subject of the syllabus', () => {
  it('lists the English sections and not the Math one', () => {
    const html = editor({ subjectCode: 'English' })
    expect(html).toContain('Gold-English')
    expect(html).toContain('Ruby-English')
    expect(html).not.toContain('Gold-Math')
  })

  it('keeps an already-applied class of another subject so it can be unticked', () => {
    expect(editor({ subjectCode: 'English', classIds: ['m6'] })).toContain('Gold-Math')
  })

  it('lists every class when the syllabus has no subject code', () => {
    const html = editor({})
    expect(html).toContain('Gold-English')
    expect(html).toContain('Gold-Math')
  })

  it('names the subject without the grade it was typed with', () => {
    const html = editor({ subjectCode: 'English 7' })
    expect(html).toContain('Showing English classes only')
    expect(html).not.toContain('English 7 classes only')
  })
})
