import { formatCountdown } from './rules.js';

const title = document.getElementById('title');
const countdown = document.getElementById('countdown');
const note = document.getElementById('note');

async function show() {
  const { blockedUntil } = await chrome.runtime.sendMessage({
    type: 'getView',
  });
  if (blockedUntil === null) {
    document.title = 'The block is over';
    title.textContent = 'The block is over. You can open Twitter again.';
    countdown.remove();
    note.remove();
    return;
  }

  const end = new Date(blockedUntil).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  note.textContent = `You can log in again at ${end}`;
  const update = () => {
    const left = blockedUntil - Date.now();
    countdown.textContent = formatCountdown(left);
    if (left > 0) return;
    clearInterval(timer);
    show();
  };
  const timer = setInterval(update, 250);
  update();
}

show();
