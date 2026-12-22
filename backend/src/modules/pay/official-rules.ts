import { Injectable } from '@nestjs/common';
import { OFFICIAL_BENEFITS, type OfficialRule } from './contribution-tables';

export type OfficialKey = keyof typeof OFFICIAL_BENEFITS;
export const OFFICIAL_KEYS = Object.keys(OFFICIAL_BENEFITS) as OfficialKey[];

/**
 * Where the official rates come from. Only confirmed ones. Until the list kept by the super admin is there
 * (modules/official-rates), they are the ones in contribution-tables.ts. To swap, in pay.module.ts:
 *   { provide: OfficialRules, useExisting: OfficialRatesService }
 */
@Injectable()
export class OfficialRules {
  rulesFor(key: OfficialKey): Promise<OfficialRule[]> {
    return Promise.resolve(OFFICIAL_BENEFITS[key].rules);
  }
}
