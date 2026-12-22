/** The name our visits go by, also in a robots.txt. */
export const PROGRAM = 'OfficialRatesCheck';
const isOurs = (agent: string) => agent.toLowerCase() === PROGRAM.toLowerCase();

/** What a robots.txt says about one page: our own rules if it names us, else those for all. The longest that fits wins. */
export function robotsAllow(robots: string, path: string): boolean {
  const rules = { all: [] as Rule[], ours: [] as Rule[] };
  let agents: string[] = [];
  let inRules = false;
  let isNamed = false;
  for (const line of robots.slice(0, 100_000).split(/\r?\n/)) {
    const [name, ...rest] = line.split('#')[0].split(':');
    const key = name.trim().toLowerCase();
    const value = rest.join(':').trim();
    if (key === 'user-agent') {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value);
      isNamed ||= isOurs(value);
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true;
      if (!value) continue; // "Disallow:" forbids nothing
      const rule = { allow: key === 'allow', path: value };
      if (agents.some(isOurs)) rules.ours.push(rule);
      if (agents.includes('*')) rules.all.push(rule);
    }
  }
  const [best] = (isNamed ? rules.ours : rules.all)
    .filter((r) => fits(r.path, path))
    .sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
  return best?.allow ?? true;
}

interface Rule {
  allow: boolean;
  path: string;
}

/** `*` is anything, a `$` at the end is the end. Goes through once, so no rule can make it slow. */
function fits(rule: string, path: string): boolean {
  const toEnd = rule.endsWith('$');
  const [start, ...parts] = (toEnd ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(start)) return false;
  let at = start.length;
  for (const part of parts) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !toEnd || at === path.length || (parts.length > 0 && path.endsWith(parts[parts.length - 1]));
}
