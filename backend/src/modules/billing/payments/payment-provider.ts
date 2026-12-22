/**
 * What a payment company must be able to do for us. One file per company implements this
 * (paymongo.provider.ts); provider-registry.ts decides which one a place uses.
 */
export interface CheckoutInput {
  invoiceId: string;
  /** Shown to the payer and in the provider's dashboard, e.g. "TAP1K-3-1a2b3c4d". */
  reference: string;
  title: string;
  /** In the smallest unit: centavos for PHP. */
  amountMinor: number;
  currency: string;
  /** Where the payer lands afterwards. Coming back never counts as paid: only the webhook does. */
  successUrl: string;
  cancelUrl: string;
}

export interface CreatedCheckout {
  externalId: string;
  url: string;
}

/**
 * open: can still be paid. processing: a payment is under way. closed: can't be paid any more
 * (or the provider doesn't know it).
 */
export type CheckoutState = 'open' | 'processing' | 'paid' | 'closed';

/** A payment that went through, read from a webhook whose signature was right. */
export interface ReportedPayment {
  checkoutId: string;
  /** It carries our own mark. The account is shared, so other products' payments come by too. */
  ours: boolean;
  /** The invoice id we sent along when making the checkout, if it is there. */
  invoiceId: string | null;
  paymentId: string;
  amountMinor: number;
  currency: string;
  /** For people: "GCash", "Card"... */
  method: string;
}

export interface IncomingWebhook {
  rawBody: Buffer;
  header: (name: string) => string | undefined;
  now: Date;
}

export interface PaymentProvider {
  readonly key: string;
  /** All its keys are set. A provider that isn't configured is never used. */
  isConfigured(): boolean;
  createCheckout(input: CheckoutInput): Promise<CreatedCheckout>;
  checkoutState(externalId: string): Promise<CheckoutState>;
  /** Makes the checkout impossible to pay, if it still can be. Returns how it ended up. */
  closeCheckout(externalId: string): Promise<CheckoutState>;
  /**
   * Checks the signature, then reads the payment. Null: a real message we have no use for.
   * Throws WebhookRefused when the signature is missing or wrong, or can't be checked.
   */
  readWebhook(webhook: IncomingWebhook): ReportedPayment | null;
}

export class WebhookRefused extends Error {
  constructor(
    message: string,
    /** False: our side isn't set up, so the provider should try again later. */
    readonly theirFault = true,
  ) {
    super(message);
  }
}
