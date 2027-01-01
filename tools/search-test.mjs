// Searches pretend platforms: one entry per song, clean links, other uploads: node tools/search-test.mjs
import {build} from 'esbuild';
import assert from 'node:assert/strict';

const say = data => ({status: 200, body: JSON.stringify(data)});
const text = s => ({runs: [{text: s}]});
const music = (id, title, about) => ({musicResponsiveListItemRenderer: {playlistItemData: {videoId: id}, flexColumns: [title, about].map(s => ({musicResponsiveListItemFlexColumnRenderer: {text: text(s)}}))}});
const film = (videoId, title, owner, length) => ({videoRenderer: {videoId, title: text(title), ownerText: text(owner), lengthText: {simpleText: length}}});
let down = '', sounds = [], list = '', near = [], asked = [];
function net({url, body}) {
  if (down && url.includes(down)) throw Error('no connection');
  if (url.startsWith('https://music.youtube.com/')) return say([music('music000001', 'One More Time', 'Daft Punk • Discovery • 5:21'), music('music000002', 'One More Time (Live)', 'Daft Punk • Alive • 5:20')]);
  if (url.startsWith('https://www.youtube.com/')) return say([film('video000001', 'Daft Punk - One More Time (Official Video)', 'Daft Punk', '5:22'), film('video000002', 'Daft Punk - One More Time', 'Some Fan', '5:20'), film('video000003', 'How to cook rice', 'Kitchen', '5:20')]);
  if (url.startsWith('https://api.deezer.com/search/artist')) { asked.push(new URL(url).searchParams.get('q')); return say({data: [{id: 1, name: 'Somebody'}, {id: 2, name: 'daft punk'}]}); }
  if (url.startsWith('https://api.deezer.com/artist/2/radio')) return say({data: near});
  if (url.startsWith('https://api.deezer.com/')) return say({data: [{id: 31, title: 'One More Time', duration: 320, artist: {name: 'Daft Punk'}, album: {title: 'Discovery', cover_big: 'https://d/cover'}}]});
  if (url.startsWith('https://itunes.apple.com/')) return say({results: [{kind: 'song', trackName: 'One More Time', artistName: 'Daft Punk', collectionName: 'Discovery', trackTimeMillis: 320357, artworkUrl100: 'https://a/100x100bb.jpg', trackViewUrl: 'https://music.apple.com/us/album/one-more-time/697194953?i=697195462&uo=4'}]});
  if (url === 'https://soundcloud.com/') return {status: 200, body: '<script src="https://a-v2.sndcdn.com/assets/0.js">'};
  if (url.includes('a-v2.sndcdn.com')) return {status: 200, body: 'client_id:"abcdefghijklmnopqrstuvwx"'};
  if (url.startsWith('https://api-v2.soundcloud.com/search/tracks?limit=20')) return say({collection: sounds});
  if (url.startsWith('https://api-v2.soundcloud.com/media/')) { assert.match(url, /track_authorization=t%2F1.*client_id=/); return say({url: 'https://cf-hls-media.sndcdn.com/playlist/a.m3u8?x=1'}); }
  if (url.startsWith('https://cf-hls-media.sndcdn.com/playlist/')) return {status: 200, body: list};
  if (url.startsWith('https://api-v2.soundcloud.com/search/tracks')) return say({collection: [{title: 'Only Here', duration: 100000, user: {username: 'Maker'}, permalink_url: 'https://soundcloud.com/maker/only-here?utm_source=x&si=1'}, {title: 'One More Time', duration: 320000, user: {username: 'Daft Punk'}, permalink_url: 'https://soundcloud.com/daftpunk/one-more-time'}]});
  if (url.startsWith('https://api-partner.spotify.com/')) {
    assert.equal(JSON.parse(body).operationName, 'searchTracks');
    return say({data: {searchV2: {tracksV2: {items: [{item: {data: {__typename: 'Track', uri: 'spotify:track:abc', name: 'One More Time', artists: {items: [{profile: {name: 'Daft Punk'}}]}, albumOfTrack: {name: 'Discovery', coverArt: {sources: [{url: 'https://s/300', width: 300}]}}, duration: {totalMilliseconds: 320000}}}}, {item: {data: null}}]}}}});
  }
  throw Error('unexpected ' + url);
}
const session = JSON.stringify({access: 'a', refresh: 'r', expires: Date.now() + 9e6, name: 'T'}), wrote = [], kept = [], saved = {};
let rows = () => [];
globalThis.window = globalThis;
globalThis.stub = {
  invoke: async (command, args) => { if (command === 'keep_sound') { kept.push(args); return 'C:/kept'; } assert.equal(command, 'net', command); return net(args); }, isTauri: () => true,
  getSetting: async key => key === 'stream-spotify' ? session : saved[key], setting: async (key, value) => { saved[key] = value; }, engine: true, query: async sql => rows(sql), one: async () => undefined,
  db: {execute: async (sql, args) => { wrote.push([sql.slice(0, 22), args]); return {rowsAffected: 1}; }}, addTo() {}, create() {}, put() {},
};
const out = await build({
  stdin: {contents: "export * from './everywhere';export * from './links.svelte';export * from './shelves';export {others,wanted} from './importer'", loader: 'ts', resolveDir: 'src'}, bundle: true, write: false, format: 'esm', logLevel: 'error',
  plugins: [{name: 'stubs', setup(b) {
    b.onResolve({filter: /^(\.\/library|@tauri-apps\/api\/core)$/}, a => ({path: a.path, namespace: 'stub'}));
    b.onLoad({filter: /./, namespace: 'stub'}, () => ({contents: `export const {${Object.keys(stub)}}=globalThis.stub`}));
  }}],
});
const s = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));

