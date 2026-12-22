import { apiClient } from './client'

/** Money that came in online but could not be put on an invoice. */
export interface PaymentProblem {
  id: string
  provider: string
  reference: string
  amount: number
  currency: string
  method: string | null
  problem: string
  createdAt: string
  tenantId: string | null
  placeName: string | null
  invoiceNumber: number | null
  invoiceAmount: number | null
}

/** Super admins only. */
export const paymentsAdminApi = {
  setLink: (invoiceId: string, link: string | null): Promise<{ paymentLink: string | null }> =>
    apiClient.put(`/admin/billing/invoices/${invoiceId}/payment-link`, { link }).then((r) => r.data),
  getHowToPay: (): Promise<{ text: string }> => apiClient.get('/admin/billing/how-to-pay').then((r) => r.data),
  setHowToPay: (text: string): Promise<{ text: string }> =>
    apiClient.put('/admin/billing/how-to-pay', { text }).then((r) => r.data),
  problems: (): Promise<PaymentProblem[]> => apiClient.get('/admin/billing/payment-problems').then((r) => r.data),
  resolve: (id: string) => apiClient.post(`/admin/billing/payment-problems/${id}/resolve`).then((r) => r.data),
}
