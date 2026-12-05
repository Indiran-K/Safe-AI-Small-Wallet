'use strict';

const { ApiError } = require('../errors');
const MAX_BALANCE = Number.MAX_SAFE_INTEGER;

function requirePositiveInteger(value, fieldName) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ApiError(400, 'invalid_request',
      `${fieldName} must be a positive integer no greater than ${MAX_BALANCE}.`);
  }
  return value;
}

function createWalletService(database) {
  let transactionActive = false;
  function findAccount(accountId) {
    const account = database.prepare(
      'SELECT id, balance_paise FROM accounts WHERE id = ?'
    ).get(accountId);
    if (!account) {
      throw new ApiError(404, 'account_not_found', 'Account not found.');
    }
    return account;
  }

  function inTransaction(operation) {
    // An idempotent operation already owns the outer transaction.
    if (transactionActive) return operation();
    database.exec('BEGIN IMMEDIATE');
    transactionActive = true;
    try {
      const result = operation();
      database.exec('COMMIT');
      return result;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    } finally {
      transactionActive = false;
    }
  }

  function executeIdempotent(key, fingerprint, status, operation) {
    if (key === undefined) return { status, body: operation() };

    if (!/^[\x21-\x7e]{1,128}$/.test(key)) {
      throw new ApiError(400, 'invalid_idempotency_key',
        'Idempotency-Key must contain 1 to 128 visible ASCII characters without spaces.');
    }

    return inTransaction(() => {
      const existing = database.prepare(
        'SELECT fingerprint, response_status, response_body FROM idempotency_requests WHERE key = ?'
      ).get(key);
      if (existing) {
        if (existing.fingerprint !== fingerprint) {
          throw new ApiError(409, 'idempotency_key_conflict',
            'Idempotency-Key was already used for a different request.');
        }
        return { status: existing.response_status, body: JSON.parse(existing.response_body) };
      }

      const body = operation();
      database.prepare(`
        INSERT INTO idempotency_requests (key, fingerprint, response_status, response_body)
        VALUES (?, ?, ?, ?)
      `).run(key, fingerprint, status, JSON.stringify(body));
      return { status, body };
    });
  }

  function ensureCanCredit(balance, amount) {
    if (amount > MAX_BALANCE - balance) {
      throw new ApiError(409, 'balance_limit_exceeded', 'Balance limit exceeded.');
    }
  }

  function createAccount() {
    const result = database.prepare('INSERT INTO accounts DEFAULT VALUES').run();
    return { id: Number(result.lastInsertRowid), balance_paise: 0 };
  }

  function getBalance(accountId) {
    requirePositiveInteger(accountId, 'account id');
    const account = findAccount(accountId);
    return { account_id: accountId, balance_paise: account.balance_paise };
  }

  function deposit(accountId, amount) {
    requirePositiveInteger(accountId, 'account id');
    requirePositiveInteger(amount, 'amount_paise');
    return inTransaction(() => {
      const account = findAccount(accountId);
      ensureCanCredit(account.balance_paise, amount);
      database.prepare(
        'UPDATE accounts SET balance_paise = balance_paise + ? WHERE id = ?'
      ).run(amount, accountId);
      return getBalance(accountId);
    });
  }

  function transfer(fromAccountId, toAccountId, amount) {
    requirePositiveInteger(fromAccountId, 'from_account_id');
    requirePositiveInteger(toAccountId, 'to_account_id');
    requirePositiveInteger(amount, 'amount_paise');
    if (fromAccountId === toAccountId) {
      throw new ApiError(400, 'invalid_request', 'Accounts must be different.');
    }

    return inTransaction(() => {
      findAccount(fromAccountId);
      const recipient = findAccount(toAccountId);
      ensureCanCredit(recipient.balance_paise, amount);
      const debit = database.prepare(`
        UPDATE accounts SET balance_paise = balance_paise - ?
        WHERE id = ? AND balance_paise >= ?
      `).run(amount, fromAccountId, amount);
      if (debit.changes === 0) {
        throw new ApiError(409, 'insufficient_funds', 'The sender does not have enough funds.');
      }
      database.prepare(
        'UPDATE accounts SET balance_paise = balance_paise + ? WHERE id = ?'
      ).run(amount, toAccountId);
      return {
        from_account_id: fromAccountId,
        from_balance_paise: findAccount(fromAccountId).balance_paise,
        to_account_id: toAccountId,
        to_balance_paise: findAccount(toAccountId).balance_paise
      };
    });
  }

  return { createAccount, getBalance, deposit, transfer, executeIdempotent };
}

module.exports = { createWalletService };
