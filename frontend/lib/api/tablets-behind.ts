import { apiClient } from './client'

/** A tablet that has not synced and misses changes made on the website. */
export interface TabletBehind {
  id: string
  name: string
  branchName: string
  lastSyncAt: string
  /** null = not used for a week. */
  missing: { total: number; text: string } | null
}

export const tabletsBehindApi = {
  list: async (): Promise<TabletBehind[]> => (await apiClient.get('/admin/tablets-behind')).data.tablets,
}
