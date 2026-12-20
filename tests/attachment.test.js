import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureInstallRedirects, redirectUrisForThisInstall, registerInstallRedirects } from '../lib/registerRedirect.js';
import { getGrantRedirectUri, exchangeGrantCode } from '../lib/grantAccess.js';

test('Safari registers its exact runtime URL origin, never its bundle ID or a chromiumapp URL', async () => {
    const url = 'safari-web-extension://12345678-ABCD-1234-ABCD-123456789ABC/options.html';
    globalThis.chrome = { runtime: { id: 'com.example.bundle', getURL: () => url }, storage: { sync: { get: async () => ({}) } }, identity: { getRedirectURL: () => 'https://wrong.chromiumapp.org/' } };
    assert.equal(getGrantRedirectUri(), url);
    assert.equal(redirectUrisForThisInstall().extensionId, '12345678-abcd-1234-abcd-123456789abc');
    const realFetch = globalThis.fetch;
    let sent;
    globalThis.fetch = async (_url, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ redirect_uris: [url] }) }; };
    try { await registerInstallRedirects('https://cp.example.test'); } finally { globalThis.fetch = realFetch; }
    assert.deepEqual(sent, { extension_id: '12345678-abcd-1234-abcd-123456789abc', browser: 'safari', redirect_uri: url });
});

test('Chrome retains its existing identity callback; missing/mismatched OAuth state is rejected before exchange', async () => {
    globalThis.chrome = { runtime: { id: 'a'.repeat(32), getURL: p => 'chrome-extension://' + 'a'.repeat(32) + '/' + p }, identity: { getRedirectURL: () => 'https://' + 'a'.repeat(32) + '.chromiumapp.org/' } };
    assert.equal(redirectUrisForThisInstall().browser, 'chrome');
    assert.equal(getGrantRedirectUri(), 'https://' + 'a'.repeat(32) + '.chromiumapp.org/');
    await assert.rejects(exchangeGrantCode({ stateFromUrl: 'wrong', expectedState: 'expected' }), /state mismatch/);
    await assert.rejects(exchangeGrantCode({ stateFromUrl: '', expectedState: '' }), /state mismatch/);
});

function chromeRegistration(t, fetch) {
    let local = {};
    const runtime = { id: 'a'.repeat(32), getURL: (path) => `chrome-extension://${runtime.id}/${path}` };
    t.mock.method(globalThis, 'fetch', fetch);
    globalThis.chrome = { runtime, storage: {
        sync: { get: async () => ({ redirectSetupDone: true }) },
        local: {
            get: async (key) => ({ [key]: local[key] }),
            set: async (value) => { local = { ...local, ...value }; },
            remove: async (key) => { delete local[key]; }
        }
    } };
    return runtime;
}

test('concurrent attaches reuse a successful registration for this extension and Control Plane', async (t) => {
    const requests = [];
    const runtime = chromeRegistration(t, async (url, init) => {
        requests.push([new URL(url).host, JSON.parse(init.body).extension_id]);
        return Response.json({});
    });
    const base = 'https://cp.example.test';
    const [first, cached] = await Promise.all([ensureInstallRedirects(base), ensureInstallRedirects(base)]);
    assert.equal(first, null);
    assert.ok(cached);
    assert.deepEqual(requests, [['cp.example.test', runtime.id]]);

    await Promise.all([ensureInstallRedirects(base, { refreshRegistration: cached }), ensureInstallRedirects(base, { refreshRegistration: cached })]);
    assert.equal(requests.length, 2);
    runtime.id = 'b'.repeat(32);
    await ensureInstallRedirects(base);
    await ensureInstallRedirects('https://other.example.test');
    assert.deepEqual(requests.slice(2), [['cp.example.test', runtime.id], ['other.example.test', runtime.id]]);
});

test('registration honors Retry-After without spending another request during the cooldown', async (t) => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    let requests = 0;
    chromeRegistration(t, async () => ++requests === 1
        ? Response.json({ error_description: 'Too many requests.' }, { status: 429, headers: { 'Retry-After': '120' } })
        : Response.json({}));
    const base = 'https://cp.example.test';
    await assert.rejects(ensureInstallRedirects(base), { status: 429 });
    now += 119_000;
    await assert.rejects(ensureInstallRedirects(base), { status: 429 });
    assert.equal(requests, 1);
    now += 2_000;
    assert.equal(await ensureInstallRedirects(base), null);
    assert.equal(requests, 2);
});
