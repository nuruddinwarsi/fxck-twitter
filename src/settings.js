const byId = (id) => document.getElementById(id);
const fields = byId('fields');
const view = byId('view');
const block = byId('block');
const status = byId('status');

const LOCKED = 'Settings are locked during a block.';

function say(text, isError = false) {
  status.textContent = text;
  status.classList.toggle('error', isError);
}

// Shows everything except the two numbers, so it never overwrites an unsaved edit.
async function refresh() {
  const current = await chrome.runtime.sendMessage({ type: 'getView' });
  const { blockedUntil, lastLogout, incognitoAllowed } = current;

  fields.disabled = blockedUntil !== null;
  if (fields.disabled) {
    say(LOCKED);
    setTimeout(refresh, blockedUntil - Date.now());
  } else if (status.textContent === LOCKED) {
    say('');
  }

  byId('last-logout').hidden = !lastLogout;
  if (lastLogout)
    byId('last-logout').textContent =
      `Last time: ${lastLogout.confirmed ? 'Twitter confirmed the logout' : 'Logged out of this browser only'}`;
  byId('incognito').hidden = incognitoAllowed;
  return current;
}

byId('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const settings = {
    viewMinutes: view.valueAsNumber,
    blockMinutes: block.valueAsNumber,
  };
  const { error } = await chrome.runtime.sendMessage({
    type: 'saveSettings',
    settings,
  });
  const { sessionRunning } = await refresh();
  if (error) say(error, true);
  else
    say(sessionRunning ? 'Saved. Applies from your next session.' : 'Saved.');
});

const { settings } = await refresh();
view.value = settings.viewMinutes;
block.value = settings.blockMinutes;
