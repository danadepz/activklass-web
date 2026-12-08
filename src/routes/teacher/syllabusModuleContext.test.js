/**
 * The editor hands Generate Module the course it is editing, not an empty
 * subject code.
 *
 * D-01's root cause lived at the wiring point: GenerateModuleModal was opened
 * with `{ description: tree.title, code: '' }`, so even a class-scoped syllabus
 * lost its subject, level and selected curriculum before the API call. These
 * source assertions pin the wiring, while ai.moduleContext.test.js pins the
 * request body and backend tests pin the prompt.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('SyllabusEditor -> GenerateModuleModal context', () => {
  it('passes the resolved subject instead of an empty code', () => {
    const source = read('./syllabus.jsx')
    expect(source).toContain('subject={moduleSubject}')
    expect(source).not.toContain("subject={{ description: tree.title, code: '' }}")
    expect(source).toContain('code: resolvedScope.subject_code')
    expect(source).toContain('curriculum: resolvedScope.curriculum')
    expect(source).toContain('curriculumVersion: resolvedScope.curriculum_version')
    expect(source).toContain('institutionId: resolvedScope.institution_id')
    expect(source).toContain('country: resolvedScope.country')
    expect(source).toContain('gradeLevel: resolvedScope.grade_level')
  })

  it('keeps a generated draft subject name in the editor scope', () => {
    const source = read('./syllabus.jsx')
    expect(source).toContain('subject: subjectDesc.trim()')
  })

  it('sends the existing outline from the modal', () => {
    const source = read('./GenerateModuleModal.jsx')
    expect(source).toContain('const existingOutline =')
    expect(source).toContain('existingOutline,')
    expect(source).toContain('curriculum: subject?.curriculum')
    expect(source).toContain('curriculumVersion: subject?.curriculumVersion')
    expect(source).toContain('institutionId: subject?.institutionId')
    expect(source).toContain('educationLevel: subject?.educationLevel')
    expect(source).toContain('syllabusTitle: tree.title')
    expect(source).toContain('syllabusDescription: tree.description')
  })
})
