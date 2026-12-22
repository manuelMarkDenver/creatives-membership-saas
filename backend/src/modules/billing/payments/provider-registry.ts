import { Injectable } from '@nestjs/common';
import type { PaymentProvider } from './payment-provider';
import { PaymongoProvider } from './paymongo.provider';

/**
 * WHO TAKES THE MONEY, by the place's country. The one place this is decided.
 *
 * To add a provider (Paddle for places outside the Philippines): write paddle.provider.ts, add it to
 * `providers` below, and point OTHER_COUNTRIES at 'paddle'.
 */
const BY_COUNTRY: Record<string, string> = { PH: 'paymongo' };
const OTHER_COUNTRIES: string | null = null;

@Injectable()
export class ProviderRegistry {
  private readonly providers: Map<string, PaymentProvider>;

  constructor(paymongo: PaymongoProvider) {
    const providers: PaymentProvider[] = [paymongo];
    this.providers = new Map(providers.map((p) => [p.key, p]));
  }

  /**
   * The provider that makes checkouts for places in this country. Null = by hand: a super admin
   * pastes a link or the place follows the "How to pay" text, and a super admin marks it paid.
   * That is also what happens when the provider's keys are missing.
   */
  forCountry(country: string): PaymentProvider | null {
    const key = BY_COUNTRY[country.toUpperCase()] ?? OTHER_COUNTRIES;
    const provider = key ? this.providers.get(key) : undefined;
    return provider?.isConfigured() ? provider : null;
  }

  byKey(key: string): PaymentProvider | undefined {
    return this.providers.get(key);
  }

  anyConfigured(): boolean {
    return [...this.providers.values()].some((p) => p.isConfigured());
  }
}
