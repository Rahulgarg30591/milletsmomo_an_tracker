import { withTransaction, closePool } from '../src/db/pool.js';
import { runWeeklyCleanup } from '../src/db/weeklyCleanup.js';

async function main() {
  try {
    await withTransaction(runWeeklyCleanup);
    console.log('Weekly cleanup complete.');
  } finally {
    await closePool();
  }
}

main().catch((err) => {
  console.error('Weekly cleanup failed:', err);
  process.exit(1);
});
