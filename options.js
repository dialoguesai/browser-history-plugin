import { installationStorage } from './lib/installationStorage.js';
import { getControlPlaneUrl } from './lib/config.js';
import {
    buildGrantConnectUrl,
    exchangeGrantCode,
    preflightGrantConnect
} from './lib/grantAccess.js';
import { ensureInstallRedirects, redirectUrisForThisInstall } from './lib/registerRedirect.js';
import { DEFAULT_LOCAL_TOPOS_URL, probeLocalTopos } from './lib/toposIngest.js';

const urlInput = document.getElementById('supabaseUrl');
const keyInput = document.getElementById('anonKey');
const listInput = document.getElementById('skipList');
const deviceNameInput = document.getElementById('deviceName');
const showStarButtonInput = document.getElementById('showStarButton');
const saveButton = document.getElementById('save');
const statusText = document.getElementById('status');
const attachDialoguesBtn = document.getElementById('attachDialogues');
const detachDialoguesBtn = document.getElementById('detachDialogues');
const attachStatusSpan = document.getElementById('attachStatus');
const localUrlInput = document.getElementById('toposLocalUrl');
const localKeyInput = document.getElementById('toposLocalKey');
const connectLocalBtn = document.getElementById('connectLocalTopos');
const disconnectLocalBtn = document.getElementById('disconnectLocalTopos');
const localStatusSpan = document.getElementById('localToposStatus');
const localCommandPre = document.getElementById('localPusherCommand');

let grantQueryHandled = false;

function setTab(name) {
    const tab = String(name || '').trim();
    if (!tab) return;
    document.querySelectorAll('.tabs [data-tab]').forEach((btn) => {
        const isActive = btn.getAttribute('data-tab') === tab;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    document.querySelectorAll('.panel[data-panel]').forEach((panel) => {
        const isActive = panel.getAttribute('data-panel') === tab;
        panel.classList.toggle('active', isActive);
        panel.hidden = !isActive;
    });
}

function initTabs() {
    const nav = document.querySelector('nav.tabs');
    if (!nav) return;
    nav.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tab]');
        if (!btn || !nav.contains(btn)) return;
        e.preventDefault();
        setTab(btn.getAttribute('data-tab'));
    });
    setTab('topos');
}

function updateAttachUI(items) {
    const hasToken = !!(items.dialoguesToken && items.dialoguesResourceId);
    attachDialoguesBtn.style.display = hasToken ? 'none' : 'inline-flex';
    detachDialoguesBtn.style.display = hasToken ? 'inline-flex' : 'none';
    if (hasToken) {
        setAttachStatus('Connected to Topos', 'green');
    } else {
        attachStatusSpan.textContent = '';
        attachStatusSpan.style.color = '';
    }
}

function setAttachStatus(message, color = '') {
    attachStatusSpan.textContent = message || '';
    attachStatusSpan.style.color = color || '';
}

function setLocalStatus(message, color = '') {
    localStatusSpan.textContent = message || '';
    localStatusSpan.style.color = color || '';
}

/** The exact enrolment command for THIS install: the origin is this extension's own, never a wildcard. */
function localPusherCommand() {
    const extensionUrl = new URL(chrome.runtime.getURL(''));
    const origin = `${extensionUrl.protocol}//${extensionUrl.host}`;
    return `topos-node pushers add browser-history-plugin --sources browser_visits,browser_events --origin ${origin}`;
}

function updateLocalUI(items) {
    const connected = !!items.toposLocalKey;
    connectLocalBtn.style.display = connected ? 'none' : 'inline-flex';
    disconnectLocalBtn.style.display = connected ? 'inline-flex' : 'none';
    localKeyInput.disabled = connected;
    localUrlInput.value = items.toposLocalUrl || DEFAULT_LOCAL_TOPOS_URL;
    if (connected) {
        localKeyInput.value = '';
        localKeyInput.placeholder = 'key saved on this computer';
        const sources = Array.isArray(items.toposLocalSources) && items.toposLocalSources.length
            ? ` (writes ${items.toposLocalSources.join(', ')})` : '';
        setLocalStatus(`Connected to the local Topos${sources}`, 'green');
    } else {
        localKeyInput.placeholder = 'tpw_browser-history-plugin.…';
        setLocalStatus('');
    }
}

