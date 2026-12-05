'use strict';

const http = require('node:http');
const { createDatabase } = require('./src/database');
const { createWalletService } = require('./src/services/walletService');
const { createWalletController } = require('./src/controllers/walletController');
const { createWalletRouter } = require('./src/routes/walletRoutes');
const { sendError } = require('./src/http');

function createApp(databasePath = 'wallet.db') {
  const database = createDatabase(databasePath);
  const service = createWalletService(database);
  const controller = createWalletController(service);
  const route = createWalletRouter(controller);

  const server = http.createServer(async (request, response) => {
    try {
      await route(request, response);
    } catch (error) {
      sendError(response, error);
    }
  });
  server.on('close', () => database.close());
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const databasePath = process.env.WALLET_DB || 'wallet.db';
  createApp(databasePath).listen(port, '127.0.0.1', () => {
    console.log(`Wallet API listening at http://127.0.0.1:${port}`);
  });
}

module.exports = { createApp };
