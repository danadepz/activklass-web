/**
 * The admin chooses the school's curriculum on the Home tab (2026-12-10):
 * one select for K-12 classes and one for College, starting on what the
 * school saved, offering the presets only (no free-text framework).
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
const selected = (html, name) =>
  html.match(new RegExp(`<select[^>]*name="${name}"[\\s\\S]*?</select>`))[0].match(/<option value="([^"]*)" selected/)?.[1]

describe('Home tab: Curriculum card', () => {
  it('starts each level on the saved choice', () => {
    const html = render({ k12: 'deped_k12', college: 'ched_ge' })
    expect(selected(html, 'k12')).toBe('deped_k12')
    expect(selected(html, 'college')).toBe('ched_ge')
    expect(html).toContain('Save Curriculum')
  })

  it('offers only the four presets (owner, 2026-12-10): no "Teachers choose", no free-text framework', () => {
    const html = render({})
    expect(html).not.toContain('Teachers choose')
    expect(html).toContain('<option value="" disabled="" selected="">Choose a curriculum…</option>')
    const offered = [...html.matchAll(/<option value="([a-z0-9_]+)"/g)].map((m) => m[1])
    expect(offered).toEqual(['deped_k12', 'ched_ge', 'ched_professional', 'general',
                             'deped_k12', 'ched_ge', 'ched_professional', 'general'])
    expect(html).toContain('CHED Professional / Program')
    expect(html).not.toContain('institution-specific framework')
  })

  it('is mounted on the Home tab', () => {
    const home = readFileSync(new URL('./HomeTab.jsx', import.meta.url), 'utf8')
    expect(home).toMatch(/<CurriculumCard /)
  })
})