// All platforms: one entry for the song they share, under its real name, and it plays from YouTube Music's upload.
const {songs, missed} = await s.searchSongs('daft punk one more time', 'all');
assert.deepEqual(missed, []);
const [top] = songs;
assert.deepEqual([top.title, top.artist, top.album, top.locator, top.art, top.places.all], ['One More Time', 'Daft Punk', 'Discovery', 'music000001', 'https://s/300', true]);
assert.deepEqual(top.places.links, {
  youtube: 'https://www.youtube.com/watch?v=video000001', ytmusic: 'https://music.youtube.com/watch?v=music000001', spotify: 'https://open.spotify.com/track/abc',
  soundcloud: 'https://soundcloud.com/daftpunk/one-more-time', apple: 'https://music.apple.com/us/album/one-more-time/697194953?i=697195462', deezer: 'https://www.deezer.com/track/31',
});
assert.equal(songs.filter(t => t.title === 'One More Time').length, 1);
// Another version is another song, and what only one platform has still shows.
assert.equal(songs.find(t => t.title.includes('Live')).places.all, false);
const only = songs.find(t => t.title === 'Only Here');
assert.deepEqual([only.locator, only.places.links], ['find:Maker - Only Here 100', {soundcloud: 'https://soundcloud.com/maker/only-here'}]);
// One platform, and one that does not answer.
assert.deepEqual((await s.searchSongs('x', 'deezer')).songs.map(t => [t.title, t.locator, t.places.all]), [['One More Time', 'find:Daft Punk - One More Time 320', false]]);
down = 'deezer';
const without = await s.searchSongs('x', 'all');
assert.deepEqual([without.missed.map(m => m.on), without.songs[0].places.all], [['deezer'], true]);
down = '';
// Links carry nothing about who shares them.
assert.equal(s.clean('https://open.spotify.com/track/abc?si=123&context=x#frag'), 'https://open.spotify.com/track/abc');
assert.equal(s.clean('https://www.youtube.com/watch?v=abc&si=1&pp=2&feature=share'), 'https://www.youtube.com/watch?v=abc');
const clip = {id: 5, source: 'youtube', locator: 'video000002', title: 'Daft Punk - One More Time', artist: 'Some Fan', album: 'YouTube', duration: 320};
assert.equal(await s.linkTo(clip, 'apple'), 'https://music.apple.com/us/album/one-more-time/697194953?i=697195462');
assert.equal(wrote.at(-1)[0], 'INSERT OR REPLACE INTO');
await assert.rejects(s.linkTo({...clip, locator: 'video000009', title: 'Daft Punk - Something Else'}, 'deezer'), /Deezer does not have "Something Else"/);
// A blocked upload is replaced by another one of the same song, never by something else.
const others = (await s.others(clip)).map(o => o.id);
assert.ok(others.includes('music000001') && others.includes('video000001') && !others.includes('video000002') && !others.includes('video000003'), others.join());
// A song that YouTube does not give out comes from SoundCloud: the same song in full, and never a preview, a remix or a protected one.
const coding = (protocol, mime_type, more) => ({url: 'https://api-v2.soundcloud.com/media/1/' + protocol, format: {protocol, mime_type}, ...more});
const sound = (id, title, duration, transcodings, more) => ({id, title, duration, permalink_url: 'https://soundcloud.com/daftpunk/' + id, track_authorization: 't/1', user: {username: 'Daft Punk'}, media: {transcodings}, ...more});
const song = (locator, duration = 320) => ({id: 1, source: 'youtube', locator, title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', duration}), hls = [coding('ctr-encrypted-hls', 'audio/mp4'), coding('hls', 'audio/mp4; codecs="mp4a.40.2"')];
list = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4?k=1"\n#EXTINF:9,\n1.m4s?k=1\n#EXTINF:9,\nhttps://other.sndcdn.com/2.m4s\n#EXT-X-ENDLIST\n';
sounds = [sound(1, 'One More Time', 30000, hls, {policy: 'SNIP'}), sound(2, 'One More Time (Remix)', 320000, hls), sound(3, 'One More Time', 200000, hls), sound(4, 'One More Time', 320000, [hls[0]]), sound(5, 'One More Time', 321000, hls), {...sound(6, 'One More Time', 320000, hls), user: {username: 'Nobody'}}];
assert.deepEqual(await s.fromSoundcloud(song('video000001')), {path: 'C:/kept', duration: 321});
assert.deepEqual(kept, [{id: 'video000001', kind: 'm4a', parts: ['https://cf-hls-media.sndcdn.com/playlist/init.mp4?k=1', 'https://cf-hls-media.sndcdn.com/playlist/1.m4s?k=1', 'https://other.sndcdn.com/2.m4s']}]);
await s.fromSoundcloud(song('find:Daft Punk - One More Time 320'));
assert.equal(kept[1].id, 'sc5');
sounds = sounds.filter(t => t.id !== 5);
assert.equal(await s.fromSoundcloud(song('video000002')), undefined);
sounds = [sound(5, 'One More Time', 320000, hls)];
list = list.replace('#EXTINF', '#EXT-X-KEY:METHOD=AES-128\n#EXTINF');
await assert.rejects(s.fromSoundcloud(song('video000003')), /does not give this song out/);
assert.equal(kept.length, 2);
// The Home page: songs like the ones you like, none that you have, two by one artist at most, and the same ones all day.
const dz = (title, artist) => ({id: 9, title, duration: 200, artist: {name: artist}, album: {title: 'A', cover_big: 'https://c'}});
let liked = [{source: 'local', title: 'Aerodynamic', artist: 'Daft Punk & Friend', album: 'D', art: '', weight: 3}, {source: 'local', title: 'x', artist: 'Unknown artist', album: '', art: '', weight: 3}];
rows = sql => sql.includes('weight') ? liked : sql.includes('max(at)') ? [{source: 'youtube', locator: 'a', title: 'Song', artist: 'Me', album: '', art: '', duration: null}, {source: 'youtube', locator: 'find:Me - Song 3', title: 'Song', artist: 'Me', album: '', art: '', duration: 3}] : [{title: 'Around the World (Remastered)', artist: 'Daft Punk', album: 'H'}];
near = [dz('Around the World', 'Daft Punk'), dz('One', 'Cassius'), dz('Two', 'Cassius'), dz('Three', 'Cassius'), dz('Four', 'Justice')];
const day = await s.picks();
assert.deepEqual([day.songs.map(t => t.title), day.from, asked], [['One', 'Two', 'Four'], ['Daft Punk & Friend'], ['Daft Punk & Friend', 'Daft Punk']]);
assert.equal(day.songs[0].locator, 'find:Cassius - One 200');
near = [dz('New', 'Air')];
assert.deepEqual(await s.picks(), day);
assert.deepEqual((await s.picks(1)).songs.map(t => t.title), ['New']);
down = 'deezer';
assert.deepEqual((await s.picks(2)).songs.map(t => t.title), ['New']);
await assert.rejects(s.chart());
down = '';
assert.equal((await s.chart()).songs[0].title, 'One More Time');
assert.deepEqual((await s.recent()).map(t => [t.locator, t.duration]), [['a', 0]]);
liked = []; delete saved['home-picks']; asked.length = 0;
assert.deepEqual([(await s.picks()).songs, asked], [[], []]);
console.log('Search on every platform, links, other uploads, SoundCloud in place of YouTube, the Home page: ok');
