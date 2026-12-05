'use strict';

const { readJsonBody, sendJson } = require('../http');
const { createHash } = require('node:crypto');
const { ApiError } = require('../errors');

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key =>
      `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function createWalletController(walletService) {
  function respondToMutation(request, response, body, status, operation) {
    const keys = request.headersDistinct['idempotency-key'];
    if (keys && keys.length !== 1) {
      throw new ApiError(400, 'invalid_idempotency_key', 'Provide only one Idempotency-Key header.');
    }
    const path = new URL(request.url, 'http://localhost').pathname;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([request.method, path, canonicalJson(body)]))
      .digest('hex');
    const result = walletService.executeIdempotent(keys?.[0], fingerprint, status, operation);
    sendJson(response, result.status, result.body);
  }

  async function createAccount(request, response) {
    const body = await readJsonBody(request);
    respondToMutation(request, response, body, 201, () => walletService.createAccount());
  }

  async function getBalance(request, response, accountId) {
    sendJson(response, 200, walletService.getBalance(Number(accountId)));
  }

  async function deposit(request, response, accountId) {
    const body = await readJsonBody(request);
    respondToMutation(request, response, body, 200,
      () => walletService.deposit(Number(accountId), body.amount_paise));
  }

  async function transfer(request, response) {
    const body = await readJsonBody(request);
    respondToMutation(request, response, body, 200, () => walletService.transfer(
      body.from_account_id, body.to_account_id, body.amount_paise
    ));
  }

  return { createAccount, getBalance, deposit, transfer };
}

module.exports = { createWalletController };
