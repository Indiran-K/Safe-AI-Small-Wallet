'use strict';

const { ApiError } = require('./errors');
const MAX_BODY_LENGTH = 16384;

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    request.setEncoding('utf8');
    request.on('data', chunk => {
      if (tooLarge) return;
      body += chunk;
      if (body.length > MAX_BODY_LENGTH) {
        tooLarge = true;
        body = '';
      }
    });
    request.on('end', () => {
      if (tooLarge) {
        return reject(new ApiError(400, 'invalid_request', 'Request body is too large.'));
      }
      try {
        const value = body.trim() ? JSON.parse(body) : {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new Error('Expected an object');
        }
        resolve(value);
      } catch {
        reject(new ApiError(400, 'invalid_request', 'Expected a JSON object.'));
      }
    });
    request.on('error', reject);
  });
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function sendError(response, error) {
  if (error instanceof ApiError) {
    return sendJson(response, error.status, { error: error.code, message: error.message });
  }
  if (error.code === 'ERR_SQLITE_ERROR' && (error.errcode === 5 || error.errcode === 6)) {
    return sendJson(response, 503, {
      error: 'service_unavailable',
      message: 'Database is busy; try again.'
    });
  }
  console.error(error);
  return sendJson(response, 500, {
    error: 'internal_error',
    message: 'An unexpected error occurred.'
  });
}

module.exports = { readJsonBody, sendJson, sendError };
