import { apiClient } from './client'

/** offline = not connected; unused = not for a week; new = never paired; off = turned off by a platform admin. */
export type DeviceState = 'connected' | 'offline' | 'unused' | 'new' | 'off'

export interface Device {
  id: string
  name: string
  branchId: string
  branchName: string
  state: DeviceState
  lastSyncAt: string | null
  /** Changes made on the website that it doesn't have yet. */
  missing: { total: number; text: string } | null
}

export interface AwayDevice {
  id: string
  name: string
  branchName: string
  state: 'offline' | 'unused'
  lastSyncAt: string
  placeId: string
  placeName: string
  owner: { name: string; email: string | null; phone: string | null } | null
}

export const devicesApi = {
  list: async (): Promise<Device[]> => (await apiClient.get('/admin/devices')).data.devices,
  /** Of all places. Platform admins only. */
  away: async (): Promise<AwayDevice[]> => (await apiClient.get('/admin/devices/away')).data.devices,
}
