import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient } from '@/lib/api/client'
import { apiError } from '@/lib/hooks/use-staff'

/** `days` fills in how long the plan lasts when the kind is picked. */
export const PLAN_KINDS: { value: string; label: string; days?: number }[] = [
  { value: 'DAY_PASS', label: 'Day pass', days: 1 },
  { value: 'WEEKLY', label: 'Weekly', days: 7 },
  { value: 'MONTHLY', label: 'Monthly', days: 30 },
  { value: 'QUARTERLY', label: 'Quarterly', days: 90 },
  { value: 'SEMI_ANNUAL', label: 'Half a year', days: 180 },
  { value: 'ANNUAL', label: 'Yearly', days: 365 },
  { value: 'UNLIMITED', label: 'Unlimited' },
  { value: 'STUDENT', label: 'Student' },
  { value: 'SENIOR', label: 'Senior' },
  { value: 'CORPORATE', label: 'Corporate' },
]

export interface Plan {
  id: string
  name: string
  description: string | null
  /** A decimal, sent as text. */
  price: string | number
  duration: number
  type: string
  benefits: string[]
  isActive: boolean
  memberCount: number
  isDeleted: boolean
}

export interface PlanInput {
  name: string
  description: string
  price: number
  duration: number
  type: string
  benefits: string[]
}

/** Older plans hold their benefits as text or as `{ features: [] }`. */
function toLines(value: unknown): string[] {
  if (typeof value === 'string') {
    try {
      return toLines(JSON.parse(value))
    } catch {
      return value ? [value] : []
    }
  }
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && !!v)
  if (value && typeof value === 'object') return toLines((value as { features?: unknown }).features ?? [])
  return []
}

export function planError(error: unknown, fallback: string): string {
  const message = apiError(error, fallback)
  if (/already exists/i.test(message)) return 'Another plan already has this name. Pick a different one.'
  if (/active subscriptions/i.test(message)) return 'People are on this plan, so it can\'t be deleted. Stop selling it instead.'
  return message
}

/** Every plan of the signed-in person's place, deleted ones too. */
export function usePlans(enabled: boolean) {
  return useQuery({
    queryKey: ['membership-plans', 'with-deleted'],
    queryFn: async (): Promise<Plan[]> => {
      const { data } = await apiClient.get('/gym/membership-plans', { params: { includeDeleted: true } })
      return (data.data as Plan[]).map((plan) => ({ ...plan, benefits: toLines(plan.benefits) }))
    },
    enabled,
  })
}

export function usePlanActions() {
  const queryClient = useQueryClient()
  const onSettled = () => queryClient.invalidateQueries({ queryKey: ['membership-plans'] })
  return {
    save: useMutation({
      mutationFn: ({ id, data }: { id?: string; data: PlanInput }) =>
        id ? apiClient.patch(`/gym/membership-plans/${id}`, data) : apiClient.post('/gym/membership-plans', data),
      onSettled,
    }),
    toggle: useMutation({
      mutationFn: (id: string) => apiClient.patch(`/gym/membership-plans/${id}/toggle-status`),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: ({ id, reason }: { id: string; reason: string }) =>
        apiClient.post(`/gym/membership-plans/${id}/soft-delete`, { reason: reason || 'No reason given' }),
      onSettled,
    }),
    restore: useMutation({
      mutationFn: (id: string) =>
        apiClient.post(`/gym/membership-plans/${id}/restore`, { reason: 'Brought back from the Plans page' }),
      onSettled,
    }),
  }
}
