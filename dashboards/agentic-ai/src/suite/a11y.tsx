// Accessible building blocks of the suite (audit UX-03): a dialog that closes on Escape, keeps
// the focus inside and gives it back to the element that opened it, and a tab bar that follows
// the arrow keys. Appearance is unchanged: both reuse the existing class names.
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react"
import { nextTabIndex, trappedFocusIndex } from "./keyboard"

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

export function Modal({ label, onClose, children, className = "modal" }: { label: string; onClose: () => void; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    // The opener is the element focused when the dialog appears; it gets the focus back on close.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const node = dialog.current
    const first = node?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? node)?.focus()
    return () => {
      if (opener && opener.isConnected) opener.focus()
    }
  }, [])
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation()
      close.current()
      return
    }
    if (event.key !== "Tab" || !dialog.current) return
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const target = trappedFocusIndex(items.indexOf(document.activeElement as HTMLElement), items.length, event.shiftKey)
    if (target === null && items.length > 0) return
    event.preventDefault()
    ;(target === null ? dialog.current : items[target]).focus()
  }
  return (
    <div className="modal-overlay" role="presentation" onMouseDown={() => close.current()}>
      <section ref={dialog} className={className} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown} onMouseDown={(event) => event.stopPropagation()}>
        {children}
      </section>
    </div>
  )
}

/**
 * A row of tabs: one tab stop, arrows move between tabs and select them, Home and End jump to
 * the ends. The selected tab also keeps aria-current="page" for the existing style sheet.
 */
export function TabList<T extends string>({ label, tabs, selected, onSelect, className = "suite-local-tabs" }: { label: string; tabs: readonly { id: T; label: string }[]; selected: T; onSelect: (id: T) => void; className?: string }) {
  const list = useRef<HTMLDivElement>(null)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])]
    const next = nextTabIndex(event.key, buttons.indexOf(document.activeElement as HTMLButtonElement), buttons.length)
    if (next === null) return
    event.preventDefault()
    buttons[next].focus()
    onSelect(tabs[next].id)
  }
  return (
    <div ref={list} className={className} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((tab) => (
        <button type="button" role="tab" key={tab.id} aria-selected={tab.id === selected} aria-current={tab.id === selected ? "page" : undefined} tabIndex={tab.id === selected ? 0 : -1} onClick={() => onSelect(tab.id)}>
          {tab.label}
        </button>
      ))}
    </div>
  )
}

/** Arrow-key navigation for a tab bar written inline (role="tablist" with role="tab" children). */
export function onTabListKeyDown(event: KeyboardEvent<HTMLElement>) {
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
  const next = nextTabIndex(event.key, buttons.indexOf(document.activeElement as HTMLElement), buttons.length)
  if (next === null) return
  event.preventDefault()
  buttons[next].focus()
  buttons[next].click()
}
