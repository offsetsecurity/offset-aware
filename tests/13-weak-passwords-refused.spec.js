const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

test('short and common temporary passwords are refused', async ({ request }) => {
    for (const password of ['a', 'passwordpassword', 'Password123456', '123456789012', 'aaaaaaaaaaaaaa']) {
        const res = await request.post('/api/admin/users', { data: { emp_id: 'WEAK1', name: 'Weak', email: '', password } });
        expect(res.status(), password).toBe(400);
    }
    const ok = await request.post('/api/admin/users', { data: { emp_id: 'WEAK2', name: 'Fine', email: '', password: 'river-lantern-42' } });
    expect(ok.status()).toBe(200);
    for (const password of ['a', 'passwordpassword']) {
        expect((await request.post('/api/admin/users/WEAK2/reset', { data: { password } })).status(), password).toBe(400);
    }
    await request.delete('/api/admin/users/WEAK2');
});
