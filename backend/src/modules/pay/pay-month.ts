import {
  addDays,
  dayNumber,
  daysIn,
  lastDayOf,
  Period,
  periodOf,
  PeriodSetting,
} from './pay-periods';

/**
 * Benefits are per month, pay is per period. Which month a period is for, and where in it:
 * - A period belongs to the month its last day is in. The week of Dec 28 to Jan 3 is for January, so
 *   December has the weeks that end in it, and the last of those is the one before.
 * - Own dates have no next period to look at. It is taken as the month's last when another one just as long
 *   would end in the next month. The page shows it and it can be changed, because it is a guess.
 */
export interface MonthPlace {
  month: string;
  isLast: boolean;
  /** How far the month is after this period: 1 of 2. Own dates: by days, 15 of 31. */
  done: number;
  of: number;
  /** First day of the month's first period. */
  startsOn: string;
}

export function placeInMonth(setting: PeriodSetting, period: Period): MonthPlace {
  const month = period.to.slice(0, 7);
  const first = `${month}-01`;
  const last = lastDayOf(month);
  const whole: Period[] = [];
  let next = periodOf(setting, first);
  while (next && next.to <= last) {
    whole.push(next);
    next = periodOf(setting, addDays(next.to, 1));
  }
  if (!whole.length)
    return {
      month,
      isLast: addDays(period.to, daysIn(period)) > last,
      done: Number(period.to.slice(8)),
      of: Number(last.slice(8)),
      startsOn: first,
    };
  // A period cut short by a locked one counts as the whole one it is part of
  const at = whole.findIndex((p) => p.to >= period.to);
  const done = at < 0 ? whole.length : at + 1;
  return {
    month,
    isLast: done === whole.length,
    done,
    of: whole.length,
    startsOn: whole[0].from,
  };
}

/** Days from `from` up to and including `to` that `counts`, as stretches. */
export function stretches(
  from: string,
  to: string,
  counts: (date: string) => boolean,
): Period[] {
  const found: Period[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (!counts(date)) continue;
    const open = found.at(-1);
    if (open && dayNumber(date) - dayNumber(open.to) === 1) open.to = date;
    else found.push({ from: date, to: date });
  }
  return found;
}
