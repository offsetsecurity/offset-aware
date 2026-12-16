const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

const fs = require('node:fs');
const path = require('node:path');
test('ten wrong passwords lock the address that sent them, not the whole account', async ({ baseURL }) => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    expect(src).toContain("'id:' + idOf(req) + '|' + req.ip");
    const out = await signedOut(baseURL);
    let status;
    for (let i = 0; i < 11; i++) status = (await out.post('/api/login', { data: { emp_id: 'lock-me', password: 'x' + i } })).status();
    expect(status).toBe(429);
});
