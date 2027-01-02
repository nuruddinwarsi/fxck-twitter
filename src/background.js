import {
  badgeText,
  initialState,
  isTwitterUrl,
  nextTabKind,
  remainingMs,
  saveSettings,
  startBlock,
  startSession,
  tick,
} from './rules.js';
import { deleteCookies, endLogin } from './logout.js';

const TWITTER_PAGES = ['*://*.x.com/*', '*://*.twitter.com/*'];
const BLOCKED_PAGE = '/src/blocked.html';
const BLOCK_RULE = {
  id: 1,
  action: { type: 'redirect', redirect: { extensionPath: BLOCKED_PAGE } },
  condition: {
    requestDomains: ['x.com', 'twitter.com'],
    resourceTypes: ['main_frame'],
  },
};

// Handlers run one at a time, so none of them works from an outdated state.
// Nothing is lost if the browser stops this script: the saved state decides.
let queue = Promise.resolve();
function enqueue(handler) {
  const run = queue.then(recoverSession).then(handler);
  queue = run.catch((error) => console.error(error));
  return run;
}

async function loadState() {
  const { state } = await chrome.storage.local.get('state');
  return { ...initialState(), ...state };
}

const saveState = (state) => chrome.storage.local.set({ state });

// The open Twitter tabs, as { [tabId]: 'twitter' | 'signin' }. Empty during a
// block, so the extension's own redirect never looks like leaving Twitter.
const loadTabs = async () => (await chrome.storage.session.get('tabs')).tabs;
const saveTabs = (tabs) => chrome.storage.session.set({ tabs });

// The browser clears the tab list when it restarts or the extension reloads. If
// a session was running then, it was interrupted and ends when last seen.
async function recoverSession() {
  if (await loadTabs()) return;
  let state = await loadState();
  if (state.session) {
    state = startBlock(state, state.session.lastTickAt);
    await saveState(state);
  }
  const tabs = {};
  if (!state.block) {
    for (const tab of await twitterTabs()) {
      const kind = await tabKind(null, tab);
      if (kind) tabs[tab.id] = kind;
    }
  }
  await saveTabs(tabs);
}

async function tabKind(previous, tab) {
  const needsWindow = previous !== 'twitter' && isTwitterUrl(tab.url);
  return nextTabKind(
    previous,
    tab.url,
    needsWindow && (await isPopup(tab.windowId)),
  );
}

async function isPopup(windowId) {
  try {
    return (await chrome.windows.get(windowId)).type === 'popup';
  } catch {
    return true; // already closed, so there is no tab left to count
  }
}

// `tab` is null once the tab is closed.
async function trackTab(tabId, tab) {
  const { block } = await loadState();
  const tabs = await loadTabs();
  const previous = tabs[tabId] ?? null;
  const kind = block || !tab ? null : await tabKind(previous, tab);
  if (!previous && !kind && !isTwitterUrl(tab?.url)) return;

  if (previous === 'twitter' && !kind && !block) return endSession();
  const { [tabId]: _, ...others } = tabs;
  await saveTabs(kind ? { ...others, [tabId]: kind } : others);
  await reconcile();
}

async function endSession() {
  await saveState(startBlock(await loadState(), Date.now()));
  await saveTabs({});
  await reconcile();
}

// Makes the browser match the saved state. Safe to repeat, so a step cut short
// is finished the next time this runs.
async function reconcile() {
  const { block } = await loadState();
  if (!block) {
    await allowTwitter();
    return countTime();
  }

  await chrome.action.setBadgeText({ text: '' });
  await stopTimer();
  if (Date.now() < block.until) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [BLOCK_RULE.id],
      addRules: [BLOCK_RULE],
    });
    await sendTabsAway();
    await chrome.alarms.create('block-end', { when: block.until });
    await finishLogout();
    return;
  }

  await finishLogout();
  // Again, in case a late response from Twitter restored a cookie.
  await deleteCookies();
  await allowTwitter();
  // Tabs still on Twitter are added again when they reload below.
  await saveTabs({});
  await saveState({ ...(await loadState()), block: null });
  for (const tab of await twitterTabs())
    await ignoreClosedTab(chrome.tabs.reload(tab.id));
}

