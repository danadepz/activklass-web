import { muted, sansFamily } from '@/theme'
import { CREATABLE_ROLES } from './ui'

const SLIDE = '260ms cubic-bezier(0.4, 0, 0.2, 1)'

/**
 * A generic two/three-way segmented control, as a radiogroup. The pill slides
 * across to the option you picked instead of blinking out and reappearing
 * under it: everything below it swaps wholesale on a change, and with
 * nothing connecting the two the card read as having rearranged itself.
 * `options` drives both the columns and the slide distance.
 *
 * Despite the name this is no longer only the role question: Add User
 * (T-113) stacks two of these — `Bulk | Individual` first, `Teacher |
 * Student` second — and `ariaLabel` is how each gets named for screen
 * readers instead of both reading as "Role".
 *
 * Fills the width it is given: the pill travels in percentages, so the caller
 * sizes and places it.
 */
export default function RolePicker({ value, onChange, options = CREATABLE_ROLES, ariaLabel = 'Role' }) {
  const index = options.indexOf(value)
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      style={{
        position: 'relative', display: 'grid', padding: 4,
        gridTemplateColumns: `repeat(${options.length}, 1fr)`,
        background: '#F2F4F8', border: '1px solid rgba(14,42,92,0.12)',
        borderRadius: 12, boxShadow: 'inset 0 1px 2px rgba(14,42,92,0.06)',
      }}
    >
      {/* No gap between the columns, so one column is exactly (100% - padding)/n
          and the pill can travel in whole multiples of its own width. */}
      <span
        aria-hidden="true"
        style={{
          position: 'absolute', top: 4, bottom: 4, left: 4, pointerEvents: 'none',
          width: `calc((100% - 8px) / ${options.length})`,
          transform: `translateX(${Math.max(index, 0) * 100}%)`,
          opacity: index < 0 ? 0 : 1,
          background: 'linear-gradient(180deg, #1F4E99 0%, #0E2A5C 100%)', borderRadius: 9,
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 14px -6px rgba(14,42,92,0.55)',
          transition: `transform ${SLIDE}, opacity 160ms linear`,
        }}
      />
      {options.map((r) => (
        <button
          key={r}
          type="button"
          role="radio"
          aria-checked={r === value}
          onClick={() => onChange(r)}
          style={{
            position: 'relative', padding: '9px 8px', border: 'none', background: 'none',
            fontFamily: sansFamily, fontSize: 14, fontWeight: 700, textTransform: 'capitalize',
            color: r === value ? '#FAFAF6' : muted, cursor: 'pointer', borderRadius: 9,
            transition: `color ${SLIDE}`,
          }}
        >
          {r}
        </button>
      ))}
    </div>
  )
}
