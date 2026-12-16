const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

test('a made-up forwarded address does not get round the sign-in limit', async ({ baseURL }) => {
    const out = await signedOut(baseURL);
    let limited = false;
    for (let i = 0; i < 60 && !limited; i++) {
        const res = await out.post('/api/login', { data: { emp_id: 'nobody-' + i, password: 'x' }, headers: { 'X-Forwarded-For': `10.9.${i}.1` } });
        limited = res.status() === 429;
    }
    expect(limited).toBe(true);
});
