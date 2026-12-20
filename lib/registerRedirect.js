import { DIALOGUES_CONNECT_APP_ID, DIALOGUES_CONNECT_SETUP_KEY, getExtensionRegisterKey } from './config.js';

const LOCAL_REGISTRATION_KEY = 'dialoguesRedirectRegistration';
const MIN_RETRY_DELAY_MS = 60_000;
let registrationQueue = Promise.resolve();

/** Only an explicit attach should register. Store the result with this install, and serialize options tabs. */
export function ensureInstallRedirects(controlPlaneUrl, { refreshRegistration } = {}) {
    const base = String(controlPlaneUrl || '').replace(/\/$/, '');
    const { browser, extensionId, optionsPage } = redirectUrisForThisInstall();
    const identity = JSON.stringify([base, browser, extensionId, optionsPage, DIALOGUES_CONNECT_SETUP_KEY]);
    const register = async () => {
        const stored = (await chrome.storage.local.get(LOCAL_REGISTRATION_KEY))[LOCAL_REGISTRATION_KEY];
        if (stored?.identity === identity) {
            if (stored.retryAt > Date.now()) {
                const error = new Error('Dialogues is temporarily limiting browser registration. Wait a few minutes and try again.');
                error.status = 429;
                throw error;
            }
            if (stored.registrationId && stored.registrationId !== refreshRegistration) return stored.registrationId;
        }
        try {
            await registerInstallRedirects(base);
        } catch (error) {
            if (error.status === 429) {
                await chrome.storage.local.set({
                    [LOCAL_REGISTRATION_KEY]: { identity, retryAt: Date.now() + Math.max(error.retryDelay || 0, MIN_RETRY_DELAY_MS) }
                });
            } else if (refreshRegistration && stored?.identity === identity) {
                await chrome.storage.local.remove(LOCAL_REGISTRATION_KEY);
            }
            throw error;
        }
        await chrome.storage.local.set({ [LOCAL_REGISTRATION_KEY]: { identity, registrationId: crypto.randomUUID() } });
        return null;
    };
    if (globalThis.navigator?.locks) return navigator.locks.request(LOCAL_REGISTRATION_KEY, register);
    const result = registrationQueue.then(register);
    registrationQueue = result.catch(() => {});
    return result;
}

async function resolveExtensionRegisterKey() {
    const fromConfig = getExtensionRegisterKey();
    if (fromConfig) return fromConfig;
    const { extensionRegisterKey } = await chrome.storage.sync.get({ extensionRegisterKey: '' });
    return String(extensionRegisterKey || '').trim();
}

/**
 * Register this install's chrome-extension + chromiumapp.org redirect URIs on Control Plane.
 * POST /v1/apps/{app_id}/extension-install/redirects (legacy register-install-redirects still works).
 */
export async function registerInstallRedirects(controlPlaneUrl) {
    const base = String(controlPlaneUrl || '').replace(/\/$/, '');
    if (!base) {
        throw new Error('Control Plane URL is required');
    }
    const install = redirectUrisForThisInstall();
    const extensionId = install.extensionId;
    const url = `${base}/v1/apps/${DIALOGUES_CONNECT_APP_ID}/extension-install/redirects`;
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    const registerKey = await resolveExtensionRegisterKey();
    if (registerKey) {
        headers['X-Topos-Extension-Register-Key'] = registerKey;
    }
    const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ extension_id: extensionId, ...(install.browser === 'safari' ? { browser: 'safari', redirect_uri: install.optionsPage } : {}) })
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
        const detail = payload?.detail;
        const detailText =
            typeof detail === 'string'
                ? detail
                : Array.isArray(detail)
                  ? detail.map((d) => d?.msg || d?.message || '').filter(Boolean).join('; ')
                  : '';
        const msg =
            detailText ||
            payload?.error_description ||
            payload?.error ||
            `HTTP ${resp.status}`;
        const err = new Error(String(msg));
        err.status = resp.status;
        if (resp.status === 429) {
            const retryAfter = resp.headers.get('Retry-After');
            if (retryAfter) err.retryDelay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
        }
        throw err;
    }
    return {
        extensionId,
        redirectUris: payload.redirect_uris || [],
        alreadyRegistered: !!payload.already_registered,
        allowedCount: payload.allowed_redirect_uris_count
    };
}

export function redirectUrisForThisInstall() {
    const optionsPage = chrome.runtime.getURL('options.html');
    if (optionsPage.startsWith('safari-web-extension://')) {
        return { browser: 'safari', extensionId: new URL(optionsPage).hostname.toLowerCase(), optionsPage };
    }
    const id = chrome.runtime.id;
    return {
        browser: 'chrome',
        extensionId: id,
        chromiumapp: `https://${id}.chromiumapp.org/`,
        optionsPage
    };
}
