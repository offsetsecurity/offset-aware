const { test, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { ADMIN } = require('./support');

// Aware says when a newer version is out and how to update. It never does it
// itself: the Docker updater container, and the calls that drove it, are gone.
test.use({ storageState: process.env.AWARE_ADMIN_STATE });

async function openUpdates(page, answer) {
    await page.route('**/api/admin/update/check', (route) => route.fulfill({ json: answer }));
    await page.goto('/');
    await page.evaluate(() => checkForUpdate());
    return page.locator('#update-latest');
}

test('nothing can ask Aware to install an update', async ({ request }) => {
    expect((await request.post('/api/admin/update', { data: { version: '9.9.9' } })).status()).toBe(404);
    expect((await request.get('/api/admin/update/status')).status()).toBe(404);
    expect((await request.get('/api/admin/update/version')).status()).toBe(200);
});

test('on Docker, the page gives the steps and has no install button', async ({ page }) => {
    const text = await openUpdates(page, { current: '1.0.0', latest: '9.9.9', newer: true, docker: true, download_url: 'https://example.test/' });
    await expect(text).toContainText('Version 9.9.9 is available.');
    await expect(text).toContainText('Make a backup first');
    await expect(text).toContainText('PORTAL_IMAGE=ghcr.io/offsetsecurity/offset-aware:9.9.9');
    await expect(text).toContainText('docker compose pull');
    await expect(text).toContainText('docker compose up -d');
    await expect(text).toContainText('docker compose --profile updates rm -sf updater');
    await expect(page.getByText('Install update')).toHaveCount(0);
});

test('on Windows, the page links to the new installer', async ({ page }) => {
    const text = await openUpdates(page, { current: '1.0.0', latest: '9.9.9', newer: true, docker: false, download_url: 'https://example.test/release' });
    await expect(text).toContainText('Download the new installer');
    await expect(text.locator('a')).toHaveAttribute('href', 'https://example.test/release');
    await expect(text).not.toContainText('docker');
});

test('with nothing newer, the page says so', async ({ page }) => {
    const text = await openUpdates(page, { current: '9.9.9', latest: '9.9.9', newer: false, docker: true });
    await expect(text).toHaveText('This is the newest version.');
});

test('a server on Docker checks the version, and clears a request left for the old updater', async ({ playwright }) => {
    const feed = http.createServer((req, res) => res.end(JSON.stringify({ tag_name: 'v9.9.9' })));
    await new Promise((done) => feed.listen(0, '127.0.0.1', done));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aware-docker-'));
    // What 1.4.3 left behind. The old updater would install it again at its next restart.
    const left = path.join(dir, 'request', 'update.json');
    fs.mkdirSync(path.dirname(left));
    fs.writeFileSync(left, '{"version":"1.0.0"}');
    const port = Number(process.env.AWARE_TEST_PORT || 8299) + 7;
    const server = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        stdio: 'ignore',
        env: {
            ...process.env, PORT: String(port), NODE_ENV: 'test', INSTALL_KIND: 'docker', APP_VERSION: '1.0.0',
            DB_PATH: path.join(dir, 'database.sqlite'), UPLOADS_DIR: path.join(dir, 'uploads'), TRAINING_DIR: path.join(dir, 'training'),
            CERT_DIR: path.join(dir, 'certs'), LOG_DIR: path.join(dir, 'logs'), UPDATE_REQUEST_DIR: path.join(dir, 'request'),
            SESSION_SECRET: 'aware-test-session-secret-0123456789',
            RELEASES_URL: `http://127.0.0.1:${feed.address().port}/`,
        },
    });
    const api = await playwright.request.newContext({ baseURL: `https://localhost:${port}`, ignoreHTTPSErrors: true });
    try {
        await expect.poll(() => api.get('/api/setup/status').then((r) => r.status(), () => 0), { timeout: 30000 }).toBe(200);
        await api.post('/api/setup/admin', { data: ADMIN });
        expect((await api.post('/api/login', { data: { emp_id: ADMIN.emp_id, password: ADMIN.password } })).status()).toBe(200);
        expect(await (await api.get('/api/admin/update/check')).json()).toMatchObject({ current: '1.0.0', latest: '9.9.9', newer: true, docker: true });
        expect((await api.post('/api/admin/update', { data: { version: '9.9.9' } })).status()).toBe(404);
        expect(fs.existsSync(left)).toBe(false);
    } finally {
        await api.dispose();
        const gone = new Promise((done) => server.once('exit', done));
        server.kill();
        await gone;
        feed.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
