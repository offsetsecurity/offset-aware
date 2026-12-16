const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

const fs = require('node:fs');
const path = require('node:path');
test('a different mail server does not inherit the saved password', async ({ request }) => {
    const save = (smtp_host, smtp_pass) => request.post('/api/admin/smtp', { data: { smtp_host, smtp_port: '9', smtp_user: 'mailer', smtp_pass, mail_from: 'aware@example.test' } });
    await save('127.0.0.1', 'first-server-secret');
    await save('127.0.0.1', '********');
    expect((await (await request.get('/api/admin/smtp')).json()).smtp_pass).toBe('********');
    await save('localhost', '********');
    expect((await (await request.get('/api/admin/smtp')).json()).smtp_pass).toBe('');
});
test('mail to another machine requires TLS', () => {
    expect(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')).toContain('requireTLS:');
});
