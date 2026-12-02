import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors';
import { execute, query } from '../db/pool';

export interface User {
  id: string;
  name: string;
  createdAt: string;
}

interface UserRow {
  id: string;
  name: string;
  created_at: Date;
}

const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, createdAt: r.created_at.toISOString() });

export async function createUser(name: string): Promise<User> {
  const id = randomUUID(); // MySQL has no RETURNING, so ids are generated in the app
  await execute('INSERT INTO users (id, name) VALUES (?, ?)', [id, name]);
  return getUser(id);
}

export async function getUser(id: string): Promise<User> {
  const rows = await query<UserRow>('SELECT id, name, created_at FROM users WHERE id = ?', [id]);
  const row = rows[0];
  if (!row) throw new HttpError(404, 'User not found');
  return toUser(row);
}

export async function assertUsersExist(ids: string[]): Promise<void> {
  const unique = [...new Set(ids)];
  const rows = await query<{ id: string }>('SELECT id FROM users WHERE id IN (?)', [unique]);
  if (rows.length !== unique.length) {
    const found = new Set(rows.map((r) => r.id));
    const missing = unique.filter((id) => !found.has(id));
    throw new HttpError(404, `User(s) not found: ${missing.join(', ')}`);
  }
}
