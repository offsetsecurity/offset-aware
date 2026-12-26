const { test, expect } = require('@playwright/test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const selfsigned = require('selfsigned');

// The certificate Aware makes for itself: how long it lasts, how it is signed,
// and that it is replaced before it runs out. Each test has a folder of its own.
const DAY = 86400000;
const days = (cert) => (Date.parse(cert.validTo) - Date.now()) / DAY;
let dir;
let certificates;

test.beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aware-cert-'));
    const before = process.env.CERT_DIR;
    process.env.CERT_DIR = dir;
    delete require.cache[require.resolve('../tls')];
    certificates = require('../tls');
    if (before === undefined) delete process.env.CERT_DIR; else process.env.CERT_DIR = before;
});
test.afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const file = (name) => path.join(dir, name);
const onDisk = () => new crypto.X509Certificate(fs.readFileSync(file('cert.pem')));
async function put(name, daysLeft) {
    const pems = await selfsigned.generate([{ name: 'commonName', value: name }], { algorithm: 'sha256', notAfterDate: new Date(Date.now() + daysLeft * DAY) });
    fs.writeFileSync(file('cert.pem'), pems.cert);
    fs.writeFileSync(file('key.pem'), pems.private);
    return new crypto.X509Certificate(pems.cert).fingerprint256;
}

test('a new one lasts two years, is signed with SHA-256, and its key fits', async () => {
    const { source } = await certificates.loadTls();
    expect(source).toBe('self-signed');
    const cert = onDisk();
    expect(days(cert)).toBeGreaterThan(728);
    expect(days(cert)).toBeLessThan(825);
    // The algorithm's name inside the certificate: sha256WithRSAEncryption, not sha1WithRSAEncryption.
    expect(cert.raw.includes(Buffer.from('06092a864886f70d01010b', 'hex'))).toBe(true);
    expect(cert.raw.includes(Buffer.from('06092a864886f70d010105', 'hex'))).toBe(false);
    expect(cert.checkPrivateKey(crypto.createPrivateKey(fs.readFileSync(file('key.pem'))))).toBe(true);
    expect(fs.readdirSync(dir).sort()).toEqual(['cert.pem', 'key.pem']);
});

test('one with time left is kept', async () => {
    const was = await put('localhost', 60);
    await certificates.loadTls();
    expect(onDisk().fingerprint256).toBe(was);
});

for (const [when, left] of [['about to run out', 20], ['that has run out', -5]]) {
    test(`one ${when} is replaced`, async () => {
        const was = await put('localhost', left);
        await certificates.loadTls();
        expect(onDisk().fingerprint256).not.toBe(was);
        expect(days(onDisk())).toBeGreaterThan(728);
    });
}

test('a pair left half written is made again', async () => {
    await put('localhost', 300);
    const key = fs.readFileSync(file('key.pem'));
    await put('localhost', 300);
    fs.writeFileSync(file('key.pem'), key);
    const { options } = await certificates.loadTls();
    expect(() => tls.createSecureContext(options)).not.toThrow();
});

test('a certificate somebody put there by hand is never replaced', async () => {
    const was = await put('aware.example.test', 5);
    await certificates.loadTls();
    expect(onDisk().fingerprint256).toBe(was);
});

test('one made by hand for localhost and another name is never replaced', async () => {
    const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
        algorithm: 'sha256', notAfterDate: new Date(Date.now() + 5 * DAY),
        extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 2, value: 'aware.example.test' }] }],
    });
    fs.writeFileSync(file('cert.pem'), pems.cert);
    fs.writeFileSync(file('key.pem'), pems.private);
    expect(onDisk().subjectAltName).toContain('aware.example.test');
    await certificates.loadTls();
    expect(onDisk().fingerprint256).toBe(new crypto.X509Certificate(pems.cert).fingerprint256);
});

for (const [what, target] of [['the key', 'key.pem'], ['the certificate', 'cert.pem']]) {
    test(`when ${what} cannot be replaced, the old pair goes on working`, async () => {
        const was = await put('localhost', 10);
        const real = fs.renameSync;
        fs.renameSync = (from, to) => {
            if (to === file(target)) throw new Error('EPERM: the file is in use');
            return real(from, to);
        };
        try {
            const { options } = await certificates.loadTls();
            expect(() => tls.createSecureContext(options)).not.toThrow();
        } finally {
            fs.renameSync = real;
        }
        expect(onDisk().fingerprint256).toBe(was);
        expect(fs.readdirSync(dir).sort()).toEqual(['cert.pem', 'key.pem']);
    });
}

test('the server looks at its certificate once a day', async () => {
    await put('localhost', 60);
    const { options } = await certificates.loadTls();
    const real = global.setInterval;
    let daily = null;
    global.setInterval = (fn, ms) => { if (ms === DAY) daily = fn; return real(() => {}, 1e9); };
    const server = certificates.createServer(options, () => {});
    global.setInterval = real;
    try {
        const was = await put('localhost', 10);
        expect(daily).not.toBe(null);
        daily();
        await expect.poll(() => { try { return onDisk().fingerprint256; } catch { return was; } }).not.toBe(was);
    } finally {
        server.emit('close');
    }
});

test('a running server starts using the new one without a restart', async () => {
    const was = await put('localhost', 60);
    const { options } = await certificates.loadTls();
    const server = certificates.createServer(options, (req, res) => res.end('ok'));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const served = () => new Promise((resolve, reject) => {
        const s = tls.connect({ port: server.address().port, host: '127.0.0.1', rejectUnauthorized: false }, () => {
            resolve(s.getPeerX509Certificate().fingerprint256);
            s.destroy();
        }).on('error', reject);
    });
    try {
        expect(await served()).toBe(was);
        await put('localhost', 10);
        await certificates.loadTls();
        expect(await served()).toBe(onDisk().fingerprint256);
        expect(days(onDisk())).toBeGreaterThan(728);
    } finally {
        await new Promise((done) => server.close(done));
    }
});
