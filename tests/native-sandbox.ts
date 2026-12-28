export function checkSandbox(step: number) {
  // Read and act only inside the product's isolated simulator. No system input.
  const q = (selector: string) => document.querySelector<HTMLElement>(selector)
  const txt = (selector: string) => q(selector)?.textContent || ''
  const btn = (text: string) =>
    Array.from(document.querySelectorAll('button')).find(
      (b) => b.offsetWidth && b.textContent.trim() === text,
    )
  const press = (node: HTMLElement | null | undefined, message: string) => {
    if (!node || ('disabled' in node && node.disabled) || !node.offsetWidth) return ''
    node.click()
    return 'ok ' + message
  }
  const sidebarClear = () => {
    // The native buttons begin at (12, 12). Keep their whole hit area free
    // of branding and interactive elements in either sidebar state.
    const brand = q('.desktop-brand .brand')?.getBoundingClientRect()
    return (
      brand &&
      brand.width > 0 &&
      brand.top >= 35 &&
      [...document.querySelectorAll('.desktop-rail button, .desktop-rail a')].every((el) => {
        const rect = el.getBoundingClientRect()
        return !rect.width || rect.left >= 84 || rect.top >= 35
      })
    )
  }
  if (
    !('__TAURI_INTERNALS__' in window) ||
    !window.__TAURI_INTERNALS__ ||
    location.protocol !== 'tauri:' ||
    !q('.console.desktop.mac')
  )
    return ''
  if (step >= 3 && step <= 17 && !q('.console.simulation .desktop-sandbox')) return ''
  switch (step) {
    case 0:
      if (
        q('.empty-farm') &&
        btn('Connect nearby') &&
        !q('.console-header, .desktop-main .tabs') &&
        q('.desktop-title[data-tauri-drag-region]')?.getBoundingClientRect().top === 0 &&
        q('.desktop-brand[data-tauri-drag-region]') &&
        sidebarClear()
      )
        return press(q('.desktop-toggle'), 'Mac overlay, draggable header and clear window controls')
      break
    case 1:
      if ((q('.desktop-sidebar.folded')?.offsetWidth ?? 0) >= 84 && sidebarClear())
        return press(q('.desktop-toggle'), 'Collapsed sidebar leaves room for all three window controls')
      break
    case 2:
      if (q('.desktop-sidebar:not(.folded)') && txt('a.desktop-demo').includes('Try demo'))
        return press(q('a.desktop-demo'), 'Native empty farm, on-site setup and local demo link')
      break
    case 3:
      if (txt('.desktop-sandbox').includes('Native manager'))
        return press(q('.desktop-switcher'), 'Opened the local demo duck switcher')
      break
    case 4:
      if (
        ['pip', 'echo'].every((s) => txt('[data-duck="' + s + '"] .status').includes('Online')) &&
        txt('[data-duck="dot"] .status').includes('Offline')
      )
        return press(
          q('.desktop-picker [data-duck="pip"][aria-pressed="true"]'),
          'Pip and Echo online, Dot offline, native manager sandbox',
        )
      break
    case 5:
      if (!q('.desktop-picker') && q('.pose[data-renderer="ready"] canvas') && btn('Take control'))
        return press(btn('Activities'), 'Live 3D renderer ready before taking control')
      break
    case 6:
      return press(
        [...document.querySelectorAll<HTMLButtonElement>('.modes button')].find(
          (b) => b.querySelector('strong')?.textContent === 'Auto soccer',
        ),
        'Auto soccer available in Activities',
      )
    case 7:
      if (btn('Take control of Pip')?.disabled)
        return press(btn('Left'), 'Consent gate initially disabled, selected the left mark')
      break
    case 8:
      if (btn('Left')?.getAttribute('aria-pressed') === 'true')
        return press(
          q('.checkbox input:not(:checked)'),
          'Left position persisted, confirmed the simulated area',
        )
      break
    case 9:
      return press(btn('Take control of Pip'), 'Explicit handover allowed after confirmation')
    case 10:
      if (!q('.pitch')) return press(btn('Start auto soccer'), 'Control alone did not start a run')
      break
    case 11:
      if (q('.pitch[data-shot="approach"]') && txt('.pitch').includes('left foot'))
        return 'ok Approached the ball using the left foot'
      break
    case 12:
      if (
        q('.pitch[data-shot="goal"]') &&
        txt('.pitch').includes('1 goal') &&
        txt('.pitch').includes('Shot 1')
      )
        return press(btn('Center'), 'First shot crossed the goal line and scored')
      break
    case 13:
      if (btn('Center')?.getAttribute('aria-pressed') === 'true')
        return press(btn('Next shot'), 'Requested a second shot from center')
      break
    case 14:
      if (q('.pitch[data-shot="approach"]') && txt('.pitch').includes('Shot 2'))
        return press(btn('Stop'), 'Second approach started, interrupted with Stop')
      break
    case 15:
      if (!q('.pitch') && btn('Take control') && /stopped/i.test(txt('.receipt')))
        return press(
          q('.desktop-tabs [role=tab][aria-label="Health"]'),
          'Stop acknowledged, pitch closed and control released',
        )
      break
    case 16:
      if (
        q('.desktop-tabs [aria-label="Health"][aria-selected="true"]') &&
        document.querySelectorAll('.joints tbody tr').length === 15 &&
        q('.joint-pose .pose[data-renderer="ready"]')
      )
        return press(
          q('.desktop-tabs [aria-label="Device settings"]'),
          '15-joint health view loaded with the animated model',
        )
      break
    case 17: {
      const left = q('.device-hardware')?.getBoundingClientRect()
      const right = q('.device-sharing')?.getBoundingClientRect()
      if (left && right && left.right < right.left && left.bottom === right.bottom && btn('Save name'))
        return press(q('a.desktop-demo'), 'Device settings share a row and keep local actions available')
      break
    }
    case 18:
      if (q('.console.live .empty-farm') && !q('.desktop-sandbox') && sidebarClear())
        return 'ok Exit returned to the empty local list'
      break
    case 19:
      return 'done'
  }
  return ''
}
