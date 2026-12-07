// Shared status/priority icons and the keyboard-friendly picker menu.
// Used by Board cards, TaskModal and other task lists.
import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { Check } from 'lucide-react'
import { ContextMenu } from '../ui/SwipeCard'

// Status icon: dashed ring (backlog), ring (not started), filling pie (started),
// filled check (completed), filled × (canceled). Colour comes from the status.
export function StatusIcon({ status, size = 14, className }) {
  const c = status?.color || '#8b8b98'
  const t = status?.type || 'unstarted'
  const st = { width: size, height: size }
  if (t === 'completed') return (
    <svg viewBox="0 0 14 14" style={st} className={clsx('shrink-0', className)} aria-hidden>
      <circle cx="7" cy="7" r="7" fill={c} /><path d="M4 7.2l2 2 4-4.4" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>)
  if (t === 'canceled') return (
    <svg viewBox="0 0 14 14" style={st} className={clsx('shrink-0', className)} aria-hidden>
      <circle cx="7" cy="7" r="7" fill={c} /><path d="M4.8 4.8l4.4 4.4M9.2 4.8l-4.4 4.4" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
    </svg>)
  if (t === 'started') return (
    <svg viewBox="0 0 14 14" style={st} className={clsx('shrink-0', className)} aria-hidden>
      <circle cx="7" cy="7" r="6" fill="none" stroke={c} strokeWidth="1.5" /><path d="M7 3.2A3.8 3.8 0 0 1 7 10.8Z" fill={c} />
    </svg>)
  return (
    <svg viewBox="0 0 14 14" style={st} className={clsx('shrink-0', className)} aria-hidden>
      <circle cx="7" cy="7" r="6" fill="none" stroke={c} strokeWidth="1.5" strokeDasharray={t === 'backlog' ? '2 2.1' : undefined} />
    </svg>)
}

// Priority: three signal bars (low → high), orange ! for urgent, --- for none.
export function PriorityIcon({ priority, className }) {
  if (priority === 'urgent') return <span className={clsx('inline-grid place-items-center w-3.5 h-3.5 rounded-[3px] bg-orange-500 text-white text-[10px] font-bold leading-none', className)} aria-hidden>!</span>
  if (!priority || priority === 'none') return <span className={clsx('text-gray-500 tracking-[1px] text-[11px] leading-none', className)} aria-hidden>---</span>
  const lvl = { low: 1, medium: 2, high: 3 }[priority] || 2
  return (
    <span className={clsx('inline-flex items-end gap-[1.5px] h-[11px]', className)} aria-hidden>
      {[5, 8, 11].map((h, i) => <i key={h} className="w-[3px] rounded-[1px] bg-current" style={{ height: h, opacity: i < lvl ? 1 : 0.3 }} />)}
    </span>
  )
}

// Inline picker: opens under its anchor, type to filter, number keys pick, Esc closes.
// items: [{ id, label, icon, group?, n }]
export function PickerMenu({ at, onClose, ...rest }) {
  return (
    <ContextMenu at={at} onClose={onClose}>
      {at && <PickerBody key={at.x + ',' + at.y} onClose={onClose} {...rest} />}
    </ContextMenu>
  )
}

// Picker contents. Re-keyed on each open so the search box and highlight reset.
// Number keys pick by item.n only while the search box is empty.
function PickerBody({ onClose, items, value, placeholder, onPick }) {
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const shown = useMemo(() => items.filter(i => i.label.toLowerCase().includes(q.toLowerCase())), [items, q])
  const pick = i => { onClose(); if (i && i.id !== value) onPick(i) }
  function onKey(e) {
    if (/^[0-9]$/.test(e.key) && !q) { const i = items.find(x => x.n === +e.key); if (i) { e.preventDefault(); pick(i) } return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, shown.length - 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
    if (e.key === 'Enter') { e.preventDefault(); pick(shown[hi]) }
  }
  return (
    <>
      <input autoFocus value={q} onChange={e => { setQ(e.target.value); setHi(0) }} onKeyDown={onKey} placeholder={placeholder}
        className="w-full px-3 py-2 mb-1 text-[16px] md:text-body bg-transparent border-b border-gray-900/5 dark:border-white/10 outline-none placeholder-gray-500" />
      <div className="max-h-[50vh] overflow-y-auto">
        {shown.map((i, k) => (
          <div key={i.id}>
            {i.group && !q && i.group !== shown[k - 1]?.group && <p className="px-3 pt-2 pb-0.5 text-[11px] text-gray-500">{i.group}</p>}
            <button type="button" role="menuitemradio" aria-checked={i.id === value} onMouseEnter={() => setHi(k)} onClick={() => pick(i)}
              className={clsx('w-full grid grid-cols-[16px_1fr_auto_14px] items-center gap-2 px-3 py-2 text-body text-left text-gray-800 dark:text-gray-100 rounded-md', k === hi && 'bg-gray-900/5 dark:bg-white/10')}>
              <span className="grid place-items-center">{i.icon}</span><span className="truncate">{i.label}</span>
              <kbd className="text-[11px] text-gray-500 font-sans tabular-nums">{i.n ?? ''}</kbd>
              {i.id === value ? <Check size={13} /> : <span />}
            </button>
          </div>
        ))}
        {!shown.length && <p className="px-3 py-3 text-meta text-gray-500">No matches</p>}
      </div>
    </>
  )
}
