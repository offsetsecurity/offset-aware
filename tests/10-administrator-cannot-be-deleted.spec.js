const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

test('the administrator cannot be deleted, so first-run never reopens', async ({ request }) => {
    const res = await request.delete('/api/admin/users/' + ADMIN.emp_id);
    expect(res.status()).toBe(400);
    expect((await (await request.get('/api/setup/status')).json()).needsAdmin).toBe(false);
});
