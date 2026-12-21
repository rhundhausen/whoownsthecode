import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
	test: {
		poolOptions: {
			workers: {
				wrangler: { configPath: './wrangler.jsonc' },
				miniflare: {
					// Placeholders for all five secrets. These override .dev.vars, so
					// unit tests never see real keys or addresses.
					bindings: {
						EMAIL_FROM: 'Test Sender <sender@example.com>',
						EMAIL_TO: 'owner@example.com',
						RECAPTCHA_SECRET: 'test-recaptcha-secret',
						RESEND_API_KEY: 'test-resend-key',
						TEST_SECRET: 'test-secret',
					},
				},
			},
		},
	},
});
