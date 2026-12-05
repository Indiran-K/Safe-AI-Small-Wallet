'use strict';

const { ApiError } = require('../errors');

function createWalletRouter(controller) {
  return async function route(request, response) {
    const path = new URL(request.url, 'http://localhost').pathname;
    const balanceMatch = /^\/accounts\/(\d+)\/balance$/.exec(path);
    const depositMatch = /^\/accounts\/(\d+)\/deposits$/.exec(path);

    if (request.method === 'POST' && path === '/accounts') {
      return controller.createAccount(request, response);
    }
    if (request.method === 'GET' && balanceMatch) {
      return controller.getBalance(request, response, balanceMatch[1]);
    }
    if (request.method === 'POST' && depositMatch) {
      return controller.deposit(request, response, depositMatch[1]);
    }
    if (request.method === 'POST' && path === '/transfers') {
      return controller.transfer(request, response);
    }
    throw new ApiError(404, 'not_found', 'Route not found.');
  };
}

module.exports = { createWalletRouter };
