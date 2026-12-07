const { Pool } = require('pg');
const { AsyncLocalStorage } = require('node:async_hooks');

const database = new Pool({ connectionString: process.env.DATABASE_URL });
database.on('error', (error) => console.error('Unexpected PostgreSQL pool error:', error));
const transaction = new AsyncLocalStorage();

const pool = {
  query: (...args) => (transaction.getStore() || database).query(...args),
  end: () => database.end(),
  async connect() {
    const client = transaction.getStore();
    if (!client) return database.connect();
    // Dashboard writes enclose the shared handler transaction and its Discord job.
    return {
      query(sql, ...args) {
        const savepoint = {
          BEGIN: 'SAVEPOINT shared_handler',
          COMMIT: 'RELEASE SAVEPOINT shared_handler',
          ROLLBACK: 'ROLLBACK TO SAVEPOINT shared_handler',
        };
        return client.query(savepoint[sql] || sql, ...args);
      },
      release() {},
    };
  },
};

async function withTransaction(run) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const result = await transaction.run(client, run);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { pool, withTransaction };
