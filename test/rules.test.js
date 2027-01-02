import test from 'node:test';
import assert from 'node:assert/strict';
import * as rules from '../src/rules.js';

const MIN = 60_000;
const running = () => rules.startSession(rules.initialState(), 0);

test('matches Twitter hosts only', () => {
  for (const url of [
    'https://x.com/home',
    'https://twitter.com/',
    'https://pro.x.com/',
  ])
    assert.equal(rules.isTwitterUrl(url), true, url);
  for (const url of [
    'https://notx.com/',
    'https://x.com.evil.com/',
    'https://a.com/?u=x.com',
    'about:blank',
    undefined,
  ])
    assert.equal(rules.isTwitterUrl(url), false, String(url));
});

test('classifies tabs', () => {
  const signIn = 'https://x.com/i/oauth2/authorize?client_id=1';
  const login = 'https://x.com/i/flow/login';
  const home = 'https://x.com/home';
  assert.equal(rules.nextTabKind(null, home, false), 'twitter');
  assert.equal(rules.nextTabKind(null, home, true), null); // popup
  assert.equal(rules.nextTabKind(null, signIn, false), 'signin');
  assert.equal(
    rules.nextTabKind(
      null,
      'https://api.x.com/oauth/authenticate?oauth_token=1',
      false,
    ),
    'signin',
  );
  assert.equal(
    rules.nextTabKind(
      null,
      'https://api.twitter.com/oauth/authorize?oauth_token=1',
      false,
    ),
    'signin',
  );
  assert.equal(rules.nextTabKind('signin', login, false), 'signin');
  assert.equal(rules.nextTabKind(null, login, false), 'twitter');
  assert.equal(rules.nextTabKind('signin', home, false), 'twitter');
  assert.equal(rules.nextTabKind('twitter', signIn, false), 'twitter');
  assert.equal(rules.nextTabKind('twitter', undefined, false), null);
});

test('a session copies the settings and starts once', () => {
  const state = running();
  assert.deepEqual(state.session, {
    viewMinutes: 15,
    blockMinutes: 30,
    usedMs: 0,
    lastTickAt: 0,
    viewing: false,
  });
  assert.equal(rules.startSession(state, 5_000), state);
  const blocked = rules.startBlock(state, 0);
  assert.equal(rules.startSession(blocked, 1), blocked);
});

test('counts only time that began as viewing', () => {
  let state = rules.tick(running(), 10_000, true); // wasn't viewing before this
  assert.equal(state.session.usedMs, 0);
  state = rules.tick(state, 40_000, false);
  assert.equal(state.session.usedMs, 30_000);
  state = rules.tick(state, 70_000, true);
  assert.equal(state.session.usedMs, 30_000);
  assert.equal(rules.remainingMs(state.session), 15 * MIN - 30_000);
});

test('a long gap adds at most 60 seconds, and a backwards clock adds nothing', () => {
  const viewing = rules.tick(running(), 0, true);
  assert.equal(rules.tick(viewing, 8 * 60 * MIN, true).session.usedMs, MIN);
  assert.equal(rules.tick(viewing, -5_000, true).session.usedMs, 0);
});

test('a block lasts exactly the session block length and cannot be moved', () => {
  const state = rules.startBlock(running(), 1_000);
  assert.deepEqual(state.block, { until: 1_000 + 30 * MIN, loginEnded: false });
  assert.equal(state.session, null);
  assert.equal(rules.startBlock(state, 99_000), state);
});

test('settings are validated, locked in a block, and wait for the next session', () => {
  const ok = { viewMinutes: 20, blockMinutes: 60 };
  for (const bad of [0, 181, 1.5, NaN, '', '20', null])
    assert.notEqual(
      rules.saveSettings(rules.initialState(), { ...ok, viewMinutes: bad })
        .error,
      null,
      String(bad),
    );
  for (const bad of [0, 1441])
    assert.notEqual(
      rules.saveSettings(rules.initialState(), { ...ok, blockMinutes: bad })
        .error,
      null,
    );
  const saved = rules.saveSettings(running(), ok);
  assert.equal(saved.error, null);
  assert.deepEqual(saved.state.settings, ok);
  assert.equal(saved.state.session.viewMinutes, 15);
  const blocked = rules.startBlock(running(), 0);
  const refused = rules.saveSettings(blocked, ok);
  assert.notEqual(refused.error, null);
  assert.equal(refused.state, blocked);
});

test('formats the badge and countdown', () => {
  assert.equal(rules.badgeText(rules.initialState()), '');
  assert.equal(rules.badgeText(running()), '15');
  const viewing = rules.tick(running(), 0, true);
  assert.equal(rules.badgeText(rules.tick(viewing, 1_000, true)), '15'); // rounded up
  assert.equal(rules.formatCountdown(23 * MIN + 41_000), '23:41');
  assert.equal(rules.formatCountdown(90 * MIN), '1:30:00');
  assert.equal(rules.formatCountdown(-1), '0:00');
});
