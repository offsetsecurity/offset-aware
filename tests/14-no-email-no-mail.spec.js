const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

test('a person with no email address gets no mail, to any address', async ({ request }) => {
    // The test mail server is a closed port: trying to send would give a warning.
    const res = await (await request.post('/api/admin/users', { data: { emp_id: 'NOMAIL1', name: 'No Mail', email: '' } })).json();
    expect(res.success).toBe(true);
    expect(res.warning).toBeUndefined();
    await request.delete('/api/admin/users/NOMAIL1');
});
