import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';

const exe = process.argv[2] || 'native/build/Cadence.exe';
const dir = mkdtempSync(join(tmpdir(), 'cadence-stream-'));
const proc = spawn(exe, [], {env: {...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9398'}, stdio: 'ignore'});
// WEBVIEW2_USER_DATA_FOLDER is not used by the C++ engine (it passes its own folder), so the --id test build isolates it.
let browser, page;
const errors = [];
const log = (...a) => console.log(...a);
try {
  for (let i = 0; i < 40 && !page; i++) {
    await sleep(400);
    try {
      browser ??= await chromium.connectOverCDP('http://127.0.0.1:9398', {timeout: 1000});
      page = browser.contexts()[0]?.pages().find(p => p.url().includes('tauri.localhost'));
    } catch {}
  }
  assert.ok(page, 'no page');
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  page.setDefaultTimeout(90000);
  const call = (cmd, args) => page.evaluate(([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args), [cmd, args]);
  const at = page.locator('.stream.onboard');
  const button = name => at.locator('button', {hasText: name});
  const link = async url => { await at.locator('#stream-link').fill(url); await button('Find playlists').click(); };
  const importFirst = async () => {
    await at.locator('.entry.all').click();
    await at.locator('.entries .entry').first().click();
    await button('Import 1 playlist').click();
    await button('Import more').waitFor({timeout: 180000});
  };

  await page.waitForSelector('.stream.onboard');
  const got = page.locator('dialog[open] button', {hasText: 'Got it'});
  if (await got.count()) { await got.click(); await sleep(600); }
  log('onboarding shown:', await page.locator('.stream.onboard .tiles button').count(), 'link services');
  await page.screenshot({path: join(tmpdir(), 'cadence-onboard.png')});

  // net command
  const net = await call('net', {url: 'https://api.deezer.com/user/100', method: 'GET', headers: {}, body: ''});
  log('net:', net.status, net.body.length, 'bytes');
  assert.equal(net.status, 200);

  // SoundCloud connect + import one playlist
  await link('https://soundcloud.com/forss');
  await page.waitForSelector('.stream.onboard .entries .entry');
  log('soundcloud entries:', await page.locator('.stream.onboard .entries .entry').allInnerTexts());
  await importFirst();
  log('soundcloud done:', (await at.locator('h1').innerText()).replace(/\n/g, ' | '));
  await page.screenshot({path: join(tmpdir(), 'cadence-done.png')});
  await button('Import more').click();
  await button('Other services').click();

  // Deezer connect + import the tiny playlist
  await link('https://www.deezer.com/profile/100');
  await page.waitForSelector('.stream.onboard .entries .entry');
  log('deezer entries:', await page.locator('.stream.onboard .entries .entry').allInnerTexts());
  await importFirst();
  log('deezer done:', (await at.locator('h1').innerText()).replace(/\n/g, ' | '));
  await button('Import more').click();
  await button('Other services').click();

  // Apple Music link read
  await link('https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb');
  await page.waitForSelector('.stream.onboard .big');
  log('apple preview:', (await page.locator('.stream.onboard .big').innerText()).replace(/\n/g, ' | '));
  await page.screenshot({path: join(tmpdir(), 'cadence-apple.png')});
  await button('Use another link').click();

  // YouTube Music link read
  await link('https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
  await page.waitForSelector('.stream.onboard .big');
  log('ytmusic preview:', (await page.locator('.stream.onboard .big').innerText()).replace(/\n/g, ' | '));
  await button('Use another link').click();

  // Spotify device code. Its page must not open here, or somebody signs a real account in to a test.
  // The Tauri build ignores a replaced invoke, so this stops there.
  const held = await page.evaluate(async () => {
    const real = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, ...rest) => cmd === 'open_url' ? Promise.resolve('held') : real(cmd, ...rest);
    return window.__TAURI_INTERNALS__.invoke !== real;
  });
  assert.ok(held, 'the Spotify page cannot be held back in this build');
  await button('Sign in with Spotify').click();
  await page.waitForSelector('.stream.onboard .code');
  log('spotify code:', await page.locator('.stream.onboard .code').innerText(), '|', await at.locator('.panel [role=status]').innerText());
  await page.screenshot({path: join(tmpdir(), 'cadence-spotify.png')});
  await button('Cancel').click();

  // DB check
  const rows = await call('plugin:sql|select', {db: 'sqlite:cadence.db', query: "SELECT p.name, count(e.track) n FROM playlists p LEFT JOIN entries e ON e.playlist=p.id GROUP BY p.id ORDER BY p.id", values: []});
  log('playlists:', JSON.stringify(rows));
  const tracks = await call('plugin:sql|select', {db: 'sqlite:cadence.db', query: "SELECT title, artist, locator, source FROM tracks ORDER BY id", values: []});
  log('tracks:', tracks.length, JSON.stringify(tracks.slice(0, 4)));

  // Close onboarding and visit the Streaming page
  await button('Skip for now').click();
  await page.locator('aside nav button', {hasText: 'Streaming'}).click();
  await page.waitForSelector('main .stream');
  await page.screenshot({path: join(tmpdir(), 'cadence-streaming-page.png')});
  log('streaming page live:', (await page.locator('main .panel').innerText()).replace(/\n/g, ' | ').slice(0, 120));

  assert.deepEqual(errors, []);
  log('PASS no console errors');
} catch (e) {
  console.error('FAIL', e.message);
  if (page) console.error((await page.locator('body').innerText()).slice(-600));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  proc.kill();
}
