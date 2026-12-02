import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createConnection } from 'mysql2/promise';
import { config } from '../config';

async function main(): Promise<void> {
  const sql = readFileSync(path.resolve(__dirname, '../../schema.sql'), 'utf8');
  // multipleStatements is enabled only for this one-off migration connection.
  const conn = await createConnection({ uri: config.DATABASE_URL, multipleStatements: true });
  await conn.query(sql);
  await conn.end();
  console.log('Migration complete');
}

main().catch((err: unknown) => {
  console.error('Migration failed', err);
  process.exit(1);
});
