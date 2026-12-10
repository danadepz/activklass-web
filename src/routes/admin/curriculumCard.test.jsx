/**
 * The admin, not the teachers, chooses the school's curricula on the Home tab
 * (owner, 2026-12-10): any of the four presets, several allowed, no free-text
 * framework and no "Teachers choose".
 */
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-query', () => ({ useMutation: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('@/lib/admin', () => ({ saveSchoolSettings: vi.fn() }))

import CurriculumCard from './CurriculumCard.jsx'

const render = (curricula) => renderToStaticMarkup(
  <CurriculumCard settings={{ school: { id: 's1', curricula } }} pending={false} error={null}
                  onRetry={() => {}} onSaved={() => {}} />,
)
const checked = (html) => (html.match(/<input type="checkbox" name="curricula"[^>]*>/g) ?? [])
  .map((t) => [t, t.match(/value="([a-z0-9_]+)"/)[1], t.includes('checked=""') ? 'on' : ''])

describe('Home tab: Curriculum card', () => {
  it('offers exactly the four curricula as checkboxes (owner, 2026-12-10), several allowed', () => {
    const html = render(['ched_ge', 'ched_professional'])
    expect(checked(html).map((m) => m[1])).toEqual(['deped_k12', 'ched_ge', 'ched_professional', 'general'])
    expect(checked(html).filter((m) => m[2]).map((m) => m[1])).toEqual(['ched_ge', 'ched_professional'])
    expect(html).not.toContain('<select')
    expect(html).not.toContain('Teachers choose')
    expect(html).not.toContain('institution-specific framework')
    expect(html).toContain('Save Curriculum')
  })

  it('says teachers cannot generate until one is chosen', () => {
    const html = render(undefined)
    expect(checked(html).filter((m) => m[2])).toEqual([])
    expect(html).toContain('your teachers cannot generate a syllabus until you choose at least one')
  })

  it('reads the first release\'s { k12, college } shape as its values', () => {
    const html = render({ k12: 'deped_k12', college: '' })
    expect(checked(html).filter((m) => m[2]).map((m) => m[1])).toEqual(['deped_k12'])
  })

  it('is mounted on the Home tab', () => {
    const home = readFileSync(new URL('./HomeTab.jsx', import.meta.url), 'utf8')
    expect(home).toMatch(/<CurriculumCard /)
  })
})
