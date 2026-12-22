import { apiClient } from './client'
import type { ViewAsSession } from '@/lib/auth/view-as'

export const viewAsApi = {
  start: async (
    tenantId: string,
  ): Promise<{ token: string; place: { id: string; name: string }; session: ViewAsSession }> =>
    (await apiClient.post('/admin/view-as', { tenantId })).data,
  current: async (): Promise<ViewAsSession> => (await apiClient.get('/admin/view-as/current')).data,
  stillHere: async (): Promise<ViewAsSession> => (await apiClient.post('/admin/view-as/still-here')).data,
  fullAccess: async (reason: string): Promise<ViewAsSession> =>
    (await apiClient.post('/admin/view-as/full-access', { reason })).data,
  end: async (): Promise<void> => {
    await apiClient.post('/admin/view-as/end')
  },
}
