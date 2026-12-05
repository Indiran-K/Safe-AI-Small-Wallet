const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createApp } = require('../server');

let server, dir, base;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'wallet-test-'));
  server = createApp(join(dir, 'wallet.db'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterEach(async () => {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});
async function request(path, body, idempotencyKey) {
  const method = body === undefined ? 'GET' : 'POST';
  const requestBody = body === undefined ? undefined : JSON.stringify(body);
  const options = requestBody === undefined ? {} : {
    method,
    headers: {
      'content-type': 'application/json',
      ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey })
    },
    body: requestBody
  };
  const response = await fetch(base + path, options);
  const responseBody = await response.json();

  // Print each request and its response together, including concurrent requests.
  console.log(
    `\nRequest:  ${method} ${path}${idempotencyKey === undefined ? '' : ` [Idempotency-Key: ${idempotencyKey}]`}${requestBody === undefined ? '' : ` ${requestBody}`}\n` +
    `Response: ${response.status} ${JSON.stringify(responseBody)}`
  );
  return { status: response.status, body: responseBody };
}
async function account() { return (await request('/accounts', {})).body.id; }
async function balance(id) { return (await request(`/accounts/${id}/balance`)).body.balance_paise; }

test('a successful transfer moves paise between accounts', async () => {
  const from = await account(), to = await account();
  assert.equal((await request(`/accounts/${from}/deposits`, { amount_paise: 1000 })).status, 200);
  const result = await request('/transfers', { from_account_id: from, to_account_id: to, amount_paise: 300 });
  assert.equal(result.status, 200);
  assert.equal(await balance(from), 700);
  assert.equal(await balance(to), 300);
});

test('an insufficient-funds transfer changes neither balance', async () => {
  const from = await account(), to = await account();
  await request(`/accounts/${from}/deposits`, { amount_paise: 100 });
  const result = await request('/transfers', { from_account_id: from, to_account_id: to, amount_paise: 101 });
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'insufficient_funds');
  assert.equal(await balance(from), 100);
  assert.equal(await balance(to), 0);
});

test('invalid amounts and missing accounts are rejected', async () => {
  const id = await account();
  for (const amount of [0, -1, 1.5, '10', true, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await request(`/accounts/${id}/deposits`, { amount_paise: amount })).status, 400);
  }
  assert.equal((await request('/accounts/999/balance')).status, 404);
  assert.equal((await request('/transfers', { from_account_id: id, to_account_id: id, amount_paise: 1 })).status, 400);
  assert.equal(await balance(id), 0);
});

test('balance limit is enforced without changing the balance', async () => {
  const id = await account();
  assert.equal((await request(`/accounts/${id}/deposits`, { amount_paise: Number.MAX_SAFE_INTEGER })).status, 200);
  assert.equal((await request(`/accounts/${id}/deposits`, { amount_paise: 1 })).body.error, 'balance_limit_exceeded');
  assert.equal(await balance(id), Number.MAX_SAFE_INTEGER);
});

test('balances survive closing and reopening the database', async () => {
  const id = await account();
  await request(`/accounts/${id}/deposits`, { amount_paise: 456 });
  await new Promise(resolve => server.close(resolve));
  server = createApp(join(dir, 'wallet.db'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await balance(id), 456);
});

test('competing transfers cannot spend the same funds twice', async () => {
  const from = await account(), first = await account(), second = await account();
  await request(`/accounts/${from}/deposits`, { amount_paise: 100 });
  const results = await Promise.all([first, second].map(to => request('/transfers', {
    from_account_id: from, to_account_id: to, amount_paise: 80
  })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const balances = await Promise.all([from, first, second].map(balance));
  assert.deepEqual(balances.slice(1).sort((a, b) => a - b), [0, 80]);
  assert.equal(balances[0], 20);
  assert.equal(balances.reduce((sum, value) => sum + value, 0), 100);
});

test('repeated account creation and deposits replay their original responses', async () => {
  const first = await request('/accounts', {}, 'create-1');
  const replay = await request('/accounts', {}, 'create-1');
  assert.deepEqual(replay, first);
  const id = first.body.id;
  const deposit = await request(`/accounts/${id}/deposits`, { amount_paise: 50 }, 'deposit-1');
  assert.deepEqual(await request(`/accounts/${id}/deposits`, { amount_paise: 50 }, 'deposit-1'), deposit);
  assert.equal(await balance(id), 50);
});

test('concurrent duplicate transfers apply only once and replay after restart', async () => {
  const from = await account(), to = await account();
  await request(`/accounts/${from}/deposits`, { amount_paise: 100 });
  const body = { from_account_id: from, to_account_id: to, amount_paise: 30 };
  const [first, second] = await Promise.all([
    request('/transfers', body, 'transfer-1'), request('/transfers', body, 'transfer-1')
  ]);
  assert.equal(first.status, 200);
  assert.deepEqual(second, first);
  await new Promise(resolve => server.close(resolve));
  server = createApp(join(dir, 'wallet.db'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  assert.deepEqual(await request('/transfers', body, 'transfer-1'), first);
  assert.equal(await balance(from), 70);
  assert.equal(await balance(to), 30);
});

test('reusing a key with a different request is rejected', async () => {
  const id = await account();
  await request(`/accounts/${id}/deposits`, { amount_paise: 50 }, 'same-key');
  const result = await request(`/accounts/${id}/deposits`, { amount_paise: 60 }, 'same-key');
  assert.equal(result.status, 409);
  assert.equal(result.body.error, 'idempotency_key_conflict');
  assert.equal((await request('/accounts', {}, 'same-key')).status, 409);
  assert.equal(await balance(id), 50);
});

test('JSON field order does not change the identity of a request', async () => {
  const from = await account(), to = await account();
  await request(`/accounts/${from}/deposits`, { amount_paise: 40 });
  const first = await request('/transfers', {
    from_account_id: from, to_account_id: to, amount_paise: 10
  }, 'order-key');
  const replay = await request('/transfers', {
    amount_paise: 10, to_account_id: to, from_account_id: from
  }, 'order-key');
  assert.deepEqual(replay, first);
  assert.equal(await balance(from), 30);
});

test('failed requests do not reserve keys, and invalid keys are rejected', async () => {
  const from = await account(), to = await account();
  const body = { from_account_id: from, to_account_id: to, amount_paise: 10 };
  assert.equal((await request('/transfers', body, 'retry-key')).status, 409);
  await request(`/accounts/${from}/deposits`, { amount_paise: 10 });
  assert.equal((await request('/transfers', body, 'retry-key')).status, 200);
  assert.equal((await request('/accounts', {}, 'x'.repeat(129))).status, 400);
  assert.equal(await balance(from), 0);
  assert.equal(await balance(to), 10);
});
