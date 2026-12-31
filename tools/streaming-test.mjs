// Signs in to a pretend Spotify, reads its library, saves it and finds the songs on a pretend YouTube: node tools/streaming-test.mjs [streaming.ts]
// Like the real one, it answers "API rate limit exceeded" to everything on its public Web API.
import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const file = resolve(process.argv[2] || 'src/streaming.ts');
const saved = {}, asked = [];
let polls = 0, expired = false, busy = 0;
const image = {sources: [{url: 'https://i/640', width: 640}, {url: 'https://i/64', width: 64}, {url: 'https://i/300', width: 300}]};
const track = (name, field = 'trackDuration') => ({__typename: 'Track', name, artists: {items: [{profile: {name: 'A'}}, {profile: {name: 'B'}}]}, albumOfTrack: {name: 'Album', coverArt: image}, [field]: {totalMilliseconds: 61500}});
const playlist = id => ({item: {_uri: `spotify:playlist:${id}`, data: {__typename: 'Playlist', name: `List ${id}`, images: {items: [image]}}}});
const answers = {
  profileAttributes: () => ({me: {profile: {name: 'Tester', username: 'tester', avatar: image}}}),
  libraryV3: ({offset, folderUri}) => ({me: {libraryV3: folderUri ? {totalCount: 1, items: [playlist('inside')]} : {totalCount: 5, items: [
    {item: {_uri: 'spotify:collection:tracks', data: {__typename: 'PseudoPlaylist', name: 'Liked Songs', count: 700, image}}},
    {item: {_uri: 'spotify:collection:your-episodes', data: {__typename: 'PseudoPlaylist', name: 'Your Episodes'}}},
    playlist('one'),
    {item: {_uri: 'spotify:playlist:gone', data: {__typename: 'NotFound'}}},
    {item: {_uri: 'spotify:user:tester:folder:f', data: {__typename: 'Folder', name: 'Folder'}}},
  ].slice(offset, offset + 3)}}}),
  fetchLibraryTracks: ({offset, limit}) => ({me: {library: {tracks: {totalCount: 700, items: Array.from({length: Math.min(limit, 700 - offset)}, (_, i) => ({track: {data: track(`Song ${offset + i}`, 'duration')}}))}}}}),
  fetchPlaylist: ({uri}) => ({playlistV2: {content: {totalCount: 3, items: uri.endsWith('empty') ? [] : [{itemV2: {data: track('First')}}, {itemV2: {data: {__typename: 'Episode', name: 'Talk'}}}, {itemV2: {data: null}}]}}}),
};
// YouTube Music knows "Hit"; "Rare" is only a video; "Gone" is nowhere; "Copy" exists at another length only.
const run = (...texts) => ({runs: texts.map(text => ({text}))}), column = (...texts) => ({musicResponsiveListItemFlexColumnRenderer: {text: run(...texts)}});
let refuse = false, searches = 0;
function searched({url, body}) {
  searches++;
  if (refuse) return {status: 403, body: '<title>Sorry...</title>'};
  const {query} = JSON.parse(body), song = (videoId, title, length) => ({musicResponsiveListItemRenderer: {playlistItemData: {videoId}, flexColumns: [column(title), column('A', ' • ', 'Album', ' • ', length)]}});
  const clip = (videoId, title, length) => ({videoRenderer: {videoId, title: run(title), ownerText: run('Someone'), lengthText: {simpleText: length}}});
  const found = url.includes('music.') ? {'A Hit': [song('live0000000', 'Hit (Live)', '1:01'), song('hit00000000', 'Hit', '1:01')], 'A Copy': [song('long0000000', 'Copy', '2:10')]}[query]
    : {'A Rare': [clip('rare0000000', 'A - Rare', '1:02:03'), clip('rare1111111', 'A - Rare', '1:02')], 'A Copy': [clip('copy0000000', 'A - Copy', '1:02')]}[query] ?? [clip('other000000', 'Nothing like it', '9:59')];
  return {status: 200, body: JSON.stringify({contents: [{deep: found ?? []}]})};
}
function service({url, headers, body}) {
  if (url.includes('/youtubei/v1/search')) return searched({url, body});
  asked.push(url);
  const say = (status, data) => ({status, body: JSON.stringify(data)});
  if (url === 'https://soundcloud.com/') return {status: 200, body: '<script src="https://a-v2.sndcdn.com/assets/0.js">'};
  if (url.includes('a-v2.sndcdn.com')) return {status: 200, body: 'client_id:"abcdefghijklmnopqrstuvwx"'};
  if (url.includes('/resolve')) return say(200, {kind: 'user', id: 7, username: 'Someone', avatar_url: 'https://i1.sndcdn.com/avatars-1-large.jpg'});
  if (url.includes('/users/7/playlists')) return say(200, {collection: [{id: 1, title: 'Set', track_count: 2, artwork_url: 'https://i1.sndcdn.com/artworks-1-large.jpg'}, {id: 2, title: 'No cover', track_count: 1}]});
  if (url.includes('/users/7/likes')) return say(200, {collection: []});
  if (url.includes('/device/authorize')) return say(200, {device_code: 'd', user_code: 'CODE', verification_uri_complete: 'https://spotify.com/pair?code=CODE', interval: 1, expires_in: 300});
  if (url.endsWith('/api/token')) {
    if (body.includes('refresh_token=')) { expired = false; return say(200, {access_token: 'new', refresh_token: 'r2', expires_in: 3600}); }
    return ++polls < 2 ? say(400, {error: 'authorization_pending'}) : say(200, {access_token: 'a', refresh_token: 'r', expires_in: 3600});
  }
  if (url.startsWith('https://api.spotify.com/')) return say(429, {error: {status: 429, message: 'API rate limit exceeded'}});
  if (expired || !/^Bearer (a|new)$/.test(headers.Authorization)) return say(401, {error: {message: 'The access token expired'}});
  if (busy) { busy--; return say(429, {}); }
  const {operationName, variables} = JSON.parse(body);
  return say(200, {data: answers[operationName](variables)});
}
globalThis.window = globalThis;
// The library, as far as an import needs it.
const tracks = [], entries = [];
globalThis.stub = {
  isTauri: () => true, engine: true,
  invoke: async (command, args) => {
    if (command === 'youtube') return {videos: [{id: 'ytdlp000000', title: 'A - Hit', artist: 'A', duration: 62}]};
    assert.equal(command, 'net'); return service(args);
  },
  getSetting: async key => saved[key], setting: async (key, value) => { saved[key] = value; },
  create: async () => 1, addTo: async (list, id) => { entries.push(id); },
  put: async t => { let row = tracks.find(o => o.locator === t.locator); if (!row) tracks.push(row = {id: tracks.length + 1}); return Object.assign(row, t); },
  one: async (sql, [title, artist, duration]) => tracks.find(t => t.title === title && t.artist === artist && Math.abs(t.duration - duration) <= 4),
  db: {execute: async (sql, values) => {
    const row = tracks.find(t => t.id === values.at(-1));
    if (sql.startsWith('UPDATE tracks SET art')) row.art ||= values[0];
    else if (sql.includes(' tracks ')) Object.assign(row, {locator: values[0], duration: values[1]});
  }},
};
const out = await build({
  stdin: {contents: readFileSync(file, 'utf8') + '\nexport * from "./importer"', loader: 'ts', resolveDir: resolve('src')}, bundle: true, write: false, format: 'esm', logLevel: 'error',
  plugins: [{name: 'stubs', setup(b) {
    b.onResolve({filter: /^(@tauri-apps|\.\/library)/}, a => ({path: a.path, namespace: 'stub'}));
    b.onLoad({filter: /./, namespace: 'stub'}, () => ({contents: 'export const {isTauri,engine,invoke,getSetting,setting,addTo,create,put,one,db}=globalThis.stub'}));
  }}],
});
const s = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

