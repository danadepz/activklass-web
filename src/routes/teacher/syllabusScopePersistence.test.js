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
import { normalizeScope } from '@/lib/syllabusScope'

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
    // The main syllabus information is on the page; the rest is under a collapsed "More details".
    const fold = html.indexOf('<details')
    expect(html).not.toContain('<details open')
    expect(html.slice(fold)).toContain('More details')
    for (const key of ['subject', 'education_level', 'grade_level', 'year_level', 'program', 'language']) {
      expect(html.indexOf(`data-scope-field="${key}"`)).toBeLessThan(fold)
    }
    for (const key of ['subject_code', 'course_code', 'strand', 'training_level', 'qualification_level',
      'institution_id', 'curriculum', 'country', 'jurisdiction', 'semester', 'quarter']) {
      expect(html.indexOf(`data-scope-field="${key}"`)).toBeGreaterThan(fold)
    }
  })

  const languageSelect = (scope) => {
    const html = renderToStaticMarkup(createElement(SyllabusScopeFields, { scope, onChange: () => {} }))
    return html.slice(html.indexOf('<select data-scope-field="language"'), html.indexOf('</select>') + 9)
  }
  const optionValues = (select) => [...select.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])

  it('offers exactly two languages, English and Tagalog', () => {
    const select = languageSelect({})
    expect(optionValues(select)).toEqual(['', 'English', 'Tagalog'])
    expect(select).not.toMatch(/filipino|taglish|mixed/i)
  })

  it('shows a saved Filipino as Tagalog without writing anything, and keeps it stored as Filipino', () => {
    for (const saved of ['Filipino', 'filipino', ' fil ']) {
      const select = languageSelect({ language: saved })
      expect(optionValues(select)).toEqual(['', 'English', 'Tagalog'])
      expect(select).toContain('<option value="Tagalog" selected="">Tagalog</option>')
      expect(select).not.toMatch(/filipino|not supported/i)
    }
    const changes = []
    renderToStaticMarkup(createElement(SyllabusScopeFields, { scope: { language: 'Filipino' }, onChange: (s) => changes.push(s) }))
    expect(changes).toEqual([])
    expect(normalizeScope({ language: 'Filipino' })).toEqual({ language: 'Filipino' })
  })

  it('keeps a Taglish value saved earlier, selected and labelled, instead of erasing or re-labelling it', () => {
    const select = languageSelect({ language: 'Taglish' })
    expect(optionValues(select)).toEqual(['', 'English', 'Tagalog', 'Taglish'])
    expect(select).toContain('<option value="Taglish" disabled="" selected="">Taglish (not supported - choose English or Tagalog)</option>')
    expect(normalizeScope({ language: 'Taglish' })).toEqual({ language: 'Taglish' })
  })

  it('shows how many hidden details are filled in, keeping their saved values', () => {
    const html = renderToStaticMarkup(
      createElement(SyllabusScopeFields, { scope: { subject_code: 'IT101', strand: '  ', curriculum: 'CHED' }, onChange: () => {} }),
    )
    expect(html).toContain('More details (2 filled in)')
    expect(html).toContain('value="IT101"')
    expect(html).toContain('value="CHED"')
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
