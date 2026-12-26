import { createDb } from './db.js';
import { createApp } from './app.js';
import { seed } from './seed.js';

const { PORT = 4000, JWT_SECRET, DATABASE_URL, NODE_ENV, SEED_DEMO, DEMO_PASSWORD } = process.env;
const production = NODE_ENV === 'production';
if (production && (!DATABASE_URL || (JWT_SECRET?.length ?? 0) < 32)) {
  console.error('Production needs DATABASE_URL and a JWT_SECRET of at least 32 characters.');
  process.exit(1);
}
const db = await createDb();
if (SEED_DEMO !== 'false' && (await seed(db, DEMO_PASSWORD || undefined))) console.log('Demo data created.');

const app = createApp(db, { jwtSecret: JWT_SECRET || 'local-development-only', production });
const server = app.listen(PORT, () => console.log(`API ready on http://localhost:${PORT}`));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => server.close(async () => { await db.close(); process.exit(0); }));
