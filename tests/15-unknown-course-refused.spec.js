const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

test('a made-up course cannot be marked as watched', async ({ request }) => {
    for (const module_id of ['no-such-course', 'z'.repeat(5000), ['infosec']]) {
        expect((await request.post('/api/training/video-complete', { data: { module_id } })).status()).toBe(400);
    }
});