// Adds the viewing time since the last call, and ends the session if it ran out.
async function countTime() {
  let state = await loadState();
  if (Object.values(await loadTabs()).includes('twitter'))
    state = startSession(state, Date.now());
  if (!state.session) return stopTimer();

  const viewing = await isViewing();
  const now = Date.now();
  state = tick(state, now, viewing);
  await saveState(state);
  const remaining = remainingMs(state.session);
  if (remaining <= 0) return endSession();

  // `limit` ends the session on time. `tick` saves the time used so far, and is
  // the backup if `limit` is lost.
  if (!(await chrome.alarms.get('tick')))
    await chrome.alarms.create('tick', { periodInMinutes: 0.5 });
  if (viewing) await chrome.alarms.create('limit', { when: now + remaining });
  else await chrome.alarms.clear('limit');
  await chrome.action.setBadgeText({ text: badgeText(state) });
}

async function stopTimer() {
  await chrome.alarms.clear('tick');
  await chrome.alarms.clear('limit');
}

async function isViewing() {
  const { id, focused } = await chrome.windows.getLastFocused();
  if (!focused || (await chrome.idle.queryState(15)) === 'locked') return false;
  const [tab] = await chrome.tabs.query({ active: true, windowId: id });
  return tab !== undefined && (await loadTabs())[tab.id] === 'twitter';
}

async function finishLogout() {
  if ((await loadState()).block.loginEnded) return;
  const result = await endLogin();
  await deleteCookies();
  const state = await loadState();
  const lastLogout =
    result === 'not-logged-in'
      ? state.lastLogout
      : { at: Date.now(), confirmed: result === 'confirmed' };
  await saveState({
    ...state,
    block: { ...state.block, loginEnded: true },
    lastLogout,
  });
}

const allowTwitter = () =>
  chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [BLOCK_RULE.id],
  });

const twitterTabs = () => chrome.tabs.query({ url: TWITTER_PAGES });

// The redirect rule misses open tabs, pages restored by the Back button, and
// pages served by Twitter's own service worker.
async function sendTabsAway() {
  for (const tab of await twitterTabs()) {
    const url = tab.incognito
      ? 'about:blank'
      : chrome.runtime.getURL(BLOCKED_PAGE);
    // Unloading the page first skips its "Leave site?" prompt, where Cancel
    // would keep Twitter open. A tab that is still loading may already be on its
    // way out, and unloading it again would cancel that.
    const unloaded =
      tab.status === 'complete' &&
      (await ignoreClosedTab(chrome.tabs.discard(tab.id)));
    await ignoreClosedTab(
      chrome.tabs.update(unloaded ? unloaded.id : tab.id, { url }),
    );
  }
}

// Extension pages can't load in incognito tabs, so there the redirect rule
// leaves an error page.
async function clearIncognitoError(tabId, tab) {
  if (tab.incognito && tab.url === chrome.runtime.getURL(BLOCKED_PAGE))
    await ignoreClosedTab(chrome.tabs.update(tabId, { url: 'about:blank' }));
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

async function changeSettings(settings) {
  await reconcile();
  const { state, error } = saveSettings(await loadState(), settings);
  if (!error) await saveState(state);
  return { error };
}

chrome.runtime.onInstalled.addListener(() => enqueue(reconcile));
chrome.runtime.onStartup.addListener(() => enqueue(reconcile));
chrome.alarms.onAlarm.addListener(() => enqueue(reconcile));
chrome.tabs.onActivated.addListener(() => enqueue(reconcile));
chrome.windows.onFocusChanged.addListener(() => enqueue(reconcile));
chrome.idle.onStateChanged.addListener(() => enqueue(reconcile));

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  clearIncognitoError(tabId, tab);
  enqueue(() => trackTab(tabId, tab));
});
chrome.tabs.onRemoved.addListener((tabId) =>
  enqueue(() => trackTab(tabId, null)),
);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'getView') enqueue(getView).then(sendResponse);
  else if (message.type === 'saveSettings')
    enqueue(() => changeSettings(message.settings)).then(sendResponse);
  else return;
  return true; // the answer comes later
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// Twitter's website sends the same authorization value for everyone. The logout
// request needs it, and it may be needed when no Twitter page is open.
chrome.webRequest.onBeforeSendHeaders.addListener(
  async ({ requestHeaders }) => {
    const value = requestHeaders.find(
      ({ name }) => name.toLowerCase() === 'authorization',
    )?.value;
    if (!value?.startsWith('Bearer ')) return;
    const { authorization } = await chrome.storage.local.get('authorization');
    if (value !== authorization)
      await chrome.storage.local.set({ authorization: value });
  },
  { urls: ['https://*.x.com/*'] },
  ['requestHeaders', 'extraHeaders'],
);
