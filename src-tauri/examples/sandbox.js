function checkSandbox(step) {
  // Read and act only inside the product's isolated simulator. No system input.
  const q = (selector) => document.querySelector(selector)
  const txt = (selector) => q(selector)?.textContent || ''
  const btn = (text) =>
    Array.from(document.querySelectorAll('button')).find(
      (b) => b.offsetWidth && b.textContent.trim() === text,
    )
  const press = (node, message) => {
    if (!node || node.disabled || !node.offsetWidth) return ''
    node.click()
    return 'ok ' + message
  }
  if (!window.__TAURI_INTERNALS__ || location.protocol !== 'tauri:') return ''
  switch (step) {
    case 0:
      if (q('.empty-farm') && btn('Connect nearby') && txt('a.exit').includes('Try demo'))
        return press(q('a.exit'), 'Native empty farm, on-site setup and local demo link')
      break
    case 1:
      if (
        txt('.demo-banner').includes('Native manager') &&
        ['pip', 'echo'].every((s) => txt('[data-duck="' + s + '"] .card-state').includes('Online')) &&
        txt('[data-duck="dot"] .card-state').includes('Offline')
      )
        return 'ok Pip and Echo online, Dot offline, native manager sandbox'
      break
    case 2:
      if (q('.pose[data-renderer="ready"] canvas') && btn('Take control'))
        return press(btn('Activities'), 'Live 3D renderer ready before taking control')
      break
    case 3:
      return press(
        [...document.querySelectorAll('.modes button')].find(
          (b) => b.querySelector('strong')?.textContent === 'Auto soccer',
        ),
        'Auto soccer available in Activities',
      )
    case 4:
      if (btn('Take control of Pip')?.disabled)
        return press(btn('Left'), 'Consent gate initially disabled, selected the left mark')
      break
    case 5:
      if (btn('Left')?.getAttribute('aria-pressed') === 'true')
        return press(
          q('.checkbox input:not(:checked)'),
          'Left position persisted, confirmed the simulated area',
        )
      break
    case 6:
      return press(btn('Take control of Pip'), 'Explicit handover allowed after confirmation')
    case 7:
      if (!q('.pitch')) return press(btn('Start auto soccer'), 'Control alone did not start a run')
      break
    case 8:
      if (q('.pitch[data-shot="approach"]') && txt('.pitch').includes('left foot'))
        return 'ok Approached the ball using the left foot'
      break
    case 9:
      if (
        q('.pitch[data-shot="goal"]') &&
        txt('.pitch').includes('1 goal') &&
        txt('.pitch').includes('Shot 1')
      )
        return press(btn('Center'), 'First shot crossed the goal line and scored')
      break
    case 10:
      if (btn('Center')?.getAttribute('aria-pressed') === 'true')
        return press(btn('Next shot'), 'Requested a second shot from center')
      break
    case 11:
      if (q('.pitch[data-shot="approach"]') && txt('.pitch').includes('Shot 2'))
        return press(btn('Stop'), 'Second approach started, interrupted with Stop')
      break
    case 12:
      if (!q('.pitch') && btn('Take control') && /stopped/i.test(txt('.receipt')))
        return press(
          q('.tabs [role=tab]:nth-child(2)'),
          'Stop acknowledged, pitch closed and control released',
        )
      break
    case 13:
      if (document.body.textContent.includes('15 joints') && q('.pose[data-renderer="ready"]'))
        return press(q('a.exit'), '15-joint health view loaded with the animated model')
      break
    case 14:
      if (q('.empty-farm') && !q('.demo-banner')) return 'ok Exit returned to the empty local list'
      break
    case 15:
      return 'done'
  }
  return ''
}
