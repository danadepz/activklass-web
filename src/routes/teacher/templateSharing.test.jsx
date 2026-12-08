/**
 * Share to Teachers (owner request 2026-12-07).
 *
 * "Share with school" was refused by the server for every account made through
 * the app. It is replaced by a share to chosen colleagues: each gets a copy to
 * Save Template or Decline & Remove, announced in the teacher bell.
 *
 * Pinned here: the calls the card makes, what the card, the popup and the
 * "Shared with you" section show, and that the bell lists pending shares.
 * The server half (who may receive one, copy semantics) is
 * activklass-backend tests/smoke_template_sharing.py.
 */
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  queryData: {},
  colleagues: { schoolName: 'OAD-Tabor Hill College, Inc.', colleagues: [], isLoading: false, isError: false },
}))

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }) => ({ data: state.queryData[queryKey[0]], isLoading: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('@/lib/firebase', () => ({ db: {} }))
vi.mock('@/lib/api', () => ({ api: vi.fn(async () => ({})) }))
vi.mock('@/components/ui/dialogs', () => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }))
vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/hooks/useSchoolColleagues', () => ({ useSchoolColleagues: () => state.colleagues }))

import { api } from '@/lib/api'
import {
  acceptShare,
  declineShare,
  describeShareResult,
  filterColleagues,
  listShares,
  shareTemplate,
  templateShareItems,
} from '@/lib/gradingTemplates'
import { TemplatesCard } from './grading.jsx'
import { ShareTemplateDialog, SharedWithYou } from './TemplateSharing'

const OWN = {
  id: 'tm1', name: 'MATH10 - Tabor Hill', is_owner: true, scope: 'private',
  grading_structure: 'lecture_only', periods: [{ id: 'p1' }], components: [{ id: 'c1' }],
}
const SHARE = {
  id: 'tm9_me', from_name: 'Maria Billar', shared_at: null,
  template: { name: 'Science 7 setup', description: 'DepEd', grading_structure: 'lecture_only', periods: [{}, {}], components: [{}] },
}
const FLOR = { id: 'flor', first_name: 'Flor', last_name: 'De Leon', email: 'oad-092026' }
const ISAGANI = { id: 'isa', first_name: 'Isagani', last_name: 'Galang', email: 'oad-000034' }

function card() {
  return renderToStaticMarkup(
    <TemplatesCard busy={false} buildBody={vi.fn()} onUse={vi.fn()} classGradebooks={[]} loadedTemplate={null} />,
  )
}

beforeEach(() => {
  vi.mocked(api).mockClear()
  state.queryData = {}
  state.colleagues = { schoolName: 'OAD-Tabor Hill College, Inc.', colleagues: [], isLoading: false, isError: false }
})

describe('the calls', () => {
  it('shares one template with the picked teacher ids', async () => {
    await shareTemplate('tm1', ['flor', 'isa'])
    expect(api).toHaveBeenCalledWith('/api/grading-templates/tm1/share', { method: 'POST', body: { teacher_ids: ['flor', 'isa'] } })
  })

  it('saves and declines a share by its id', async () => {
    await acceptShare('tm9_me')
    expect(api).toHaveBeenCalledWith('/api/grading-templates/shares/tm9_me/accept', { method: 'POST' })
    await declineShare('tm9_me')
    expect(api).toHaveBeenCalledWith('/api/grading-templates/shares/tm9_me', { method: 'DELETE' })
  })

  it('lists the waiting shares, and an empty answer is an empty list', async () => {
    vi.mocked(api).mockResolvedValueOnce({ shares: [SHARE], available: true })
    expect(await listShares()).toEqual({ shares: [SHARE], available: true })
    vi.mocked(api).mockResolvedValueOnce(null)
    expect(await listShares()).toEqual({ shares: [], available: true })
  })

  it('says who it was shared with', () => {
    expect(describeShareResult(1, ['Flor De Leon'])).toBe('Shared with Flor De Leon.')
    expect(describeShareResult(3, ['a', 'b', 'c'])).toBe('Shared with 3 teachers.')
  })
})

