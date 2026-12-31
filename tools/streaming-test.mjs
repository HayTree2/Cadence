// Signs in to a pretend Spotify and reads its library, and a pretend SoundCloud: node tools/streaming-test.mjs [streaming.ts]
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
function service({url, headers, body}) {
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
globalThis.stub = {
  invoke: async (command, args) => { assert.equal(command, 'net'); return service(args); },
  getSetting: async key => saved[key], setting: async (key, value) => { saved[key] = value; }, video: x => x, best: x => x, parseLink: x => x, addTo() {}, create() {}, put() {},
};
const out = await build({
  stdin: {contents: readFileSync(file, 'utf8'), loader: 'ts', resolveDir: resolve('src')}, bundle: true, write: false, format: 'esm', logLevel: 'error',
  plugins: [{name: 'stubs', setup(b) {
    b.onResolve({filter: /./}, a => a.kind === 'import-statement' ? {path: a.path, namespace: 'stub'} : undefined);
    b.onLoad({filter: /./, namespace: 'stub'}, () => ({contents: 'export const {invoke,getSetting,setting,video,best,parseLink,addTo,create,put}=globalThis.stub'}));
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
assert.deepEqual([liked.songs.length, liked.songs[0].title, liked.songs.at(-1).title], [700, 'Song 699', 'Song 0']);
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
console.log('Spotify sign-in and library, SoundCloud covers: ok');
