import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CheckoutModal } from '../src/x402-modal.js';

// README: `method` "defaults to POST when a body is set". pay({ endpoint, body })
// without a method used to reach fetch() as GET with a body, which fetch rejects
// before the endpoint is contacted.

test('a body without an explicit method defaults to POST', () => {
	const modal = new CheckoutModal({ endpoint: '/api/paid', body: { text: 'hi' } });
	assert.equal(modal.opts.method, 'POST');
});

test('no body and no method defaults to GET', () => {
	const modal = new CheckoutModal({ endpoint: '/api/paid' });
	assert.equal(modal.opts.method, 'GET');
});

test('an explicit method always wins', () => {
	const withBody = new CheckoutModal({ endpoint: '/api/paid', method: 'PUT', body: '{}' });
	assert.equal(withBody.opts.method, 'PUT');
	const noBody = new CheckoutModal({ endpoint: '/api/paid', method: 'POST' });
	assert.equal(noBody.opts.method, 'POST');
});

test('the caller options object is not mutated', () => {
	const opts = { endpoint: '/api/paid', body: 'x' };
	new CheckoutModal(opts);
	assert.equal(opts.method, undefined);
});
