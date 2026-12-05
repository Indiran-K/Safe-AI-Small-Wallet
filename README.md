# Small wallet API

A small HTTP API for accounts and transfers, with balances in integer paise. It uses SQLite transactions and has no third-party dependencies. This is a take-home exercise, not a real-money service.

## Run

Install Node.js 22.13 or newer, then from this directory run:

```sh
npm start
```

The API listens at `http://127.0.0.1:3000`. The database is created as `wallet.db` in the working directory and persists between runs. Set `PORT` or `WALLET_DB` to change the port or database path. Node 22 may print an experimental warning for its built-in SQLite module.

Run the tests with:

```sh
npm test
```

The test command starts and stops its own server with a temporary database, so it does not require `npm start` to be running. Its output shows each HTTP request and the corresponding response, followed by the test results. To run the API itself, use the single `npm start` command above; running tests is a separate optional check.

## API

All request and response bodies are JSON. Amounts are positive integer paise (100 paise = ₹1); accounts start with zero. IDs are positive integers. Amounts and balances are limited to JavaScript's maximum safe integer, 9,007,199,254,740,991.

| Method | Path | Body | Success |
| --- | --- | --- | --- |
| POST | `/accounts` | Empty or `{}` | 201: `{ "id": 1, "balance_paise": 0 }` |
| GET | `/accounts/1/balance` | — | 200: `{ "account_id": 1, "balance_paise": 1000 }` |
| POST | `/accounts/1/deposits` | `{ "amount_paise": 1000 }` | 200: account ID and updated balance |
| POST | `/transfers` | `{ "from_account_id": 1, "to_account_id": 2, "amount_paise": 300 }` | 200: IDs and resulting balances |

Example (run twice to create accounts 1 and 2):

```sh
curl -X POST http://127.0.0.1:3000/accounts
curl -X POST http://127.0.0.1:3000/accounts
curl -X POST http://127.0.0.1:3000/accounts/1/deposits -H "Content-Type: application/json" -d '{"amount_paise":1000}'
curl -X POST http://127.0.0.1:3000/transfers -H "Content-Type: application/json" -d '{"from_account_id":1,"to_account_id":2,"amount_paise":300}'
curl http://127.0.0.1:3000/accounts/1/balance
```

Use the IDs returned by the create calls if the database already contains accounts. Shell quoting differs on Windows: in PowerShell use `curl.exe` and adjust JSON quoting as needed.

Errors have the form `{ "error": "insufficient_funds", "message": "..." }`. Invalid input returns 400, a missing account or route 404, insufficient funds or balance limit 409, and a busy database 503. Transfers to the same account are rejected. A failed transfer leaves both balances unchanged.

## Idempotency

Clients can send an `Idempotency-Key` header on account creation, deposits, and transfers. Use a new unique key for each intended operation, and reuse that key when retrying the same request:

```sh
curl -X POST http://127.0.0.1:3000/accounts/1/deposits -H "Content-Type: application/json" -H "Idempotency-Key: deposit-123" -d '{"amount_paise":1000}'
```

The first successful request and its response are saved in the same SQLite transaction as the wallet change. Retrying the same method, path, and JSON content with the same key returns the original status and body, even after restart; object field order does not matter. The returned balances reflect the original response, not necessarily the latest balances. Reusing a key for a different request returns 409 `idempotency_key_conflict`. Keys are global across endpoints and must contain 1–128 visible ASCII characters with no spaces. Requests without a key are not protected from duplicate execution.

Only successful operations are saved: errors do not reserve a key and can be retried. Keys currently have no expiry or cleanup, so the database grows as unique keys are used. The service has no user identities, so it cannot scope keys per customer.

## Design and trade-offs

The code follows a layered structure:

- `server.js` creates the server and connects the components.
- `src/routes/walletRoutes.js` maps HTTP methods and paths to controllers.
- `src/controllers/walletController.js` reads requests and sends responses.
- `src/services/walletService.js` contains the wallet rules and transactions.
- `src/database.js` initializes SQLite; `src/http.js` and `src/errors.js` provide shared HTTP and error handling.

SQLite persists balances and serializes writes. Deposits and transfers execute in write transactions; the transfer uses a conditional debit and rolls back if any step fails. The concurrent test sends competing HTTP requests to one server instance and checks the total; it does not benchmark throughput or prove behavior across multiple processes.

There is no authentication or authorization. SQLite's synchronous API keeps this example small but blocks the Node event loop during database operations and is not intended here as a high-throughput design.

**One improvement:** Add an immutable transaction ledger to audit and reconcile every balance change.

The scope and API contract are in [SPEC.md](SPEC.md); [PLAN.md](PLAN.md) records the implementation steps.
