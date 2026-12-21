import { apiClient } from './client'

/** Settings → Activities: what a person who is IN can switch to on the tablet. One list per place. */
export interface Activity {
  id: string
  name: string
  sortOrder: number
  archived: boolean
  updatedAt: string
}

export const activitiesApi = {
  async list(): Promise<Activity[]> {
    const response = await apiClient.get('/admin/activities')
    return response.data
  },
  async create(name: string): Promise<Activity> {
    const response = await apiClient.post('/admin/activities', { name })
    return response.data
  },
  async update(id: string, patch: { name?: string; archived?: boolean }): Promise<Activity> {
    const response = await apiClient.patch(`/admin/activities/${id}`, patch)
    return response.data
  },
  async reorder(ids: string[]): Promise<Activity[]> {
    const response = await apiClient.put('/admin/activities/order', { ids })
    return response.data
  },
}
