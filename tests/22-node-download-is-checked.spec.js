const { test, expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// setup.ps1 runs the Node.js installer it downloads with full rights, so it has
// to be the file Node.js published. The check is lifted out of setup.ps1 and run
// on real files; only the list of checksums is a stand-in.
test.skip(process.platform !== 'win32', 'setup.ps1 is for Windows');
const setup = path.join(__dirname, '..', 'setup.ps1');
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
let dir;
test.beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aware-node-')); });
test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** 'accepted', or the reason setup.ps1 gives for refusing `file`. */
function check(file, list, name = 'node-v24.0.0-x64.msi') {
    const listFile = path.join(dir, 'list.txt');
    fs.writeFileSync(listFile, list);
    const script = path.join(dir, 'check.ps1');
    fs.writeFileSync(script, `
param($Setup, $File, $List, $Name)
$ErrorActionPreference = 'Stop'
$tree = [System.Management.Automation.Language.Parser]::ParseFile($Setup, [ref]$null, [ref]$null)
$found = $tree.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-NodeInstaller' }, $true)
Invoke-Expression $found.Extent.Text
function Invoke-WebRequest { param($Uri, [switch]$UseBasicParsing, $TimeoutSec) @{ Content = [IO.File]::ReadAllText($List) } }
try { Assert-NodeInstaller -Path $File -Folder 'https://nodejs.example' -Name $Name; 'accepted' } catch { $_.Exception.Message }
`);
    // Playwright may run under PowerShell 7, whose module path breaks 5.1.
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'psmodulepath') delete env[k];
    return execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, setup, file, listFile, name], { encoding: 'utf8', env }).trim();
}
const listed = (file) => `${'0'.repeat(64)}  node-v24.0.0-arm64.msi\n${sha(file)}  node-v24.0.0-x64.msi\n`;

test('a file signed by the makers of Node.js, with the published checksum, is accepted', () => {
    // node.exe carries the same signature as the installer.
    expect(check(process.execPath, listed(process.execPath))).toBe('accepted');
});

test('a wrong checksum, or none, is refused', () => {
    expect(check(process.execPath, `${'0'.repeat(64)}  node-v24.0.0-x64.msi\n`)).toContain('not the one Node.js published');
    expect(check(process.execPath, `${sha(process.execPath)}  node-v24.0.0-x64.msi.txt\n`)).toContain('not in the list');
    expect(check(process.execPath, '')).toContain('not in the list');
});

test('a file nobody signed, or somebody else signed, is refused even when its checksum is listed', () => {
    const plain = path.join(dir, 'plain.msi');
    fs.writeFileSync(plain, 'not an installer');
    expect(check(plain, listed(plain))).toContain('signature is not valid');
    const other = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    expect(check(other, listed(other))).toContain('signed by someone else');
});

test('setup.ps1 is sound, and checks the file before it runs it', () => {
    const text = fs.readFileSync(setup, 'utf8');
    const checked = text.indexOf('Assert-NodeInstaller -Path $installerPath');
    expect(checked).toBeGreaterThan(-1);
    expect(checked).toBeLessThan(text.indexOf('-FilePath "msiexec.exe"'));
    const errors = execFileSync('powershell.exe', ['-NoProfile', '-Command',
        `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${setup.replace(/'/g, "''")}', [ref]$null, [ref]$e); $e.Count`], { encoding: 'utf8' });
    expect(errors.trim()).toBe('0');
});
