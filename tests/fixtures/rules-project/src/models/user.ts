import { Pool } from 'pg';

const pool = new Pool();
export function findUser(id: number) {
  return pool.query('SELECT id FROM users WHERE id = $1', [id]);
}
