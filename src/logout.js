// Ends the Twitter login. Never log a cookie value or the authorization value.

// The request Twitter's own "Log out" button sends. It is undocumented: see
// "The logout request" in the design before changing it.
const LOGOUT_URL = 'https://api.x.com/1.1/account/logout.json';
const DOMAINS = ['x.com', 'twitter.com'];
const NORMAL_STORE = '0';

const readCookie = (name) => chrome.cookies.get({ url: 'https://x.com', name });

// Resolves to 'confirmed', 'unconfirmed' or 'not-logged-in'. Never throws,
// because the cookies must be deleted whatever happens here.
export async function endLogin() {
  try {
    if (!(await readCookie('auth_token'))) return 'not-logged-in';
    const ct0 = await readCookie('ct0');
    const { authorization } = await chrome.storage.local.get('authorization');
    if (!ct0 || !authorization) return 'unconfirmed';
    const response = await fetch(LOGOUT_URL, {
      method: 'POST',
      credentials: 'include',
      headers: { authorization, 'x-csrf-token': ct0.value },
      signal: AbortSignal.timeout(5000),
    });
    return response.ok ? 'confirmed' : 'unconfirmed';
  } catch {
    return 'unconfirmed';
  }
}

export async function deleteCookies() {
  // Only stores with an open window are listed, and on a Mac the browser keeps
  // running after its last window closes.
  const open = (await chrome.cookies.getAllCookieStores()).map(({ id }) => id);
  for (const storeId of new Set([NORMAL_STORE, ...open])) {
    for (const domain of DOMAINS) {
      // An empty partitionKey also returns partitioned cookies.
      const cookies = await chrome.cookies.getAll({
        domain,
        storeId,
        partitionKey: {},
      });
      await Promise.all(cookies.map(remove));
    }
  }
}

function remove({ name, domain, path, secure, storeId, partitionKey }) {
  const url = `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path}`;
  return chrome.cookies.remove({ url, name, storeId, partitionKey });
}
