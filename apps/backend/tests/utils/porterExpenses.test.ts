import { describe, it, expect } from 'vitest';
import { isPorterExpense, porterDate } from '../../src/utils/porterExpenses.js';

describe('isPorterExpense', () => {
  it.each(['Porter', 'porter', 'PORTER', ' Porter', 'Porter*', 'porter*', 'Porterr', 'Porter 29/11', 'Porter 10 upi'])(
    'counts %j',
    (d) => expect(isPorterExpense(d)).toBe(true),
  );
  it.each(['Water', 'Tea porter', 'Rohit', 'Por', ''])('ignores %j', (d) => expect(isPorterExpense(d)).toBe(false));
});

describe('porterDate', () => {
  it('is the day entered when no date is written', () => {
    expect(porterDate('Porter', '2026-12-05')).toBe('2026-12-05');
  });

  it('follows a day/month written in the description', () => {
    expect(porterDate('Porter 29/11', '2026-11-30')).toBe('2026-11-29');
    expect(porterDate('Porter 30/11', '2026-11-30')).toBe('2026-11-30');
    expect(porterDate('porter 3-12', '2026-12-05')).toBe('2026-12-03');
  });

  it('takes the previous year for a December porter entered in January', () => {
    expect(porterDate('Porter 31/12', '2027-01-02')).toBe('2026-12-31');
  });

  it('ignores a date in the future or more than a week back', () => {
    expect(porterDate('Porter 10/12', '2026-12-05')).toBe('2026-12-05');
    expect(porterDate('Porter 20/11', '2026-12-05')).toBe('2026-12-05');
  });

  it('ignores numbers that are not a date', () => {
    expect(porterDate('Porter 10 upi', '2026-12-05')).toBe('2026-12-05');
    expect(porterDate('Porter 31/02', '2026-03-01')).toBe('2026-03-01');
    expect(porterDate('Porter 5/13', '2026-12-05')).toBe('2026-12-05');
    expect(porterDate('porter 1.5 kg', '2026-05-03')).toBe('2026-05-03');
    expect(porterDate('porter 03.12', '2026-12-05')).toBe('2026-12-05');
    expect(porterDate('porter 101/5', '2026-05-03')).toBe('2026-05-03');
  });
});
