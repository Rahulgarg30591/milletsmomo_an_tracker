import type { PoolClient } from 'pg';
import { SUPPLIER_TRACKING_START } from '../services/supplierPaymentService.js';
import { PORTER_PATTERN } from '../utils/porterExpenses.js';

/**
 * Clears last week's day-to-day rows. Anything the supplier statement still
 * needs (unpaid supply days, porter expenses from tracking start) is kept.
 * Runs inside the caller's transaction; scripts/weeklyCleanup.ts is the entry.
 */
export async function runWeeklyCleanup(client: PoolClient): Promise<void> {
  const sundayRow = await client.query<{ lastsunday: string | null }>(`
    SELECT MAX(order_date) AS lastSunday
    FROM daily_closing_stock
    WHERE EXTRACT(DOW FROM order_date) = 0;
  `);
  const lastSunday = sundayRow.rows[0]?.lastsunday ?? null;

  console.log('Deleting orders (cascades to order_items)...');
  await client.query('DELETE FROM orders;');

  // Supply, verification and closing stock rows are what the
  // supplier statement is computed from, so only days already paid to the
  // supplier are cleared; a paid day's figures are frozen in
  // supplier_payment_days. Days before tracking began were settled outside
  // the app. Unpaid days stay until they are paid.
  const PAID = '(order_date < $1::date OR order_date IN (SELECT order_date FROM supplier_payment_days))';
  const start = [SUPPLIER_TRACKING_START];

  console.log('Deleting paid daily_supply_orders (cascades to daily_supply_order_items)...');
  await client.query(`DELETE FROM daily_supply_orders WHERE ${PAID};`, start);

  console.log('Deleting paid supply_order_logs...');
  await client.query(`DELETE FROM supply_order_logs WHERE ${PAID};`, start);

  console.log('Deleting paid supply_verifications...');
  await client.query(`DELETE FROM supply_verifications WHERE ${PAID};`, start);

  if (lastSunday) {
    console.log(`Deleting paid daily_closing_stock, keeping ${lastSunday}...`);
    await client.query(`DELETE FROM daily_closing_stock WHERE order_date <> $2 AND ${PAID};`, [SUPPLIER_TRACKING_START, lastSunday]);
  } else {
    console.log('No prior Sunday found in daily_closing_stock — deleting paid rows.');
    await client.query(`DELETE FROM daily_closing_stock WHERE ${PAID};`, start);
  }

  console.log('Deleting staff_operation_logs...');
  await client.query('DELETE FROM staff_operation_logs;');

  console.log('Deleting client_activity_logs...');
  await client.query('DELETE FROM client_activity_logs;');

  console.log('Deleting daily_payment_settlements...');
  await client.query('DELETE FROM daily_payment_settlements;');

  console.log('Deleting day_expenses (keeping porter from tracking start)...');
  // Porter expenses are the porter figure on the supplier statement, so
  // those from tracking start onward are kept; they are a row a day.
  await client.query(
    'DELETE FROM day_expenses WHERE NOT (order_date >= $1::date AND description ~* $2);',
    [SUPPLIER_TRACKING_START, PORTER_PATTERN],
  );

  // cylinder_refills, staff_leaves, staff_takeaways and the supplier
  // payments are deliberately kept: admin reviews them by month.
}
