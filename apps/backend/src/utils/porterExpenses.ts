/**
 * Porter charges come from the day's expenses: staff pay the delivery porter
 * from the till and write it down as an expense. Millets Momo reimburses it by
 * taking it off the supplier bill.
 *
 * Staff write it as "Porter", sometimes with a typo or a mark ("Porterr",
 * "porter*", "Porter 10 upi"), and when paying for an earlier day they add
 * that day's date ("Porter 29/11" entered on 30 Nov).
 */

/** Matches an expense that is a porter charge. Used in SQL too, as a POSIX regex. */
export const PORTER_PATTERN = '^\\s*porter';

const PORTER_RE = /^\s*porter/i;

/** How far back a date written in the description may point. */
export const MAX_PORTER_LOOKBACK_DAYS = 7;

/** True when an expense description is a porter charge. */
export function isPorterExpense(description: string): boolean {
  return PORTER_RE.test(description);
}

function isoDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

/**
 * The supply day a porter expense belongs to: the date written in its
 * description (day/month, separated by / or -; not ".", which reads as a
 * quantity like "1.5") when that is a real date on
 * or up to a week before the day the expense was entered, otherwise the day it
 * was entered. The year is the entry's year, or the year before when the
 * written month is later in the year (a December porter entered in January).
 */
export function porterDate(description: string, enteredOn: string): string {
  const m = description.match(/(?<!\d)(\d{1,2})\s*[/-]\s*(\d{1,2})(?![\d.])/);
  if (!m) return enteredOn;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const enteredYear = Number(enteredOn.slice(0, 4));
  const enteredMonth = Number(enteredOn.slice(5, 7));
  const year = month > enteredMonth ? enteredYear - 1 : enteredYear;
  const written = isoDate(year, month, day);
  if (!written) return enteredOn;
  const back = daysBetween(written, enteredOn);
  return back >= 0 && back <= MAX_PORTER_LOOKBACK_DAYS ? written : enteredOn;
}
