#!/usr/bin/env node
/**
 * The cryptography bill of materials (CBOM): every piece of cryptography
 * Offset Aware uses or holds, in CycloneDX 1.6 JSON.
 *
 *   node deploy/cbom/make-cbom.js <version> <output file>
 *
 * Each asset below names the places in the code where it is used. Line
 * numbers are looked up in the files when this runs, so they always match
 * the code being released. It stops with an error, and writes nothing, when:
 *   - a place listed here is no longer in the code,
 *   - the code uses cryptography, or makes a network connection, at a line
 *     this list does not cover,
 *   - a fact an entry rests on has changed (the self-signed certificate call,
 *     the selfsigned version, the bcrypt cost).
 * So a change to how Aware uses cryptography has to be written down here
 * before a release can go out. A new line that makes the very call an entry
 * already names (another bcrypt.hashSync, say) belongs to that entry.
 *
 * Versions of the libraries come from package-lock.json, and the Node.js
 * version from .nvmrc (the version the Windows installer bundles). Run it
 * with that Node.js, and the OpenSSL version and TLS defaults are read from
 * it; with another, they are marked as not checked.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const tls = require('tls');

const ROOT = path.resolve(__dirname, '..', '..');
const [version, outFile] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version || '') || !outFile) {
    console.error('Usage: node deploy/cbom/make-cbom.js <x.y.z> <output file>');
    process.exit(2);
}

const problems = [];
const fileCache = new Map();
const lines = (f) => {
    if (!fileCache.has(f)) fileCache.set(f, fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/));
    return fileCache.get(f);
};

// —— what counts as cryptography in the code ——————————————————————

// Every line matching this, in the files scanned below, must belong to an
// entry, or be named in NOT_CRYPTO with the reason.
const CRYPTO_CALL = new RegExp([
    // Node.js crypto
    'createHash', 'createHmac', 'createCipheriv', 'createDecipheriv', 'createSign', 'createVerify', '\\.sign\\(', '\\.verify\\(',
    'randomBytes', 'randomUUID', 'randomInt', 'getRandomValues', 'Math\\.random', 'crypto\\.subtle',
    'timingSafeEqual', 'scrypt', 'pbkdf2', 'hkdf', 'argon2', 'hashSync', 'compareSync', 'bcrypt\\.(hash|compare)\\b',
    'createPrivateKey', 'createPublicKey', 'generateKeyPair', 'X509Certificate', 'checkPrivateKey', 'fingerprint',
    'passphrase', 'selfsigned\\.generate',
    // TLS and network connections
    'createSecureContext', 'setSecureContext', 'https\\.(createServer|get|request)', 'tls\\.connect', '\\bfetch\\(',
    'createTransport', 'secureProtocol', 'minVersion', 'maxVersion', 'ciphers', 'rejectUnauthorized',
    'requireTLS', 'ignoreTLS', 'SecurityProtocol', 'Invoke-WebRequest', 'Invoke-RestMethod', 'DownloadTemporaryFile',
    'compose\\("pull"', 'docker pull', 'npm (install|ci)\\b', '\\bcurl ', 'createTestAccount',
    // installers and the release
    'RandomNumberGenerator', 'GetSHA256', 'Get-FileHash', 'sha256sum', 'SHA256SUMS',
].join('|'));

const SCAN_DIRS_SKIPPED = ['node_modules', '.git', 'dist', 'tests', 'test-results', 'docs', 'logs', 'uploads',
    'playwright-report', 'public', 'cbom', '.claude'];
function scanned() {
    const out = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
            const rel = dir === '.' ? e.name : `${dir}/${e.name}`;
            if (e.isDirectory()) {
                if (!SCAN_DIRS_SKIPPED.includes(e.name)) walk(rel);
            } else if (/\.(js|mjs|cjs|ps1|bat|iss|ya?ml)$/.test(e.name) || ['env.example', 'Dockerfile'].includes(e.name)) {
                out.push(rel);
            }
        }
    };
    walk('.');
    // The front end's own page. The vendored PDF library is covered by an observation.
    out.push('public/index.html');
    return out.filter((f) => f !== 'playwright.config.js' && f !== 'package-lock.json');
}

/** Every line of `file` holding `find`. */
function at(file, find) {
    if (!fs.existsSync(path.join(ROOT, file))) {
        problems.push(`${file} is gone. Update deploy/cbom/make-cbom.js.`);
        return [];
    }
    const hits = [];
    lines(file).forEach((l, i) => { if (l.includes(find)) hits.push({ location: file, line: i + 1, symbol: find }); });
    if (!hits.length) problems.push(`${file}: "${find}" is no longer there. Update deploy/cbom/make-cbom.js.`);
    return hits;
}
const byPlace = (occ) => occ.flat().sort((a, b) => a.location.localeCompare(b.location) || a.line - b.line);

// —— versions ——————————————————————————————————————

const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')).packages;
const pkgVersion = (name) => {
    const p = lock[`node_modules/${name}`];
    if (!p) { problems.push(`${name} is not in package-lock.json.`); return 'unknown'; }
    return p.version;
};
const nodeVersion = fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8').trim().replace(/^v/, '');
const sameNode = process.version.replace(/^v/, '') === nodeVersion;
const NOT_CHECKED = `not checked: made with Node.js ${process.version}, not ${nodeVersion}`;
const openssl = sameNode ? process.versions.openssl : NOT_CHECKED;
const defaultCiphers = sameNode ? tls.DEFAULT_CIPHERS : NOT_CHECKED;
// What the web server accepts, measured on Node.js 24.21.0 with an RSA
// certificate: a TLS handshake for every suite OpenSSL knows. The Node.js
// default list ends in HIGH, which lets in more than it names. DHE suites are
// in the list but never work, because no DH parameters are set. If the
// defaults change, this has to be measured again.
const MEASURED_DEFAULT_CIPHERS = 'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:' +
    'ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-AES256-GCM-SHA384:' +
    'DHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-SHA256:DHE-RSA-AES128-SHA256:ECDHE-RSA-AES256-SHA384:DHE-RSA-AES256-SHA384:' +
    'ECDHE-RSA-AES256-SHA256:DHE-RSA-AES256-SHA256:HIGH:!aNULL:!eNULL:!EXPORT:!DES:!RC4:!MD5:!PSK:!SRP:!CAMELLIA';
