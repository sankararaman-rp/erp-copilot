// npm run seed        → load sample ERP data, create demo users if none exist
// npm run seed:reset  → also reset users, permissions and the audit log
const { connect, close } = require('../server/db');
const { seedErpData, seedUsers, seedPolicy } = require('../server/seed-lib');

(async () => {
  const reset = process.argv.includes('--reset');
  try {
    const db = await connect();
    console.log('ERP collections:', await seedErpData(db));
    const n = await seedUsers(db, { reset });
    console.log(n ? `Created ${n} demo users` : 'Users already exist (use --reset to recreate them)');
    await seedPolicy(db, { reset });
    if (reset) await db.collection('audit_log').deleteMany({});
    console.log('Done.');
  } catch (e) {
    console.error('Seeding failed:', e.message);
    process.exitCode = 1;
  } finally {
    await close();
  }
})();
