import type { Page } from '../studio'
import type { Snapshot, Work } from './contract'

export type Panel =
  { kind: 'task' | 'lane'; id: string } | { kind: 'model'; role: string } | { kind: 'requests' }
export type Filter = 'All' | Work['status']
export interface View {
  data: Snapshot
  offline: boolean
  open: (panel: Panel) => void
  // milestone: undefined opens the active one, '' opens all milestones
  navigate: (page: Page, filter?: Filter, milestone?: string) => void
}