if (sameNode && tls.DEFAULT_CIPHERS !== MEASURED_DEFAULT_CIPHERS) {
    problems.push('The Node.js default TLS cipher list has changed: measure the accepted suites again and update ' +
        'deploy/cbom/make-cbom.js.');
}
const TLS13_SUITES = ['TLS_AES_256_GCM_SHA384', 'TLS_CHACHA20_POLY1305_SHA256', 'TLS_AES_128_GCM_SHA256'];
const TLS12_SUITES_RSA_CERT = [
    'TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256', 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384',
    'TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256', 'TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA256',
    'TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA384', 'TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA', 'TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA',
    'TLS_RSA_WITH_AES_128_GCM_SHA256', 'TLS_RSA_WITH_AES_256_GCM_SHA384', 'TLS_RSA_WITH_AES_128_CBC_SHA256',
    'TLS_RSA_WITH_AES_256_CBC_SHA256', 'TLS_RSA_WITH_AES_128_CBC_SHA', 'TLS_RSA_WITH_AES_256_CBC_SHA',
];

// —— facts the entries rest on ————————————————————————————————

// The self-signed certificate: SHA-1 and 365 days come from this exact call
// with this version of selfsigned. Either changing stops the CBOM until the
// certificate entries are checked again.
const SELF_SIGNED_CALL = "selfsigned.generate([{ name: 'commonName', value: 'localhost' }], { days: 3650 })";
const SELF_SIGNED_VERSION = '5.5.0';
if (pkgVersion('selfsigned') !== SELF_SIGNED_VERSION) {
    problems.push(`selfsigned is now ${pkgVersion('selfsigned')}, not ${SELF_SIGNED_VERSION}: check the certificate's ` +
        'signature algorithm and life, then update deploy/cbom/make-cbom.js.');
}
// Every bcrypt hash is made with cost 10.
for (const f of ['server.js', 'init_admin.js', 'reset_admin_password.js']) {
    lines(f).forEach((l, i) => {
        if (!l.includes('bcrypt.hashSync(')) return;
        const m = l.match(/bcrypt\.hashSync\(.*,\s*(\d+)\)/);
        if (!m || m[1] !== '10') problems.push(`${f}:${i + 1} hashes with a bcrypt cost other than 10: update the bcrypt entry.`);
    });
}
// The secrets the installers make: 48 bytes in the .exe, 32 in the zip's setup.ps1.
const EXE_SECRET = '$b = New-Object byte[] 48';
const ZIP_SECRET = '$secretBytes = New-Object byte[] 32';

// —— the entries ——————————————————————————————————————

const assets = [];
const add = (ref, name, description, cryptoProperties, occurrences) => assets.push({
    type: 'cryptographic-asset', 'bom-ref': ref, name, description, cryptoProperties,
    evidence: { occurrences: byPlace(occurrences) },
});
const alg = (ref, name, description, props, occurrences, oid) => add(ref, name, description,
    { assetType: 'algorithm', algorithmProperties: { executionEnvironment: 'software-plain-ram', ...props }, ...(oid ? { oid } : {}) },
    occurrences);
const material = (ref, name, description, props, occurrences) => add(ref, name, description,
    { assetType: 'related-crypto-material', relatedCryptoMaterialProperties: props }, occurrences);
const protocol = (ref, name, description, props, occurrences) => add(ref, name, description,
    { assetType: 'protocol', protocolProperties: props }, occurrences);
const certificate = (ref, name, description, props, occurrences) => add(ref, name, description,
    { assetType: 'certificate', certificateProperties: { certificateFormat: 'X.509', ...props } }, occurrences);

// Where the web server's TLS is set up; the TLS entries all point here.
const TLS_SERVER = () => at('tls.js', 'https.createServer(');

// Algorithms: data at rest and accounts

