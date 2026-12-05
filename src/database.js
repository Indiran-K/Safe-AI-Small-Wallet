'use strict';

const { DatabaseSync } = require('node:sqlite');

function createDatabase(databasePath) {
  const database = new DatabaseSync(databasePath);
  database.exec('PRAGMA busy_timeout = 3000');
  database.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY,
      balance_paise INTEGER NOT NULL DEFAULT 0 CHECK (balance_paise >= 0)
    )
  `);
  database.exec(`
    CREATE TABLE IF NOT EXISTS idempotency_requests (
      key TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_body TEXT NOT NULL
    )
  `);
  return database;
}

module.exports = { createDatabase };
