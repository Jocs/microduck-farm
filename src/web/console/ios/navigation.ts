import type { Tab } from '../Desktop'

export type LogFilters = { query: string; level: string; source: string }

export type PageMemory = { scroll: number; filters?: LogFilters }

// Only keep navigation state during this app visit. No readings, video,
// approvals or credentials cross between the simulation and the paired list.
export class IOSNavigation {
  realTab: Tab = 'Health'
  private real = new Map<string, Map<Tab, PageMemory>>()
  private simulated = new Map<string, Map<Tab, PageMemory>>()

  page(demo: boolean, id: string, tab: Tab) {
    const farm = demo ? this.simulated : this.real
    const pages = farm.get(id) ?? new Map<Tab, PageMemory>()
    const page = pages.get(tab) ?? { scroll: 0 }
    pages.set(tab, page)
    farm.set(id, pages)
    return page
  }

  retain(demo: boolean, profiles: { id: string }[]) {
    const farm = demo ? this.simulated : this.real
    for (const id of farm.keys()) if (!profiles.some((p) => p.id === id)) farm.delete(id)
  }
}

export function completesSwipe(distance: number, width: number, duration: number) {
  return distance >= width * 0.35 || (distance > 32 && distance / Math.max(duration, 1) > 0.65)
}
