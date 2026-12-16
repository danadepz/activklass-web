/**
 * The admin console (2026-12-16, owner): the sections live in a navy sidebar
 * that folds to icons and opens as a drawer on a narrow screen; a light banner
 * above the page names the section and holds the account menu.
 *
 * Static source read, the house pattern for this shell (see navyGutterBleed.test.js).
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const src = readFileSync(fileURLToPath(new URL('./index.jsx', import.meta.url)), 'utf8')

describe('admin console: sidebar for the sections, banner for the title and account', () => {
  it('puts the section tabs in a sidebar, not in the banner', () => {
    const asideAt = src.indexOf('<aside')
    const navAt = src.indexOf('<nav aria-label="Admin sections"')
    expect(asideAt).toBeGreaterThan(-1)
    expect(navAt).toBeGreaterThan(asideAt)
    expect(navAt).toBeLessThan(src.indexOf('</aside>'))
    expect(src.slice(src.indexOf('<header'), src.indexOf('</header>'))).not.toContain('TABS.map')
  })

  it('the tablist is vertical and moves with the arrow keys', () => {
    expect(src).toContain('aria-orientation="vertical"')
    expect(src).toMatch(/ArrowDown: at \+ 1, ArrowUp: at - 1/)
  })

  it('the sidebar folds to icons on a desktop, remembered across visits', () => {
    expect(src).toContain("aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}")
    expect(src).toContain('lg:w-[76px]')
    expect(src).toContain('localStorage.setItem(COLLAPSED_KEY')
  })

  it('on a narrow screen the sidebar is a drawer opened from the banner', () => {
    expect(src).toContain('aria-label="Open menu"')
    expect(src).toContain("drawerOpen ? 'translate-x-0' : '-translate-x-full'")
  })

  it('the banner carries the ActivKlass logo, the school name and the account menu', () => {
    const header = src.slice(src.indexOf('<header'), src.indexOf('</header>'))
    expect(header).toContain('/brand-cap.png')
    expect(header).toContain('{schoolName}')
    expect(header).toContain('SCHOOL ADMIN')
    expect(header).toContain('<AccountMenu')
  })

  it('the section title sits above the panels, not in the banner', () => {
    const main = src.slice(src.indexOf('<main'), src.indexOf('</main>'))
    expect(main).toContain('<h1')
    expect(main).toContain('{title}')
  })
})