alg('crypto/algorithm/aes-256-gcm', 'AES-256-GCM (secrets stored by Aware)',
    'Encrypts two secrets an administrator types in, before they are stored: the mail server (SMTP) password in the ' +
    'database, and the password of an uploaded .pfx certificate in the certificate folder. A 12-byte random IV for ' +
    'every value; reading requires the full 16-byte tag, so a changed value is refused.',
    { primitive: 'ae', parameterSetIdentifier: '256', mode: 'gcm', cryptoFunctions: ['encrypt', 'decrypt', 'tag'],
      classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    [at('server.js', "createCipheriv('aes-256-gcm'"), at('server.js', "createDecipheriv('aes-256-gcm'"),
     at('server.js', 'crypto.randomBytes(12)'),
     at('tls.js', "createCipheriv('aes-256-gcm'"), at('tls.js', "createDecipheriv('aes-256-gcm'"),
     at('tls.js', 'crypto.randomBytes(12)')],
    '2.16.840.1.101.3.4.1.46');

alg('crypto/algorithm/aes-256-cbc', 'AES-256-CBC (read only, mail passwords from older versions)',
    'Only decrypts a mail password saved by a version before AES-256-GCM. Nothing new is written with it, but the old ' +
    'value stays as it is until an administrator types the password in again: saving the mail settings with the ' +
    'password left as ******** keeps the stored value. CBC carries no integrity check. A password saved before ' +
    'encryption existed is still read as plain text in the same way.',
    { primitive: 'block-cipher', parameterSetIdentifier: '256', mode: 'cbc', padding: 'pkcs7', cryptoFunctions: ['decrypt'],
      classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    [at('server.js', "createDecipheriv('aes-256-cbc'")],
    '2.16.840.1.101.3.4.1.42');

alg('crypto/algorithm/scrypt', 'scrypt (key derivation)',
    'Derives the two 256-bit AES keys above from SESSION_SECRET, each with its own fixed label as the salt ' +
    '("salt" for the mail password, "portal-tls" for the .pfx password). Node.js defaults: N=16384, r=8, p=1.',
    { primitive: 'kdf', parameterSetIdentifier: 'N=16384,r=8,p=1,dkLen=32', cryptoFunctions: ['keyderive'],
      classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    [at('server.js', 'crypto.scryptSync('), at('tls.js', 'crypto.scryptSync(')]);

alg('crypto/algorithm/bcrypt', 'bcrypt, cost 10 (password hashing)',
    'Hashes every account password, at setup, when an administrator adds or resets someone, and when a person changes ' +
    'their own; checks it at sign-in. A sign-in for an unknown ID is checked against a hash of random bytes, so it ' +
    'takes as long as one for a real account. Pure JavaScript implementation (bcryptjs).',
    { primitive: 'hash', parameterSetIdentifier: 'cost=10', cryptoFunctions: ['digest'],
      classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    [at('server.js', 'bcrypt.hashSync('), at('server.js', 'bcrypt.compareSync('),
     at('init_admin.js', 'bcrypt.hashSync('), at('reset_admin_password.js', 'bcrypt.hashSync(')]);

alg('crypto/algorithm/hmac-sha256', 'HMAC-SHA256 (sign-in cookie)',
    'Signs the session ID in the sign-in cookie (aware.sid), keyed with SESSION_SECRET, so a cookie cannot be made ' +
    'up or changed. Done by express-session through cookie-signature.',
    { primitive: 'mac', parameterSetIdentifier: '256', cryptoFunctions: ['tag'],
      classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    [at('server.js', 'secret: process.env.SESSION_SECRET')],
    '1.2.840.113549.2.9');

alg('crypto/algorithm/sha-256', 'SHA-256 (integrity checks)',
    'Course packs: the server checks each downloaded pack against the SHA256SUMS.txt published beside it, and the ' +
    'Windows installer checks each pack it downloads against a SHA-256 written into the installer; a pack that does ' +
    'not match is refused. Also: the SHA-256 fingerprint of the HTTPS certificate on the Settings screen, and the ' +
    'release zip, published with its SHA-256.',
    { primitive: 'hash', parameterSetIdentifier: '256', cryptoFunctions: ['digest'],
      classicalSecurityLevel: 128, nistQuantumSecurityLevel: 2 },
    [at('server.js', "createHash('sha256')"), at('server.js', 'SHA256SUMS'), at('tls.js', 'fingerprint256'),
     at('deploy/windows/portal.iss', 'GetSHA256OfFile('), at('deploy/windows/portal.iss', 'DownloadTemporaryFile('),
     at('.github/workflows/release.yml', 'sha256sum "$dir.zip"')],
    '2.16.840.1.101.3.4.2.1');

alg('crypto/algorithm/sha-512', 'SHA-512 (npm package integrity)',
    'npm checks every package it installs against the SHA-512 "integrity" value in package-lock.json, and stops if ' +
    'one does not match: on the customer\'s server (the zip\'s setup.ps1 and update.ps1) and when the Docker image ' +
    'and the .exe are built.',
    { primitive: 'hash', parameterSetIdentifier: '512', cryptoFunctions: ['digest'],
      classicalSecurityLevel: 256, nistQuantumSecurityLevel: 5 },
    [at('setup.ps1', '"/c `"npm install`""'), at('update.ps1', '"/c `"npm install`""'),
     at('deploy/docker/Dockerfile', 'npm install --omit=dev')],
    '2.16.840.1.101.3.4.2.3');

alg('crypto/algorithm/csprng', 'Cryptographically secure random generator',
    'Node.js crypto (OpenSSL) everywhere randomness matters: AES IVs, session IDs (24 random bytes, through uid-safe), ' +
    'the starting password of each new or reset account (12 characters from 56, about 69 bits), the random hash for ' +
    'unknown sign-ins, and the order of quiz questions. SESSION_SECRET comes from the Windows cryptographic generator ' +
    '(48 bytes in the .exe installer, 32 bytes in the zip\'s setup.ps1), or for Docker from 48 bytes of Node.js ' +
    'randomBytes made by the operator. Aware\'s own code never uses Math.random.',
    { primitive: 'drbg', cryptoFunctions: ['generate'], classicalSecurityLevel: 256, nistQuantumSecurityLevel: 0 },
    [at('server.js', 'crypto.randomInt('), at('server.js', 'crypto.randomBytes(24)'),
     at('setup.ps1', 'RandomNumberGenerator'), at('setup.ps1', ZIP_SECRET),
     at('deploy/windows/portal.iss', 'RandomNumberGenerator'), at('deploy/windows/portal.iss', EXE_SECRET),
     at('deploy/docker/env.example', 'randomBytes(48)')]);

// Algorithms: certificates and TLS

alg('crypto/algorithm/rsa', 'RSA (certificate keys and TLS signatures)',
    'The self-signed certificate has an RSA-2048 key. An uploaded certificate with an RSA key must have at least ' +
    '2048 bits, or it is refused. In TLS handshakes the server signs with RSA-PSS (TLS 1.3, and TLS 1.2 with current ' +
    'browsers), or PKCS#1 v1.5 for an older TLS 1.2 client.',
    { primitive: 'signature', parameterSetIdentifier: '2048', cryptoFunctions: ['keygen', 'sign', 'verify'],
      classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    [at('tls.js', SELF_SIGNED_CALL), at('tls.js', 'modulusLength'), TLS_SERVER()],
    '1.2.840.113549.1.1.1');

alg('crypto/algorithm/ecdsa', 'ECDSA (uploaded certificates with an EC key)',
    'An uploaded certificate may have an EC key: PEM keys marked EC are read, and a .pfx may hold one. Its curve and ' +
    'size are not checked by Aware (the 2048-bit check is for RSA keys only); OpenSSL refuses keys below its default ' +
    'security level. The self-signed certificate never uses EC.',
    { primitive: 'signature', parameterSetIdentifier: 'as uploaded', cryptoFunctions: ['sign', 'verify'],
      nistQuantumSecurityLevel: 0 },
    [at('tls.js', 'const KEY_BLOCK'), at('tls.js', 'asymmetricKeyDetails?.modulusLength')],
    '1.2.840.10045.2.1');

alg('crypto/algorithm/sha1-rsa', 'SHA-1 with RSA (signature on the self-signed certificate)',
    'The self-signed certificate is signed with SHA-1, because the call names no algorithm and the selfsigned ' +
    'library defaults to SHA-1. Browsers do not rely on the signature of a self-signed certificate, but scanners ' +
    'report it.',
    { primitive: 'signature', parameterSetIdentifier: '2048', padding: 'pkcs1v15', cryptoFunctions: ['sign'],
      classicalSecurityLevel: 63, nistQuantumSecurityLevel: 0 },
    [at('tls.js', SELF_SIGNED_CALL)],
    '1.2.840.113549.1.1.5');

alg('crypto/algorithm/x25519mlkem768', 'X25519MLKEM768 (TLS 1.3 key exchange, hybrid post-quantum)',
    'The first TLS 1.3 key exchange group in OpenSSL 3.5: X25519 combined with ML-KEM-768. Used when the browser offers ' +
    'it (current Chrome, Edge and Firefox do); proven on Node.js 24.21.0 with a TLS 1.3 handshake to the server as Aware ' +
    'sets it up. Not set in Aware\'s code: it is the Node.js default.',
    { primitive: 'kem', parameterSetIdentifier: 'X25519+ML-KEM-768', cryptoFunctions: ['encapsulate', 'decapsulate'],
      classicalSecurityLevel: 128, nistQuantumSecurityLevel: 3 },
    [TLS_SERVER()]);

alg('crypto/algorithm/ecdhe', 'ECDHE (TLS key exchange, classical)',
    'Used when the browser does not offer the hybrid group: X25519, P-256 or P-384 ECDHE. The DHE suites in the ' +
    'Node.js default list never work, because no DH parameters are set (measured). Not quantum-safe.',
    { primitive: 'key-agree', parameterSetIdentifier: 'X25519, P-256, P-384', cryptoFunctions: ['keygen'],
      classicalSecurityLevel: 128, nistQuantumSecurityLevel: 0 },
    [TLS_SERVER()]);

alg('crypto/algorithm/rsa-key-transport', 'RSA key transport (TLS 1.2, no forward secrecy)',
    'The server also accepts TLS 1.2 suites where the session key is sent encrypted with the certificate\'s RSA key ' +
    '(TLS_RSA_WITH_..., measured): a recorded session can be read later by anyone who gets the private key. Browsers ' +
    'prefer ECDHE, so this is used only by a client that offers nothing better. Comes from "HIGH" in the Node.js ' +
    'default list; not set in Aware\'s code.',
    { primitive: 'pke', parameterSetIdentifier: '2048', padding: 'pkcs1v15', cryptoFunctions: ['encapsulate', 'decapsulate'],
      classicalSecurityLevel: 112, nistQuantumSecurityLevel: 0 },
    [TLS_SERVER()]);

alg('crypto/algorithm/tls-aead', 'AES and ChaCha20-Poly1305 (TLS record encryption)',
    'Encrypts the HTTPS traffic: AES-256-GCM, ChaCha20-Poly1305 or AES-128-GCM with current browsers. For a client ' +
    'that offers nothing better, TLS 1.2 also accepts AES-CBC with HMAC-SHA256/384 and with HMAC-SHA1 (for example ' +
    'TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA; measured).',
    { primitive: 'ae', parameterSetIdentifier: '128, 256', mode: 'gcm', cryptoFunctions: ['encrypt', 'decrypt', 'tag'],
      classicalSecurityLevel: 128, nistQuantumSecurityLevel: 1 },
    [TLS_SERVER()]);

// Protocols

protocol('crypto/protocol/tls-web', 'TLS 1.2 and 1.3 (the web server)',
    'Aware answers only on HTTPS; plain http:// on the same port gets a redirect to https://. The minimum version and ' +
    'the cipher suites are not set in Aware\'s code: they are the Node.js defaults (TLS 1.2 minimum, TLS 1.3 maximum). ' +
    'The suites listed are those accepted with an RSA certificate, measured; an EC certificate gets the ECDHE-ECDSA ' +
    'equivalents. An uploaded certificate is put on the running server without a restart. The sign-in cookie is Secure ' +
    'and HttpOnly. ' +
    'The Docker health check connects to the portal on localhost without checking its certificate, which is its own.',
    { type: 'tls', version: '1.2, 1.3',
      cipherSuites: [...TLS13_SUITES, ...TLS12_SUITES_RSA_CERT].map((name) => ({ name })),
      cryptoRefArray: ['crypto/algorithm/x25519mlkem768', 'crypto/algorithm/ecdhe', 'crypto/algorithm/rsa-key-transport',
          'crypto/algorithm/tls-aead',
          'crypto/algorithm/rsa', 'crypto/algorithm/ecdsa', 'crypto/certificate/self-signed', 'crypto/certificate/uploaded'] },
    [TLS_SERVER(), at('tls.js', 'live.setSecureContext('),
     at('server.js', 'secure: true,'), at('deploy/docker/Dockerfile', 'rejectUnauthorized:false')]);

protocol('crypto/protocol/tls-smtp', 'TLS to the mail server (SMTP)',
    'Reminder emails go through the SMTP server the administrator sets. "Secure" on: TLS from the first byte (usually ' +
    'port 465). Off: STARTTLS when the mail server offers it; requireTLS is not set, so if it is not offered, or the ' +
    'offer is removed on the way, the connection and the password go unencrypted. The mail server\'s certificate is ' +
    'checked (Node.js default). Done by nodemailer.',
    { type: 'tls', version: 'as negotiated (1.2 minimum)' },
    [at('server.js', 'nodemailer.createTransport(')]);

protocol('crypto/protocol/ethereal', 'Ethereal test mail service (no mail server set)',
    'With no mail server set, Aware asks api.nodemailer.com over HTTPS for a throwaway Ethereal account, then sends ' +
    'the emails to smtp.ethereal.email over SMTP (port 587, STARTTLS when offered, not required). The emails do not ' +
    'reach anyone\'s inbox, but they do leave the network and are kept by Ethereal: the account email and the ' +
    'password reset email carry the person\'s name, email address, ID, the portal address and their starting or ' +
    'temporary password.',
    { type: 'tls', version: 'as negotiated' },
    [at('server.js', 'await nodemailer.createTestAccount()'), at('server.js', "host: 'smtp.ethereal.email'")]);

protocol('crypto/protocol/https-packs', 'HTTPS to the course pack downloads',
    'Course packs are downloaded over HTTPS from the Offset Aware releases on GitHub, by the server (PACKS_URL) and by ' +
    'the Windows installer, with the server certificate checked, then checked against SHA-256.',
    { type: 'tls', version: 'as negotiated (1.2 minimum)', cryptoRefArray: ['crypto/algorithm/sha-256'] },
    [at('server.js', 'const PACKS_URL'), at('server.js', "PACKS_URL + 'SHA256SUMS.txt'"),
     at('server.js', "const res = await fetch(url"), at('deploy/windows/portal.iss', 'PacksUrl = ')]);

protocol('crypto/protocol/https-update-check', 'HTTPS to the GitHub releases API (update check)',
    'An administrator can ask whether a newer version exists. Aware reads the latest release from api.github.com over ' +
    'HTTPS with the certificate checked, and only compares version numbers: nothing is downloaded here.',
    { type: 'tls', version: 'as negotiated (1.2 minimum)' },
    [at('server.js', 'api.github.com/repos/offsetsecurity/offset-aware'), at('server.js', 'await fetch(RELEASES_URL')]);

protocol('crypto/protocol/registry-pull', 'Docker update: image pull from ghcr.io',
    'Docker installs only: the updater container pulls the new image by its version tag from ghcr.io (the default; ' +
    'UPDATER_IMAGE_NAME can name another registry), through Docker, ' +
    'over TLS. To go back it uses the image named in .env (a tag), or the running image\'s ID if .env names none. No ' +
    'signature or digest is checked: the update trusts ghcr.io over TLS.',
    { type: 'tls', version: 'as negotiated by Docker' },
    [at('deploy/docker/updater.js', 'compose("pull"'), at('deploy/docker/updater.js', 'ghcr.io/offsetsecurity/offset-aware')]);

protocol('crypto/protocol/https-node-download', 'Zip install: Node.js download from nodejs.org',
    'The zip\'s setup.ps1 installs Node.js when it is missing: it reads nodejs.org/dist/index.json and downloads the ' +
    'MSI over HTTPS, with TLS 1.2 set for the PowerShell session. The download is checked only for size: not against ' +
    'the SHASUMS published by Node.js, and not for its signature, before msiexec runs it. The .exe installer bundles ' +
    'Node.js and does not download it.',
    { type: 'tls', version: '1.2' },
    [at('setup.ps1', 'SecurityProtocolType]::Tls12'), at('setup.ps1', 'Invoke-RestMethod -Uri "https://nodejs.org'),
     at('setup.ps1', 'Invoke-WebRequest -Uri $downloadUrl')]);

protocol('crypto/protocol/npm-registry', 'Zip install and update: npm packages from registry.npmjs.org',
    'The zip\'s setup.ps1 and update.ps1 run npm install on the customer\'s server: packages come from ' +
    'registry.npmjs.org over HTTPS, with the certificate checked, and each is checked against its SHA-512 in ' +
    'package-lock.json. The .exe installer and the Docker image bring their packages with them.',
    { type: 'tls', version: 'as negotiated (1.2 minimum)', cryptoRefArray: ['crypto/algorithm/sha-512'] },
    [at('setup.ps1', '"/c `"npm install`""'), at('update.ps1', '"/c `"npm install`""')]);

// Certificates

certificate('crypto/certificate/self-signed', 'Self-signed HTTPS certificate',
    'Made on first start when no certificate has been uploaded: CN=localhost, names localhost and 127.0.0.1, ' +
    'RSA-2048, signed with SHA-1. The code asks for 3650 days, but selfsigned 5 ignores that option and makes it valid ' +
    'for 365 days; it is not renewed when it runs out. Browsers say "Not secure" until an administrator uploads a ' +
    'certificate.',
    { subjectName: 'CN=localhost', issuerName: 'CN=localhost', certificateExtension: '.pem',
      signatureAlgorithmRef: 'crypto/algorithm/sha1-rsa', subjectPublicKeyRef: 'crypto/key/self-signed-private' },
    [at('tls.js', SELF_SIGNED_CALL)]);

certificate('crypto/certificate/uploaded', 'Uploaded HTTPS certificate',
    'The certificate an administrator uploads under Settings, as PEM files or one .pfx/.p12, with an RSA or an EC key. ' +
    'A password-protected PEM key or .pfx is opened with the password typed in. Refused if it has expired, is not yet ' +
    'valid, has an RSA key under 2048 bits, or the key does not belong to it. Warnings for expiry within 30 days, ' +
    'self-signed, no Subject Alternative Name, or not issued for PORTAL_URL.',
    { certificateExtension: '.pem/.crt/.cer/.key or .pfx/.p12' },
    [at('tls.js', 'new crypto.X509Certificate('), at('tls.js', 'crypto.createPrivateKey('),
     at('tls.js', 'checkPrivateKey('), at('tls.js', 'tls.createSecureContext({ pfx, passphrase: password })'),
     at('tls.js', '{ pfx: Buffer.from(stored.pfx'), at('tls.js', 'tls.createSecureContext(options)'),
     at('tls.js', 'cert.verify(cert.publicKey)')]);

// Keys and secrets

material('crypto/secret/session-secret', 'SESSION_SECRET',
    'The one long-lived secret. Signs the sign-in cookie and is the source of both AES keys. Made from the Windows ' +
    'cryptographic generator: 48 bytes (384 bits) by the .exe installer, 32 bytes (256 bits) by the zip\'s setup.ps1; ' +
    'for Docker the operator makes it (the guide says 48 bytes). Kept across upgrades. Lives in the .env file: on ' +
    'Windows in the install folder, where the installer limits that file to administrators and the service; for ' +
    'Docker in the operator\'s .env. Not rotated automatically: changing it signs everybody out and makes the stored ' +
    'mail and .pfx passwords unreadable, so they have to be typed in again. In production Aware will not start ' +
    'without it; outside production it falls back to a fixed development value.',
    { type: 'secret-key', format: 'hex',
      securedBy: { mechanism: 'File permissions on .env', algorithmRef: 'crypto/algorithm/csprng' } },
    [at('setup.ps1', '"SESSION_SECRET=$randomStr"'), at('deploy/windows/portal.iss', "'SESSION_SECRET=' + Secret"),
     at('server.js', "process.env.SESSION_SECRET === 'change-me"), at('secure_folders.js', "path.join(appDir, '.env')")]);

material('crypto/key/smtp-password-key', 'Key for the stored mail password',
    '256-bit AES key derived from SESSION_SECRET with scrypt each time Aware starts. Held only in memory.',
    { type: 'secret-key', size: 256, algorithmRef: 'crypto/algorithm/aes-256-gcm',
      securedBy: { mechanism: 'Derived at start, never stored', algorithmRef: 'crypto/algorithm/scrypt' } },
    [at('server.js', 'const ENCRYPTION_KEY')]);

material('crypto/key/pfx-password-key', 'Key for the stored .pfx password',
    '256-bit AES key derived from SESSION_SECRET with scrypt when needed. Held only in memory.',
    { type: 'secret-key', size: 256, algorithmRef: 'crypto/algorithm/aes-256-gcm',
      securedBy: { mechanism: 'Derived when used, never stored', algorithmRef: 'crypto/algorithm/scrypt' } },
    [at('tls.js', 'const secretKey')]);

material('crypto/credential/smtp-password', 'Mail server (SMTP) password',
    'Typed in by an administrator; stored in the database with AES-256-GCM. A value saved by an older version stays in ' +
    'its old form (AES-256-CBC, or plain text from before encryption) until the password is typed in again. Shown ' +
    'back only as ********.',
    { type: 'password', format: 'v2:iv:tag:ciphertext (hex)',
      securedBy: { mechanism: 'AES-256-GCM', algorithmRef: 'crypto/algorithm/aes-256-gcm' } },
    [at('server.js', 'finalPass = encryptSmtpPass('), at('server.js', "if (smtp_pass === '********'")]);

material('crypto/credential/pfx-password', '.pfx certificate password',
    'Typed in with an uploaded .pfx; stored encrypted in uploaded-certificate.json in the certificate folder.',
    { type: 'password', format: 'iv:tag:ciphertext (hex)',
      securedBy: { mechanism: 'AES-256-GCM', algorithmRef: 'crypto/algorithm/aes-256-gcm' } },
    [at('tls.js', 'passphrase: seal(')]);

const FILE_PROTECTION = 'Not encrypted; protected by file permissions: mode 0600 on Linux and in Docker, and on Windows ' +
    'the data folder\'s permissions, which the installer limits to administrators and the service.';
material('crypto/key/self-signed-private', 'Self-signed certificate private key',
    `RSA-2048 private key in key.pem in the certificate folder (CERT_DIR). ${FILE_PROTECTION}`,
    { type: 'private-key', size: 2048, format: 'PEM', algorithmRef: 'crypto/algorithm/rsa',
      securedBy: { mechanism: 'File permissions' } },
    [at('tls.js', 'fs.writeFileSync(selfSignedKey')]);

material('crypto/key/uploaded-private', 'Uploaded certificate private key',
    'PEM upload: the key is stored without its password, as PKCS#8 PEM, in uploaded-certificate.json, so the server ' +
    `can open it alone at every start. PFX upload: stored as uploaded, its password encrypted. ${FILE_PROTECTION}`,
    { type: 'private-key', format: 'PKCS#8 PEM, or PKCS#12', securedBy: { mechanism: 'File permissions' } },
    [at('tls.js', "key.export({ type: 'pkcs8'"), at('tls.js', 'fs.writeFileSync(next')]);

material('crypto/token/session-id', 'Session ID',
    '24 random bytes, made by express-session (uid-safe), sent in the signed aware.sid cookie, stored in ' +
    'sessions.sqlite. Ends after 8 hours, and at once when the account is removed or its password is reset.',
    { type: 'token', size: 192,
      securedBy: { mechanism: 'HMAC-SHA256 cookie signature', algorithmRef: 'crypto/algorithm/hmac-sha256' } },
    [at('server.js', 'store: new SQLiteStore(')]);

material('crypto/digest/password-hashes', 'Account password hashes',
    'bcrypt hashes in the users table of database.sqlite. New and reset accounts get a random starting password that ' +
    'must be changed at the first sign-in.',
    { type: 'digest', format: 'bcrypt $2a$10$', algorithmRef: 'crypto/algorithm/bcrypt' },
    [at('server.js', 'function startingPassword')]);

// —— coverage: nothing in the code that is not listed ———————————————

// Lines the search finds that are not a use of cryptography, each with why.
const NOT_CRYPTO = [
    ['server.js', '// The mail password is stored with AES-256-GCM', 'a comment'],
    ['server.js', '// Each pack is checked against the checksum', 'a comment'],
    ['server.js', "const bcrypt = require('bcryptjs')", 'loads the library'],
    ['init_admin.js', "const bcrypt = require('bcryptjs')", 'loads the library'],
    ['reset_admin_password.js', "const bcrypt = require('bcryptjs')", 'loads the library'],
    ['tls.js', "const selfsigned = require('selfsigned')", 'loads the library'],
    ['tls.js', '* it makes its own, self-signed one', 'a comment'],
    ['tls.js', 'x509: new crypto.X509Certificate(pem)', 'parses an uploaded certificate; listed under the uploaded certificate'],
    ['tls.js', 'return { pfx, passphrase: password }', 'returns the checked .pfx'],
    ['tls.js', 'function fromPfx(pfx, password)', 'the function header'],
    ['tls.js', 'return crypto.createPrivateKey(encrypted', 'opens a PEM key; the line above it is listed under the uploaded certificate'],
    ['tls.js', 'fingerprint: cert.fingerprint256', 'listed under SHA-256'],
    ['setup.ps1', '# 32 random bytes from Windows', 'a comment'],
    ['setup.ps1', "Write-Log \"ERROR: 'npm install' failed", 'a log message'],
    ['deploy/docker/env.example', 'docker run --rm node', 'the instruction line; listed under the random generator'],
    ['server.js', '${info.fingerprint}', 'writes the certificate fingerprint to the log'],
    ['public/index.html', 'escapeHtml(c.fingerprint)', 'shows the certificate fingerprint'],
    ['.github/workflows/release.yml', 'docker pull ghcr.io/', 'instructions in the release notes'],
    ['.github/workflows/docker-image.yml', 'echo "docker pull', 'instructions in the build summary'],
    ['.github/workflows/release.yml', 'sha256sum -c', 'build only: checks the CycloneDX schema files'],
    ['.github/workflows/release.yml', 'curl -fsSL -o "$RUNNER_TEMP/cdx/$f"', 'build only: fetches the CycloneDX schema files, then checked by SHA-256'],
    ['.github/workflows/release.yml', 'npm install --package-lock-only', 'build only: updates the lockfile for the SBOM, installs nothing'],
    ['deploy/windows/build.ps1', 'npm install', 'build machine only: installs the packages bundled into the .exe, checked by SHA-512'],
    ['.github/workflows/release.yml', '"offset-aware-$v.zip" "offset-aware-$v.zip.sha256"', 'publishes the checksum'],
];
const notCrypto = new Set();
for (const [f, s] of NOT_CRYPTO) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    let found = false;
    lines(f).forEach((l, i) => { if (l.includes(s)) { notCrypto.add(`${f}:${i + 1}`); found = true; } });
    if (!found) problems.push(`NOT_CRYPTO names "${s}" in ${f}, which is no longer there: take it out.`);
}
// The page's own requests. Its Content Security Policy (connect-src 'self',
// server.js) lets the browser connect only to Aware itself, over the web
// server's TLS, which is listed.
const SAME_ORIGIN_PAGE = 'public/index.html';
if (!lines('server.js').some((l) => l.includes(`connectSrc: ["'self'"]`))) {
    problems.push("server.js no longer limits the page to connect-src 'self': the page's fetch calls need listing.");
}
const covered = new Set(assets.flatMap((a) => a.evidence.occurrences.map((o) => `${o.location}:${o.line}`)));
for (const f of scanned()) {
    lines(f).forEach((l, i) => {
        if (!CRYPTO_CALL.test(l)) return;
        // Comments and log messages only mention things.
        const comment = /\.(js|html)$/.test(f) ? /^\s*(\/\/|\/\*|\* )/ : /\.iss$/.test(f) ? /^\s*(;|\/\/)/ : /^\s*#/;
        if (comment.test(l) || (/^\s*Write-Log\s+"/.test(l) && !l.includes('$('))) return;
        if (f === SAME_ORIGIN_PAGE && /\bfetch\(/.test(l) && !/https?:\/\//.test(l)) return;
        const key = `${f}:${i + 1}`;
        if (!covered.has(key) && !notCrypto.has(key)) {
            problems.push(`${key} is not in the CBOM: ${l.trim().slice(0, 120)}`);
        }
    });
}

if (problems.length) {
    console.error('The CBOM was not written:\n  ' + [...new Set(problems)].join('\n  '));
    process.exit(1);
}

// —— libraries that provide the cryptography ——————————————————————

const appRef = `offset-aware@${version}`;
const libs = [
    { type: 'library', 'bom-ref': 'lib/nodejs-crypto', name: 'Node.js crypto, tls and https', version: nodeVersion,
      description: `Built into Node.js ${nodeVersion} (OpenSSL ${openssl}): AES, scrypt, SHA-256, HMAC, RSA, ECDSA, ` +
        'X.509, TLS with its key exchange, and the random generator. The Windows installer bundles this version; the ' +
        'Docker image uses node:24-alpine as it is on the build day.',
      purl: `pkg:generic/nodejs@${nodeVersion}`,
      properties: [{ name: 'openssl', value: openssl }, { name: 'tls-default-ciphers', value: defaultCiphers },
          { name: 'tls-default-min-version', value: sameNode ? tls.DEFAULT_MIN_VERSION : NOT_CHECKED }] },
    ...[
        ['bcryptjs', 'bcrypt in pure JavaScript: password hashing'],
        ['express-session', 'Sessions and the signed sign-in cookie'],
        ['cookie-signature', 'HMAC-SHA256 signature of the cookie'],
        ['uid-safe', 'Random session IDs'],
        ['selfsigned', 'Makes the self-signed certificate'],
        ['nodemailer', 'SMTP client: TLS to the mail server'],
    ].map(([name, description]) => {
        const v = pkgVersion(name);
        return { type: 'library', 'bom-ref': `pkg:npm/${name}@${v}`, name, version: v, description, purl: `pkg:npm/${name}@${v}` };
    }),
];
const provides = {
    'lib/nodejs-crypto': ['crypto/algorithm/aes-256-gcm', 'crypto/algorithm/aes-256-cbc', 'crypto/algorithm/scrypt',
        'crypto/algorithm/sha-256', 'crypto/algorithm/csprng', 'crypto/algorithm/rsa', 'crypto/algorithm/ecdsa',
        'crypto/algorithm/x25519mlkem768', 'crypto/algorithm/ecdhe', 'crypto/algorithm/rsa-key-transport',
        'crypto/algorithm/tls-aead', 'crypto/protocol/tls-web', 'crypto/protocol/https-packs',
        'crypto/protocol/https-update-check'],
    [`pkg:npm/bcryptjs@${pkgVersion('bcryptjs')}`]: ['crypto/algorithm/bcrypt'],
    [`pkg:npm/cookie-signature@${pkgVersion('cookie-signature')}`]: ['crypto/algorithm/hmac-sha256'],
    [`pkg:npm/uid-safe@${pkgVersion('uid-safe')}`]: ['crypto/token/session-id'],
    [`pkg:npm/selfsigned@${pkgVersion('selfsigned')}`]: ['crypto/certificate/self-signed', 'crypto/algorithm/sha1-rsa'],
    [`pkg:npm/nodemailer@${pkgVersion('nodemailer')}`]: ['crypto/protocol/tls-smtp', 'crypto/protocol/ethereal'],
};

// What a reader should know. Each says whether it is about Aware's own code.
const observations = [
    'Finding: the self-signed certificate is valid 365 days, not the 3650 the code asks for, and is not renewed when it runs out (Aware\'s code, tls.js; selfsigned 5 ignores the days option).',
    'Finding: mail (SMTP) with "Secure" off uses STARTTLS only when offered; requireTLS is not set, so the password can go unencrypted (Aware\'s code, server.js).',
    'Finding: the zip\'s setup.ps1 runs the Node.js installer it downloads without checking its SHA-256 or signature (Aware\'s code, setup.ps1). The .exe installer is not affected.',
    'Finding: with no mail server set, emails go to the outside Ethereal test service, with each person\'s email address and their starting or reset password (Aware\'s code, server.js).',
    'Finding: TLS 1.2 accepts RSA key transport suites (no forward secrecy) and AES-CBC with HMAC-SHA1, through "HIGH" in the Node.js default list (Aware sets no cipher list).',
    'Finding: the self-signed certificate is signed with SHA-1 (Aware\'s code, tls.js names no algorithm).',
    'Uploaded EC certificates are accepted without a curve or size check by Aware; OpenSSL\'s own limits apply (Aware\'s code, tls.js).',
    'TLS minimum version is the Node.js default, TLS 1.2 (not set in Aware\'s code; acceptable today).',
    'Docker updates are pulled by tag from ghcr.io with no signature or digest check (Aware\'s updater; written down in updater.js).',
    'Mail passwords saved by old versions stay in AES-256-CBC (no integrity check) or plain text until typed in again (Aware\'s code).',
    'The scrypt salts are fixed labels, not random. The input is a random secret of 256 bits or more, so this costs nothing in practice (Aware\'s code, informational).',
    'The database, the sessions file and backups are not encrypted by Aware; they rely on the server\'s disk encryption and file permissions (by design).',
    'Quantum: the TLS 1.3 key exchange is hybrid post-quantum (X25519MLKEM768) with current browsers; certificate signatures (RSA, ECDSA) and the classical fallback exchanges are not quantum-safe; AES-256 and SHA-256 are fine (Node.js and industry-wide).',
    'The vendored PDF library (public/jspdf.umd.min.js) contains its own MD5, RC4-40 PDF encryption and Math.random code; Aware uses it only to draw completion certificates, and turns on no PDF encryption (third-party code).',
    'The Docker health check connects to the portal on localhost without checking its certificate (Aware\'s Dockerfile; localhost only, informational).',
];

const cbom = {
    bomFormat: 'CycloneDX', specVersion: '1.6',
    serialNumber: 'urn:uuid:' + crypto.randomUUID(), version: 1,
    metadata: {
        timestamp: new Date().toISOString(),
        lifecycles: [{ phase: 'build' }],
        tools: { components: [{ type: 'application', name: 'offset-aware make-cbom', version: '3',
            description: 'deploy/cbom/make-cbom.js: written from the source code; every listed place checked against it' }] },
        component: { type: 'application', 'bom-ref': appRef, name: 'Offset Aware', version,
            supplier: { name: 'Offset Security' }, licenses: [{ license: { id: 'Apache-2.0' } }],
            purl: `pkg:github/offsetsecurity/offset-aware@v${version}` },
        supplier: { name: 'Offset Security' },
        properties: observations.map((value, i) => ({ name: `offset:observation:${i + 1}`, value })),
    },
    components: [...libs, ...assets],
    dependencies: [
        { ref: appRef, dependsOn: libs.map((l) => l['bom-ref']) },
        ...libs.map((l) => ({ ref: l['bom-ref'], ...(provides[l['bom-ref']] ? { provides: provides[l['bom-ref']] } : {}) })),
    ],
};

fs.writeFileSync(outFile, JSON.stringify(cbom, null, 2) + '\n');
const count = (t) => assets.filter((a) => a.cryptoProperties.assetType === t).length;
console.log(`CBOM written: ${assets.length} cryptographic assets (${count('algorithm')} algorithms, ${count('protocol')} protocols, ` +
    `${count('certificate')} certificates, ${count('related-crypto-material')} keys and secrets), ${libs.length} libraries.` +
    (sameNode ? '' : ` OpenSSL and TLS defaults not checked: run with Node.js ${nodeVersion}.`));
