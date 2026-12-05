/**
 * D-03 persistence contract for optional syllabus scope.
 *
 * The Firestore round trip itself is exercised by the practical auth check;
 * these tests pin the pure editor/save boundary that can silently drop scope:
 * `toDraftState` on reopen and the payload/merge call in `save()`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { toDraftState } from './syllabus'
import SyllabusScopeFields from './SyllabusScopeFields'

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const SCOPE = {
  subject: 'Science',
  subject_code: 'SCI8',
  education_level: 'High School',
  grade_level: 'Grade 8',
  curriculum: 'deped_k12',
  curriculum_version: 'MELCs 2020',
  country: 'PH',
}

describe('toDraftState scope persistence', () => {
  it('carries saved scope into the editor', () => {
    const state = toDraftState({
      title: 'Science 8',
      source: 'manual',
      class_ids: ['c1'],
      scope: SCOPE,
      modules: [],
    }, 'manual')
    expect(state.scope).toEqual(SCOPE)
    expect(state.class_ids).toEqual(['c1'])
  })

  it('opens an existing syllabus without scope as an empty object', () => {
    const state = toDraftState({ title: 'Legacy syllabus', modules: [] }, 'manual')
    expect(state.scope).toEqual({})
  })

  it('preserves scope for AI-generated and uploaded-shaped drafts', () => {
    const ai = toDraftState({
      title: 'AI course',
      scope: { subject: 'Philosophy' },
      curriculum_standard: 'Model-suggested label, never official',
      modules: [],
    }, 'ai_generated')
    const uploaded = toDraftState({ title: 'Imported course', scope: { subject: 'TVET' }, modules: [] }, 'manual')
    expect(ai.scope.subject).toBe('Philosophy')
    expect(ai).not.toHaveProperty('curriculum_standard')
    expect(uploaded.scope.subject).toBe('TVET')
    expect(ai.source).toBe('ai_generated')
  })

  it('normalizes and caps scope on reopen', () => {
    const state = toDraftState({
      title: 'Capped',
      scope: { subject: `  ${'x'.repeat(300)}  `, empty: '' },
      modules: [],
    }, 'manual')
    expect(state.scope.subject).toHaveLength(200)
    expect(state.scope).not.toHaveProperty('empty')
  })
})

describe('teacher scope editor', () => {
  it('renders every optional field without requiring any of them', () => {
    const html = renderToStaticMarkup(
      createElement(SyllabusScopeFields, { scope: {}, onChange: () => {} }),
    )
    for (const key of [
      'subject', 'subject_code', 'course_code', 'education_level', 'grade_level',
      'year_level', 'program', 'strand', 'training_level', 'qualification_level',
      'institution_id', 'curriculum', 'curriculum_version', 'curriculum_family',
      'country', 'jurisdiction', 'semester', 'quarter',
    ]) {
      expect(html).toContain(`data-scope-field="${key}"`)
    }
    expect(html).not.toMatch(/data-scope-field="[^"]+"[^>]*required/)
    expect(html).toContain('No subject, grade, code or institution is used to')
    expect(html).toContain('guess a curriculum')
  })
})

describe('save writes explicit scope with merge', () => {
  const source = read('./syllabus.jsx')

  it('includes normalized scope in the Firestore document payload', () => {
    expect(source).toContain('scope: normalizeScope(scope)')
  })

  it('uses merge:true so newer fields are additive', () => {
    expect(source).toContain('{ merge: true }')
  })

  it('does not save resolved/class-derived context in place of explicit scope', () => {
    expect(source).toContain('Do not write')
    expect(source).toContain('`resolvedScope`')
    expect(source).not.toContain('scope: resolvedScope')
    expect(source).not.toContain('scope: moduleSubject')
  })

  it('reports a failed Firestore write and only reports success after the commit', () => {
    const start = source.indexOf('async function save()')
    const end = source.indexOf('function appendGeneratedModule', start)
    const saveBlock = source.slice(start, end)
    expect(saveBlock).toContain('await setDoc')
    expect(saveBlock).toContain('setError(err.message)')
    expect(saveBlock.indexOf('onSaved()')).toBeGreaterThan(saveBlock.indexOf('await batch.commit()'))
  })
})