connectLocalBtn.addEventListener('click', async () => {
    const url = localUrlInput.value.trim() || DEFAULT_LOCAL_TOPOS_URL;
    const key = localKeyInput.value.trim();
    if (!key) {
        setLocalStatus('Paste the key the terminal printed.', 'red');
        return;
    }
    setLocalStatus('Checking the key with the node…');
    try {
        const me = await probeLocalTopos(url, key);
        await installationStorage.set({ toposLocalUrl: url, toposLocalKey: key, toposLocalSources: me.sources || [] });
        await installationStorage.remove(['dialoguesConnectionExpired', 'dialoguesEngineWarning']);
        localKeyInput.value = '';
        updateLocalUI({ toposLocalKey: key, toposLocalUrl: url, toposLocalSources: me.sources || [] });
    } catch (e) {
        const status = e?.status ? ` (${e.status})` : '';
        setLocalStatus(`The node did not accept the key${status}: ${e?.message || e}`, 'red');
    }
});

disconnectLocalBtn.addEventListener('click', async () => {
    await installationStorage.remove(['toposLocalKey', 'toposLocalSources', 'dialoguesConnectionExpired', 'dialoguesEngineWarning']);
    localKeyInput.value = '';
    updateLocalUI({ toposLocalUrl: localUrlInput.value.trim() });
    setLocalStatus('Disconnected here. The node still holds the enrolment until you run `topos-node pushers disconnect browser-history-plugin`.');
});

function _saveTokenAndResourceId(access_token, resource_id) {
    const controlPlaneUrl = getControlPlaneUrl();
    installationStorage.set(
            {
                dialoguesToken: access_token,
                dialoguesResourceId: resource_id,
                dialoguesControlPlaneUrl: controlPlaneUrl
            },
        () => {
            updateAttachUI({ dialoguesToken: access_token, dialoguesResourceId: resource_id });
            setAttachStatus('Connected to Topos', 'green');
            installationStorage.remove(['_grantPendingState', '_grantPkceVerifier', '_grantQueryProcessed']);
            _closeApprovalTabIfNeeded();
        }
    );
}

function _closeApprovalTabIfNeeded() {
    installationStorage.get(['_approvalTabId'], (result) => {
        const tabId = result._approvalTabId;
        if (tabId != null) {
            chrome.tabs.remove(tabId, () => installationStorage.remove('_approvalTabId'));
        }
    });
}

async function completeGrantFromCode(code, stateFromUrl) {
    const stored = await installationStorage.get({
        _grantPendingState: '',
        _grantPkceVerifier: ''
    });
    const { runToken, resourceId } = await exchangeGrantCode({
        controlPlaneUrl: getControlPlaneUrl(),
        code,
        codeVerifier: stored._grantPkceVerifier,
        stateFromUrl,
        expectedState: stored._grantPendingState
    });
    _saveTokenAndResourceId(runToken, resourceId);
}

async function parseGrantRedirectQuery() {
    if (grantQueryHandled) return;
    const qs = new URLSearchParams(window.location.search);
    const code = (qs.get('code') || '').trim();
    const error = (qs.get('error') || '').trim();
    const stateFromUrl = (qs.get('state') || '').trim();
    if (!code && !error) return;
    grantQueryHandled = true;
    if (error) {
        setAttachStatus(`Grant Access error: ${error}`, 'red');
        return;
    }
    try {
        await completeGrantFromCode(code, stateFromUrl);
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    } catch (e) {
        setAttachStatus(`Grant exchange failed: ${e?.message || e}`, 'red');
    }
}

function launchChromeApproval(url) {
    return new Promise((resolve, reject) => {
        chrome.identity.launchWebAuthFlow({ url, interactive: true }, responseUrl => {
            const message = chrome.runtime.lastError?.message;
            if (message || !responseUrl) reject(new Error(message || 'Approval was cancelled.'));
            else resolve(responseUrl);
        });
    });
}

attachDialoguesBtn.addEventListener('click', async () => {
    attachDialoguesBtn.disabled = true;
    setAttachStatus('Preparing to connect this browser…');
    let problem = 'Could not register this browser';
    try {
        const base = getControlPlaneUrl();
        const cachedRegistration = await ensureInstallRedirects(base);
        problem = 'Could not open Dialogues approval';
        const { url, pendingState, codeVerifier } = await buildGrantConnectUrl(base, { forceLogin: true });
        try {
            await preflightGrantConnect(url);
        } catch (error) {
            // An allowlist entry can be removed after this browser registers. Ask
            // the server for a fresh registration once when it rejects a cached one.
            if (!cachedRegistration || error.code !== 'invalid_redirect_uri') throw error;
            problem = 'Could not register this browser';
            await ensureInstallRedirects(base, { refreshRegistration: cachedRegistration });
            problem = 'Could not open Dialogues approval';
            await preflightGrantConnect(url);
        }
        await installationStorage.set({ _grantPendingState: pendingState, _grantPkceVerifier: codeVerifier });
        if (redirectUrisForThisInstall().browser !== 'safari' && chrome.identity?.launchWebAuthFlow) {
            const responseUrl = await launchChromeApproval(url);
            problem = 'Could not complete Dialogues approval';
            const parsed = new URL(responseUrl);
            const error = (parsed.searchParams.get('error') || '').trim();
            if (error) throw new Error(error);
            const code = (parsed.searchParams.get('code') || '').trim();
            if (!code) throw new Error('No authorization code in redirect');
            grantQueryHandled = true;
            await completeGrantFromCode(code, parsed.searchParams.get('state') || '');
        } else {
            chrome.tabs.create({ url }, (tab) => installationStorage.set({ _approvalTabId: tab.id }));
        }
    } catch (error) {
        const message = error.status === 429 || error.code === 'rate_limited'
            ? 'Dialogues is temporarily limiting browser setup. Wait a few minutes and try Attach Dialogues again.'
            : problem + ': ' + (error.message || error);
        setAttachStatus(message, 'red');
    } finally {
        attachDialoguesBtn.disabled = false;
    }
});