const start = await s.spotifyBegin();
assert.equal(start.code, 'CODE');
assert.equal(await s.spotifyPoll('d'), 'pending');
assert.equal((await s.spotifyPoll('d')).name, 'Tester');
assert.equal(JSON.parse(saved['stream-spotify']).refresh, 'r');
const lists = await s.spotifyEntries();
assert.deepEqual(lists.map(e => [e.key, e.title, e.count]), [['liked', 'Liked Songs', 700], ['playlist:one', 'List one', undefined], ['playlist:inside', 'List inside', undefined]]);
assert.equal(lists[0].image, 'https://i/300');
const liked = await s.spotifySongs(lists[0]);
assert.deepEqual([liked.songs.length, liked.songs[0].title, liked.songs.at(-1).title], [700, 'Song 0', 'Song 699']);
expired = true; // the hour is over: the kept refresh token gets a new one
const one = await s.spotifySongs(lists[1]);
assert.deepEqual(one.songs, [{title: 'First', artist: 'A, B', duration: 62, album: 'Album', cover: 'https://i/300'}]);
assert.equal(JSON.parse(saved['stream-spotify']).refresh, 'r2');
await assert.rejects(s.spotifySongs({key: 'playlist:empty', title: 'E'}), /no songs in "E"/);
busy = 1; // one short refusal is waited out, a lasting one is said plainly
assert.equal((await s.spotifySongs(lists[1])).songs.length, 1);
busy = 9;
await assert.rejects(s.spotifySongs(lists[1]), /busy right now/);
busy = 0;
// Not knowing the name must not undo the sign-in.
answers.profileAttributes = () => ({me: null});
assert.equal((await s.spotifyPoll('d')).name, 'Spotify');
assert.equal(JSON.parse(saved['stream-spotify']).refresh, 'r');
assert.ok(!asked.some(u => u.startsWith('https://api.spotify.com/')));
// SoundCloud serves t500x500 and answers 404 to t500, which showed as broken covers.
const {entries: sets} = await s.soundcloudConnect('https://soundcloud.com/someone');
assert.deepEqual(sets.map(e => e.image), ['https://i1.sndcdn.com/artworks-1-t500x500.jpg', 'https://i1.sndcdn.com/avatars-1-t500x500.jpg']);
// A list is saved whole and in its order, without asking YouTube for anything.
const list = {title: 'Mix', songs: ['Hit', 'Rare', 'Gone', 'Copy'].map(title => ({title, artist: 'A', duration: 62, album: 'Album', cover: 'https://i/300'}))};
assert.deepEqual(await s.saveList(list), {playlist: 1, done: 4});
assert.deepEqual(entries.map(id => tracks.find(t => t.id === id).title), ['Hit', 'Rare', 'Gone', 'Copy']);
assert.deepEqual([searches, tracks[0].art, tracks[0].album], [0, 'https://i/300', 'Album']);
// Each song gets its video when it is needed, once.
const play = async i => { const t = {...tracks[i]}; return [await s.locate(t), t.locator]; };
assert.deepEqual(await Promise.all([play(0), play(0)]), [[true, 'hit00000000'], [true, 'hit00000000']]);
assert.equal(searches, 1);
assert.deepEqual(await play(0), [true, 'hit00000000']);
assert.equal(searches, 1);
assert.deepEqual(await play(1), [true, 'rare1111111']);
assert.equal((await play(2))[0], false);
assert.deepEqual(await play(3), [true, 'copy0000000']);
// The same list again uses what was found, and a song with a known video goes in as it is.
await s.saveList({title: 'Mix', songs: [...list.songs, {id: 'direct00000', title: 'Known', artist: 'B', duration: 5}]});
assert.deepEqual(entries.slice(4), [1, 2, 3, 4, 5]);
assert.equal(tracks[4].locator, 'direct00000');
// A song that came without a cover gets the one another list has; one that has a cover keeps it.
await s.saveList({title: 'Bare', songs: [{title: 'Bare', artist: 'B', duration: 7}]});
await s.saveList({title: 'Dressed', songs: [{title: 'Bare', artist: 'B', duration: 7, cover: 'https://i/bare'}, {title: 'Hit', artist: 'A', duration: 62, cover: 'https://i/other'}]});
assert.deepEqual([entries.at(-2), tracks[5].art, tracks[0].art], [6, 'https://i/bare', 'https://i/300']);
// Refused by YouTube, yt-dlp looks instead, and YouTube is left alone for a while.
refuse = true; searches = 0;
await s.saveList({title: 'Later', songs: [{title: 'Hit', artist: 'A', duration: 90}, {title: 'Hit', artist: 'A', duration: 120}]});
assert.deepEqual([await play(6), await play(7)], [[true, 'ytdlp000000'], [true, 'ytdlp000000']]);
assert.equal(searches, 1);
console.log('Spotify sign-in and library, SoundCloud covers, saving and finding songs: ok');
