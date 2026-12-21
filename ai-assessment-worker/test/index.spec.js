import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src';

const RECAPTCHA_URL = 'https://www.google.com/recaptcha/api/siteverify';
const RESEND_URL = 'https://api.resend.com/emails';

const CONTACT = { form_type: 'contact', name: 'Visitor', email: 'visitor@example.com', message: 'Hello', recaptchaToken: 'token' };
const ASSESSMENT = { name: 'Visitor', email: 'visitor@example.com', recaptchaToken: 'token' };

let fetchMock;
let errorLog;

function submit(body, testEnv = env, headers = {}) {
	const request = new Request('http://example.com', { method: 'POST', headers, body: JSON.stringify(body) });
	return worker.fetch(request, testEnv);
}

function sentEmails() {
	return fetchMock.mock.calls.filter(([url]) => url === RESEND_URL).map(([, init]) => JSON.parse(init.body));
}

beforeEach(() => {
	// Stand in for the two external services; any other URL is a bug.
	fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
		if (url === RECAPTCHA_URL) return Response.json({ success: true, action: 'submit', score: 0.9 });
		if (url === RESEND_URL) return Response.json({ id: 'test-email' });
		throw new Error(`Unexpected fetch: ${url}`);
	});
	errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('email addresses', () => {
	it('sends the contact email from EMAIL_FROM to EMAIL_TO, replying to the visitor', async () => {
		const response = await submit(CONTACT);

		expect(response.status).toBe(200);
		expect(sentEmails()).toEqual([
			expect.objectContaining({ from: 'Test Sender <sender@example.com>', to: ['owner@example.com'], reply_to: 'visitor@example.com' }),
		]);
	});

	it('sends the assessment owner copy to EMAIL_TO and the visitor copy with EMAIL_TO as reply-to', async () => {
		const response = await submit(ASSESSMENT);

		expect(response.status).toBe(200);
		expect(sentEmails()).toEqual([
			expect.objectContaining({ from: 'Test Sender <sender@example.com>', to: ['owner@example.com'], reply_to: 'visitor@example.com' }),
			expect.objectContaining({ from: 'Test Sender <sender@example.com>', to: ['visitor@example.com'], reply_to: 'owner@example.com' }),
		]);
	});
});

describe('missing email secrets', () => {
	const cases = ['EMAIL_FROM', 'EMAIL_TO'].flatMap((key) => [
		[key, 'missing', undefined],
		[key, 'blank', '   '],
	]);

	it.each(cases)('returns 500 and logs %s when it is %s, before any external call', async (key, _state, value) => {
		const response = await submit(CONTACT, { ...env, [key]: value });

		expect(response.status).toBe(500);
		expect(fetchMock).not.toHaveBeenCalled();
		const other = key === 'EMAIL_FROM' ? 'EMAIL_TO' : 'EMAIL_FROM';
		expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(key));
		expect(errorLog).not.toHaveBeenCalledWith(expect.stringContaining(other));
		// The visitor sees a generic error, not which setting is wrong.
		expect(await response.text()).toBe('Internal Server Error');
	});

	it('does not send a test-mode email when a secret is missing', async () => {
		const response = await submit({ ...ASSESSMENT, testSend: 'yes' }, { ...env, EMAIL_FROM: undefined }, { 'X-Test-Secret': 'test-secret' });

		expect(response.status).toBe(500);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

it('rejects anything but POST', async () => {
	const response = await worker.fetch(new Request('http://example.com'), env);
	expect(response.status).toBe(405);
});