detachDialoguesBtn.addEventListener('click', () => {
    installationStorage.remove(
        ['dialoguesToken', 'dialoguesResourceId', 'dialoguesConnectionExpired', 'dialoguesEngineWarning'],
        () => {
            updateAttachUI({});
            setAttachStatus('');
        }
    );
});

saveButton.addEventListener('click', async () => {
    const supabaseUrl = urlInput.value.trim();
    const anonKey = keyInput.value.trim();
    const skipDomains = listInput.value
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
    const device_name = deviceNameInput.value.trim().slice(0, 120);
    await installationStorage.set({ device_name });
    const showStarButton = !!showStarButtonInput.checked;
    chrome.storage.sync.set(
        { supabaseUrl, anonKey, supabaseActorColumns: document.getElementById('supabaseActorColumns').checked, skipDomains, showStarButton },
        () => {
            // Saving re-arms the Supabase sink after an auth/RLS auto-disable.
            chrome.storage.sync.remove('supabaseSinkDisabledReason');
            const sinkStatus = document.getElementById('supabaseSinkStatus');
            if (sinkStatus) sinkStatus.style.display = 'none';
            statusText.style.visibility = 'visible';
            setTimeout(() => {
                statusText.style.visibility = 'hidden';
            }, 1500);
        }
    );
});

async function loadStarredWebsites() {
    const container = document.getElementById('starredWebsites');
    const { listStarredWebsites } = await import('./lib/supabaseIngest.js');
    const { configured, data, error } = await listStarredWebsites();
    if (!configured) {
        container.textContent = 'Configure Supabase to list starred sites here.';
        return;
    }
    if (error) {
        container.textContent = 'Error loading starred websites.';
        return;
    }
    if (!data?.length) {
        container.textContent = 'No starred websites yet.';
        return;
    }
    const list = document.createElement('ul');
    data.forEach((item) => {
        const li = document.createElement('li');
        const link = document.createElement('a');
        try { if (!['http:', 'https:'].includes(new URL(item.url).protocol)) return; } catch { return; }
        link.href = item.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = item.title || item.url;
        li.appendChild(link);
        list.appendChild(li);
    });
    container.replaceChildren(list);
}

document.addEventListener('DOMContentLoaded', async () => {
    initTabs();
    void parseGrantRedirectQuery();
    const local = await installationStorage.get({ device_name: '', dialoguesToken: '', dialoguesResourceId: '',
        toposLocalKey: '', toposLocalUrl: '', toposLocalSources: [] });
    localCommandPre.textContent = localPusherCommand();
    updateLocalUI(local);
    const items = await chrome.storage.sync.get({
        supabaseActorColumns: false,
        supabaseUrl: '',
        anonKey: '',
        skipDomains: [],
        showStarButton: false,
        supabaseSinkDisabledReason: ''
    });
    document.getElementById('supabaseActorColumns').checked = items.supabaseActorColumns;
    urlInput.value = items.supabaseUrl;
    keyInput.value = items.anonKey;
    if (items.supabaseSinkDisabledReason) {
        const sinkStatus = document.getElementById('supabaseSinkStatus');
        if (sinkStatus) {
            sinkStatus.textContent = items.supabaseSinkDisabledReason;
            sinkStatus.style.display = 'block';
        }
    }
    listInput.value = (items.skipDomains || []).join('\n');
    deviceNameInput.value = local.device_name || '';
    showStarButtonInput.checked = items.showStarButton === true;
    updateAttachUI(local);
    chrome.storage.sync.remove(['dialoguesClientSecret', 'dialoguesUrl']);
    void loadStarredWebsites();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (
        changes.dialoguesToken ||
        changes.dialoguesResourceId ||
        changes._grantQueryProcessed
    ) {
        installationStorage.get(['dialoguesToken', 'dialoguesResourceId'], updateAttachUI);
    }
});
