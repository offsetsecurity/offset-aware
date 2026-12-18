const { test, expect, request: playwright } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });

const PERSON = { emp_id: 'RIGHT1', name: 'Right Password', email: 'right@example.test', password: 'temporary-pass-9' };

test('right passwords are not counted against the sign-in limit', async ({ request, baseURL }) => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const block = src.slice(src.indexOf('const loginLimiter'), src.indexOf('const idOf'));
    expect(block).toContain('skipSuccessfulRequests: true');
    await request.post('/api/admin/smtp', { data: { smtp_host: '127.0.0.1', smtp_port: '9', smtp_user: '', smtp_pass: '', mail_from: 'aware@example.test' } });
    expect((await request.post('/api/admin/users', { data: PERSON })).status()).toBe(200);
    const out = await playwright.newContext({ baseURL, ignoreHTTPSErrors: true });
    // Fifteen right passwords in a row from one address, more than the limit of ten.
    for (let i = 0; i < 15; i++) {
        const res = await out.post('/api/login', { data: { emp_id: PERSON.emp_id, password: PERSON.password } });
        expect(res.status(), 'sign-in ' + (i + 1)).toBe(200);
    }
    await request.delete('/api/admin/users/' + PERSON.emp_id);
});
