/** Observe one element. An anchor jump can queue both exit and entry in one
 * delivery, so only the last sample describes its current visibility. */
export function observeVisibility(
  target: Element,
  update: (visible: boolean) => void,
  rootMargin = '0px',
) {
  const observer = new IntersectionObserver(
    (entries) => {
      const last = entries[entries.length - 1]
      if (last) update(last.isIntersecting)
    },
    { rootMargin },
  )
  observer.observe(target)
  return observer
}
