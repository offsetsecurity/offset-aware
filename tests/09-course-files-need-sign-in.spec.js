const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

// Course files in the built-in folder (where the Windows installer puts them)
// are for signed-in people only, whatever way the address is written.
const folder = path.join(__dirname, '..', 'public', 'training');
const name = 'zz-sign-in-test.quiz.json';
const summary = 'zz-sign-in-test.summary.html';
let made = false;

test.beforeAll(() => {
    made = !fs.existsSync(folder);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), '{"answers":"only the server may read this"}');
    fs.writeFileSync(path.join(folder, summary), '<p>course summary</p>');
});
test.afterAll(() => {
    fs.rmSync(path.join(folder, name), { force: true });
    fs.rmSync(path.join(folder, summary), { force: true });
    if (made) fs.rmSync(folder, { recursive: true, force: true });
});

const ways = (file) => [`/training/${file}`, `//training/${file}`, `/%74raining/${file}`, `/./training/${file}`,
    `/Training/${file}`, `/assets/../training/${file}`, `/assets/..%2ftraining/${file}`, `/brand/%2e%2e/training/${file}`];

// Sent with node's own https so the address arrives exactly as written.
const https = require('node:https');
const get = (base, raw) => new Promise((resolve, reject) => {
    const u = new URL(base);
    https.get({ host: u.hostname, port: u.port, path: raw, rejectUnauthorized: false }, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
});

test('signed out, no way of writing the address reaches a course file', async ({ baseURL }) => {
    for (const file of [name, summary]) {
        for (const way of ways(file)) {
            const res = await get(baseURL, way);
            expect(res.status, way).not.toBe(200);
            expect(res.body, way).not.toContain('only the server may read this');
            expect(res.body, way).not.toContain('course summary');
        }
    }
});

test.describe('signed in', () => {
    test.use({ storageState: process.env.AWARE_ADMIN_STATE });
    test('a course summary is served and the quiz answers still are not', async ({ request }) => {
        expect((await request.get(`/training/${summary}`)).status()).toBe(200);
        expect((await request.get(`/training/${name}`)).status()).toBe(404);
    });
    test('the page files are still served', async ({ request }) => {
        for (const url of ['/', '/look.css', '/jspdf.umd.min.js', '/logo.png', '/brand/favicon.svg', '/assets/fonts/Geist-Variable.woff2']) {
            expect((await request.get(url)).status(), url).toBe(200);
        }
    });
});
