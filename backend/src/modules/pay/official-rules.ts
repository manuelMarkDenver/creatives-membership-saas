import { OFFICIAL_BENEFITS, type OfficialRule } from './contribution-tables';

export type OfficialKey = keyof typeof OFFICIAL_BENEFITS;
export const OFFICIAL_KEYS = Object.keys(OFFICIAL_BENEFITS) as OfficialKey[];

/**
 * Where the official rates come from: only confirmed ones, from the list the super admin keeps
 * (modules/official-rates, wired in pay.module.ts).
 */
export abstract class OfficialRules {
  abstract rulesFor(key: OfficialKey): Promise<OfficialRule[]>;
}
