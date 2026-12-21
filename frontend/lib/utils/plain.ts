/** 'PAYMENT_RECEIVED' and "Payment received" both read as "Payment received". */
export const plain = (code: string) => {
  const text = code.replace(/_/g, ' ')
  return text.charAt(0).toUpperCase() + (/[a-z]/.test(text) ? text.slice(1) : text.slice(1).toLowerCase())
}
