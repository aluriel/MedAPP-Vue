require('dotenv').config({ path: require('node:path').join(__dirname, '../.env') });
const test = require('node:test');
const assert = require('node:assert/strict');
const { isStaleSubscriptionError } = require('./webpush');

test('isStaleSubscriptionError treats 410 Gone as stale', () => {
  assert.equal(isStaleSubscriptionError(410), true);
});

test('isStaleSubscriptionError treats 404 Not Found as stale', () => {
  assert.equal(isStaleSubscriptionError(404), true);
});

test('isStaleSubscriptionError treats a 500 as not stale', () => {
  assert.equal(isStaleSubscriptionError(500), false);
});

test('isStaleSubscriptionError treats undefined as not stale', () => {
  assert.equal(isStaleSubscriptionError(undefined), false);
});
