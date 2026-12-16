const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

test('the server still answers while a staff list is being imported', async ({ request, baseURL }) => {
    test.setTimeout(120000);
    const rows = 'Employee ID,Name,Email\n' + Array.from({ length: 150 }, (_, i) => `STALL${i},Person ${i},`).join('\n');
    const running = request.post('/api/admin/users/import', { multipart: { file: { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(rows) } }, timeout: 100000 });
    await new Promise((r) => setTimeout(r, 1000));
    const out = await signedOut(baseURL);
    const start = Date.now();
    await out.get('/api/setup/status');
    const waited = Date.now() - start;
    expect((await (await running).json()).added).toBe(150);
    for (let i = 0; i < 150; i++) await request.delete('/api/admin/users/STALL' + i);
    expect(waited).toBeLessThan(2000);
});