describe('the Saved Templates card', () => {
  it('offers Share to Teachers on an owned template, and no longer Share with school', () => {
    state.queryData['fs-grading-templates'] = { templates: [OWN] }
    const html = card()
    expect(html).toContain('>Share to Teachers</button>')
    expect(html).not.toContain('Share with school')
    expect(html).toContain('each decides whether to save it')
  })

  it('still lets a template already marked school-wide be made private', () => {
    state.queryData['fs-grading-templates'] = { templates: [{ ...OWN, scope: 'school' }] }
    const html = card()
    expect(html).toContain('Make private')
    expect(html).not.toContain('>Share to Teachers</button>')
  })

  it('does not offer sharing on a template the teacher does not own', () => {
    state.queryData['fs-grading-templates'] = { templates: [{ ...OWN, is_owner: false }] }
    expect(card()).not.toContain('>Share to Teachers</button>')
  })

  it('shows what colleagues shared, even before the teacher has templates of their own', () => {
    state.queryData['fs-grading-templates'] = { templates: [] }
    state.queryData['grading-template-shares'] = { shares: [SHARE] }
    const html = card()
    expect(html).toContain('Shared with you')
    expect(html).toContain('Science 7 setup')
    expect(html).toContain('from Maria Billar')
  })
})

describe('Shared with you', () => {
  it('offers Save Template and Decline & Remove on each share', () => {
    state.queryData['grading-template-shares'] = { shares: [SHARE] }
    const html = renderToStaticMarkup(<SharedWithYou />)
    expect(html).toContain('Save Template')
    expect(html).toContain('Decline &amp; Remove')
    expect(html).toContain('2 periods · 1 component · Lecture only')
  })

  it('shows nothing when no share is waiting', () => {
    state.queryData['grading-template-shares'] = { shares: [] }
    expect(renderToStaticMarkup(<SharedWithYou />)).toBe('')
  })
})

describe('the Share to Teachers popup', () => {
  it('lists the Your School colleagues to tick, and Share waits for a pick', () => {
    state.colleagues.colleagues = [FLOR, ISAGANI]
    const html = renderToStaticMarkup(<ShareTemplateDialog template={OWN} onClose={vi.fn()} />)
    expect(html).toContain('De Leon, Flor')
    expect(html).toContain('Galang, Isagani')
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(2)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Share<\/button>/)
    expect(html).toContain('gets a copy to save or decline')
  })

  it('shows a school-issued colleague by login ID, never the internal address', () => {
    state.colleagues.colleagues = [{ id: 'tala', first_name: 'Tala', last_name: 'Balagtas', login_id: 'bis-110258', email: 'bis-110258@activklass.internal' }]
    const html = renderToStaticMarkup(<ShareTemplateDialog template={OWN} onClose={vi.fn()} />)
    expect(html).toContain('bis-110258')
    expect(html).not.toContain('activklass.internal')
  })

  it('says so when no other teacher is at the school', () => {
    const html = renderToStaticMarkup(<ShareTemplateDialog template={OWN} onClose={vi.fn()} />)
    expect(html).toContain('No other teachers from OAD-Tabor Hill College, Inc. yet')
    expect(html).not.toContain('type="checkbox"')
  })

  it('searches by either name order or login', () => {
    expect(filterColleagues([FLOR, ISAGANI], 'galang')).toEqual([ISAGANI])
    expect(filterColleagues([FLOR, ISAGANI], 'de leon, fl')).toEqual([FLOR])
    expect(filterColleagues([FLOR, ISAGANI], 'oad-0920')).toEqual([FLOR])
    expect(filterColleagues([FLOR, ISAGANI], '  ')).toEqual([FLOR, ISAGANI])
  })
})

describe('the teacher bell', () => {
  it('turns each waiting share into an entry that opens Grade Configuration', () => {
    const [item] = templateShareItems([SHARE])
    expect(item.message).toContain('Maria Billar shared the grading template “Science 7 setup”')
    expect(item.link).toBe('/teacher/grading')
    expect(templateShareItems(undefined)).toEqual([])
  })

  it('is wired into the bell with the page’s own query key', () => {
    const src = readFileSync(new URL('./_layout.jsx', import.meta.url), 'utf8')
    expect(src).toContain('queryKey: TEMPLATE_SHARES_KEY')
    expect(src).toMatch(/const notifications = \[[^\]]*templateShareNotifications/)
  })
})
