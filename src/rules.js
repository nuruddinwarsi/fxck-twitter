// Every decision the extension makes, as pure functions over one saved state
// object. No chrome.* calls here, and the current time is always passed in.

const MINUTE = 60_000;
const MAX_TICK_MS = 60_000;
const TWITTER_HOSTS = ['x.com', 'twitter.com'];
const SIGN_IN_PATHS = [
  '/i/oauth2/authorize',
  '/oauth/authorize',
  '/oauth/authenticate',
];
const LOGIN_PATHS = ['/i/flow/login', '/login'];

export function initialState() {
  return {
    settings: { viewMinutes: 15, blockMinutes: 30 },
    session: null,
    block: null,
    lastLogout: null,
  };
}

export function isTwitterUrl(url) {
  if (!URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  return TWITTER_HOSTS.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
}

export function nextTabKind(previous, url, isPopup) {
  if (!isTwitterUrl(url)) return null;
  if (previous === 'twitter') return 'twitter';
  if (isPopup) return null;
  const { pathname } = new URL(url);
  if (SIGN_IN_PATHS.includes(pathname)) return 'signin';
  if (previous === 'signin' && LOGIN_PATHS.includes(pathname)) return 'signin';
  return 'twitter';
}

export function startSession(state, now) {
  if (state.session || state.block) return state;
  return {
    ...state,
    session: { ...state.settings, usedMs: 0, lastTickAt: now, viewing: false },
  };
}

// Counts the time since the last tick if Twitter was being viewed then. The cap
// keeps time the computer spent asleep from being counted.
export function tick(state, now, viewing) {
  if (!state.session) return state;
  const { usedMs, lastTickAt, viewing: wasViewing } = state.session;
  const elapsed = wasViewing
    ? Math.min(Math.max(now - lastTickAt, 0), MAX_TICK_MS)
    : 0;
  return {
    ...state,
    session: {
      ...state.session,
      usedMs: usedMs + elapsed,
      lastTickAt: now,
      viewing,
    },
  };
}

export function remainingMs(session) {
  return session.viewMinutes * MINUTE - session.usedMs;
}

export function startBlock(state, from) {
  if (state.block) return state;
  const { blockMinutes } = state.session ?? state.settings;
  return {
    ...state,
    session: null,
    block: { until: from + blockMinutes * MINUTE, loginEnded: false },
  };
}

export function saveSettings(state, { viewMinutes, blockMinutes }) {
  const refuse = (error) => ({ state, error });
  const allowed = (value, max) =>
    Number.isInteger(value) && value >= 1 && value <= max;
  if (state.block) return refuse('Settings are locked during a block.');
  if (!allowed(viewMinutes, 180))
    return refuse('Viewing time must be a whole number from 1 to 180.');
  if (!allowed(blockMinutes, 1440))
    return refuse('Block length must be a whole number from 1 to 1440.');
  return {
    state: { ...state, settings: { viewMinutes, blockMinutes } },
    error: null,
  };
}

export function badgeText(state) {
  if (!state.session) return '';
  return String(Math.ceil(Math.max(remainingMs(state.session), 0) / MINUTE));
}

export function formatCountdown(ms) {
  const total = Math.max(Math.ceil(ms / 1000), 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  const seconds = pad(total % 60);
  return hours
    ? `${hours}:${pad(minutes)}:${seconds}`
    : `${minutes}:${seconds}`;
}
