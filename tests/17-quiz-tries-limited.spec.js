const { test, expect, request: playwright } = require('@playwright/test');
const crypto = require('node:crypto');
const { ADMIN } = require('./support');

test.use({ storageState: process.env.AWARE_ADMIN_STATE });
const signedOut = (baseURL) => playwright.newContext({ baseURL, ignoreHTTPSErrors: true });

const { takeQuiz } = require('./support');
test('after five wrong tries the quiz waits', async ({ request }) => {
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await takeQuiz(request, 'privacy', 0)).status());
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
});
