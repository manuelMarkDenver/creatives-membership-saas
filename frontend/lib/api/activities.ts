import { apiClient } from './client'

/**
 * Settings → Activities. Every place has the two defaults IN and OUT (what a plain tap in / out is
 * called: renamable, never removed) and its own custom activities (what a person who is IN can pick
 * on the tablet). Rows are never deleted: Remove hides one (archived) and Restore brings it back.
 */
export interface Activity {
  id: string
  /** Stable slug made at creation ("coffee-break"); never changes on rename. "in" / "out" for the defaults. */
  code: string
  kind: 'DEFAULT' | 'CUSTOM'
  name: string
  /** Defaults only: the name "Revert to default" restores. */
  defaultName: string | null
  sortOrder: number
  /** Removed (custom only). */
  archived: boolean
  /** Shown on its button on the tablet. */
  pictureUrl: string | null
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
  /** archived: true = Remove, false = Restore (a name may come with it when the old one is taken). */
  async update(id: string, patch: { name?: string; archived?: boolean }): Promise<Activity> {
    const response = await apiClient.patch(`/admin/activities/${id}`, patch)
    return response.data
  },
  /** Defaults only: the name back to IN / OUT. */
  async revert(id: string): Promise<Activity> {
    const response = await apiClient.post(`/admin/activities/${id}/revert`)
    return response.data
  },
  async setPicture(id: string, file: File): Promise<Activity> {
    const form = new FormData()
    form.append('picture', file)
    const response = await apiClient.post(`/admin/activities/${id}/picture`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    return response.data
  },
  async removePicture(id: string): Promise<Activity> {
    const response = await apiClient.delete(`/admin/activities/${id}/picture`)
    return response.data
  },
  async reorder(ids: string[]): Promise<Activity[]> {
    const response = await apiClient.put('/admin/activities/order', { ids })
    return response.data
  },
}

/** The restore was refused because an active activity (or IN / OUT) now has this one's name. */
export function isNameTaken(error: unknown): boolean {
  const e = error as { response?: { status?: number; data?: { error?: string } } }
  return e?.response?.status === 409 && e.response.data?.error === 'NAME_TAKEN'
}
