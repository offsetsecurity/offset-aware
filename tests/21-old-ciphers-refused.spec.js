const { test, expect } = require('@playwright/test');
const tls = require('node:tls');
const selfsigned = require('selfsigned');
const certificates = require('../tls');

// TLS 1.3, and TLS 1.2 only with a fresh key per connection and authenticated
// encryption. Tried one by one, on Aware's own server code.
const GOOD = ['ECDHE-RSA-AES128-GCM-SHA256', 'ECDHE-RSA-AES256-GCM-SHA384', 'ECDHE-RSA-CHACHA20-POLY1305'];

const connect = (port, extra) => new Promise((resolve) => {
    try {
        const s = tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false, ...extra }, () => {
            resolve(`${s.getProtocol()} ${s.getCipher().name}`);
            s.destroy();
        });
        s.on('error', () => resolve(null));
    } catch { resolve(null); }
});

async function accepted(port) {
    const all = tls.getCiphers().map((c) => c.toUpperCase()).filter((c) => !c.startsWith('TLS_'));
    const ok = [];
    for (const c of all) if (await connect(port, { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: `${c}:@SECLEVEL=0` })) ok.push(c);
    return ok.sort();
}

test('a certificate with an EC key works, with current ciphers only', async () => {
    const p = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], { algorithm: 'sha256', keyType: 'ec' });
    const server = certificates.createServer({ cert: p.cert, key: p.private }, (req, res) => res.end('ok'));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address();
    try {
        expect(await accepted(port)).toEqual(GOOD.map((c) => c.replace('RSA', 'ECDSA')));
        expect(await connect(port, {})).toMatch(/^TLSv1\.3 /);
    } finally {
        await new Promise((done) => server.close(done));
    }
});

test('old ciphers are refused, before and after a new certificate is put on', async () => {
    const make = async () => {
        const p = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], { algorithm: 'sha256' });
        return { cert: p.cert, key: p.private };
    };
    const server = certificates.createServer(await make(), (req, res) => res.end('ok'));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address();
    try {
        expect(await accepted(port)).toEqual(GOOD);
        expect(await connect(port, {})).toMatch(/^TLSv1\.3 /);
        expect(certificates.applyLive(await make())).toBe(true);
        expect(await accepted(port)).toEqual(GOOD);
        expect(await connect(port, {})).toMatch(/^TLSv1\.3 /);
        expect(await connect(port, { minVersion: 'TLSv1.1', maxVersion: 'TLSv1.1', ciphers: 'ALL:@SECLEVEL=0' })).toBe(null);
    } finally {
        await new Promise((done) => server.close(done));
    }
});
