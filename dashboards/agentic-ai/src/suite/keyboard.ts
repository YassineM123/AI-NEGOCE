// Keyboard rules shared by the tab bars and the dialogs of the suite (audit UX-03).
// Pure module: no React, no DOM, so the rules are unit-tested.

/**
 * Index of the tab that receives focus for a key pressed on tab `index` of `count` tabs:
 * the arrows wrap around, Home and End go to the ends. Null for any other key, and when
 * there is nothing to move to.
 */
export function nextTabIndex(key: string, index: number, count: number): number | null {
  if (count < 1 || index < 0 || index >= count) return null
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % count
  if (key === "ArrowLeft" || key === "ArrowUp") return (index - 1 + count) % count
  if (key === "Home") return 0
  if (key === "End") return count - 1
  return null
}

/**
 * Where Tab must land to stay inside a dialog holding `count` focusable elements, the focus
 * being on element `index` (-1 when it is on the dialog itself). Null when the browser's own
 * order already keeps the focus inside.
 */
export function trappedFocusIndex(index: number, count: number, backwards: boolean): number | null {
  if (count < 1) return null
  if (backwards) return index <= 0 ? count - 1 : null
  return index === -1 || index >= count - 1 ? 0 : null
}
