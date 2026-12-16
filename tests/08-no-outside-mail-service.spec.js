const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });

// Aware must never send mail to a service the customer did not choose.
test('the program has no test-mail service in it', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    for (const word of ['ethereal', 'createTestAccount', 'getTestMessageUrl']) {
        expect(src.toLowerCase()).not.toContain(word.toLowerCase());
    }
});

test('with no mail server set, a test email is refused and nothing is sent', async ({ request }) => {
    await request.post('/api/admin/smtp', { data: { smtp_host: '', smtp_port: '', smtp_user: '', smtp_pass: '', mail_from: '' } });
    const res = await request.post('/api/test-email', { data: { to: 'someone@example.test' } });
    // 400: this admin has no email on file; 500: mail is not set up. Never a success.
    expect([400, 500]).toContain(res.status());
    const body = await res.json();
    expect(body.success).not.toBe(true);
    expect(JSON.stringify(body).toLowerCase()).not.toContain('ethereal');
});
