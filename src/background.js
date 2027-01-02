import { initialState, isTwitterUrl } from './rules.js';
import { deleteCookies, endLogin } from './logout.js';

const TWITTER_PAGES = ['*://*.x.com/*', '*://*.twitter.com/*'];
const BLOCKED_PAGE = '/src/blocked.html';
const BLOCK_RULE = {
  id: 1,
  action: { type: 'redirect', redirect: { extensionPath: BLOCKED_PAGE } },
  condition: { requestDomains: ['x.com', 'twitter.com'], resourceTypes: ['main_frame'] },
};

// Handlers run one at a time, so none of them works from an outdated state.
// Nothing is lost if the browser stops this script: the saved state decides.
let queue = Promise.resolve();
function enqueue(handler) {
  const run = queue.then(handler);
  queue = run.catch((error) => console.error(error));
  return run;
}

async function loadState() {
  const { state } = await chrome.storage.local.get('state');
  return { ...initialState(), ...state };
}

const saveState = (state) => chrome.storage.local.set({ state });

// Makes the browser match the saved state. Safe to repeat, so a step cut short
// is finished the next time this runs.
async function reconcile() {
  const { block } = await loadState();
  if (!block) return allowTwitter();

  if (Date.now() < block.until) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [BLOCK_RULE.id], addRules: [BLOCK_RULE] });
    await sendTabsAway();
    await chrome.alarms.create('block-end', { when: block.until });
    await finishLogout();
    return;
  }

  await finishLogout();
  // Again, in case a late response from Twitter restored a cookie.
  await deleteCookies();
  await allowTwitter();
  await saveState({ ...(await loadState()), block: null });
  for (const tab of await twitterTabs()) await ignoreClosedTab(chrome.tabs.reload(tab.id));
}

async function finishLogout() {
  if ((await loadState()).block.loginEnded) return;
  const result = await endLogin();
  await deleteCookies();
  const state = await loadState();
  const lastLogout =
    result === 'not-logged-in' ? state.lastLogout : { at: Date.now(), confirmed: result === 'confirmed' };
  await saveState({ ...state, block: { ...state.block, loginEnded: true }, lastLogout });
}

const allowTwitter = () => chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [BLOCK_RULE.id] });

const twitterTabs = () => chrome.tabs.query({ url: TWITTER_PAGES });

// The redirect rule misses open tabs, pages restored by the Back button, and
// pages served by Twitter's own service worker.
async function sendTabsAway() {
  for (const tab of await twitterTabs()) {
    // Extension pages can't load in incognito tabs.
    const url = tab.incognito ? 'about:blank' : chrome.runtime.getURL(BLOCKED_PAGE);
    await ignoreClosedTab(chrome.tabs.update(tab.id, { url }));
  }
}

const ignoreClosedTab = (change) => change.catch(() => {});

async function getView() {
  await reconcile();
  const { settings, session, block, lastLogout } = await loadState();
  return {
    settings,
    sessionRunning: session !== null,
    blockedUntil: block?.until ?? null,
    lastLogout,
    incognitoAllowed: await chrome.extension.isAllowedIncognitoAccess(),
  };
}

chrome.runtime.onInstalled.addListener(() => enqueue(reconcile));
chrome.runtime.onStartup.addListener(() => enqueue(reconcile));
chrome.alarms.onAlarm.addListener(() => enqueue(reconcile));

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (isTwitterUrl(tab.url)) enqueue(reconcile);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type !== 'getView') return;
  enqueue(getView).then(sendResponse);
  return true; // the answer comes later
});

// Twitter's website sends the same authorization value for everyone. The logout
// request needs it, and it may be needed when no Twitter page is open.
chrome.webRequest.onBeforeSendHeaders.addListener(
  async ({ requestHeaders }) => {
    const value = requestHeaders.find(({ name }) => name.toLowerCase() === 'authorization')?.value;
    if (!value?.startsWith('Bearer ')) return;
    const { authorization } = await chrome.storage.local.get('authorization');
    if (value !== authorization) await chrome.storage.local.set({ authorization: value });
  },
  { urls: ['https://*.x.com/*'] },
  ['requestHeaders', 'extraHeaders'],
);
