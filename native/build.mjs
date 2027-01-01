// Builds the Windows app with its C++ engine.
//   node native/build.mjs          native/build/Cadence.exe, around the screens in dist/
//   node native/build.mjs --test   builds and runs the engine's tests
//   --id <identifier>              a copy with a library of its own, for testing
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), native = join(root, 'native'), third = join(native, 'third_party'), out = join(native, 'build');
const test = process.argv.includes('--test'), id = process.argv[process.argv.indexOf('--id') + 1];
const files = (folder, end) => readdirSync(folder, {recursive: true}).filter(f => f.endsWith(end)).map(f => join(folder, f)).filter(f => statSync(f).isFile());
const stop = why => { console.error(why); process.exit(1); };

const tools = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].flatMap(p => ['BuildTools', 'Community', 'Professional', 'Enterprise'].map(e => join(p, 'Microsoft Visual Studio', '2022', e, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat'))).find(existsSync) ?? stop('Visual Studio 2022 (C++ tools) was not found');
const env = Object.fromEntries(execFileSync('cmd.exe', ['/d', '/s', '/c', `""${tools}" >nul 2>nul && set"`], {windowsVerbatimArguments: true, encoding: 'utf8'}).split('\r\n').filter(l => l.indexOf('=') > 0).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const run = (tool, args) => {
    mkdirSync(out, {recursive: true});
    // Long lists of files do not fit on a command line.
    const list = join(out, tool + '.rsp');
    writeFileSync(list, '\ufeff' + args.map(a => `"${a.replace(/\\$/, '\\\\')}"`).join('\n'), 'utf16le');
    const done = spawnSync(tool, ['/nologo', '@' + list], {env, cwd: out, stdio: 'inherit', shell: false});
    if (done.status !== 0) stop(`${tool} failed (${done.status ?? done.error})`);
};
const include = folder => ['/external:I' + folder];
const common = ['/c', '/MP', '/O2', '/MT', '/Gy', '/Gw', '/EHsc', '/utf-8', '/std:c++20', '/Zc:__cplusplus', '/DUNICODE', '/D_UNICODE', '/DNDEBUG', '/external:W0', '/DTAGLIB_STATIC', '/D_CRT_SECURE_NO_WARNINGS',
    '/DMA_NO_ENCODING', '/DMA_NO_GENERATION', '/DMA_NO_ENGINE', '/DMA_NO_RESOURCE_MANAGER', '/DMA_NO_NODE_GRAPH', '/DMA_NO_DSOUND', '/DMA_NO_WINMM'];

// The libraries change only when they are replaced by hand: delete build/libraries.lib then.
const libraries = join(out, 'libraries.lib');
const taglib = join(third, 'taglib', 'taglib'), tagdirs = [join(third, 'taglib'), taglib, ...new Set(files(taglib, '.h').map(dirname))].flatMap(include);
if (!existsSync(libraries)) {
    const objects = join(out, 'libraries');
    mkdirSync(objects, {recursive: true});
    const sources = files(taglib, '.cpp');
    run('cl', [...common, '/w', '/DHAVE_CONFIG_H', ...tagdirs, `/Fo${objects}\\`, ...sources]);
    run('cl', [...common.filter(a => !a.startsWith('/std')), '/w', '/DSQLITE_THREADSAFE=1', '/DSQLITE_DEFAULT_MEMSTATUS=0', '/DSQLITE_OMIT_LOAD_EXTENSION', '/DSQLITE_ENABLE_MATH_FUNCTIONS', `/Fo${objects}\\`, join(third, 'sqlite3.c'), join(third, 'sound.c')]);
    run('lib', [`/OUT:${libraries}`, ...files(objects, '.obj')]);
}

// Keep Opus separate so existing libraries.lib caches remain usable.
const opus = join(third, 'opus'), opusLib = join(out, 'opus-1.4.lib');
const opusSources = files(opus, '.c');
if (!existsSync(opusLib) || [...opusSources, ...files(opus, '.h')].some(f => statSync(f).mtimeMs > statSync(opusLib).mtimeMs)) {
    const objects = join(out, 'opus');
    mkdirSync(objects, {recursive: true});
    run('cl', [...common.filter(a => !a.startsWith('/std')), '/w', '/DOPUS_BUILD', '/DUSE_ALLOCA', '/DHAVE_LRINT', '/DHAVE_LRINTF', '/DPACKAGE_VERSION=\\"1.4\\"',
        ...['include', 'celt', 'silk', 'silk/float', 'src'].flatMap(f => include(join(opus, f))), `/Fo${objects}\\`, ...opusSources]);
    run('lib', [`/OUT:${opusLib}`, ...opusSources.map(f => join(objects, f.split(/[\\/]/).pop().replace('.c', '.obj')))]);
}

// What the program carries inside: the screens, the database's changes and the bridge to the page.
const config = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8')), updater = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.windows.conf.json'), 'utf8')).plugins.updater;
const keys = Object.fromEntries((existsSync(join(root, 'src-tauri/lastfm.keys')) ? readFileSync(join(root, 'src-tauri/lastfm.keys'), 'utf8') : '').replace(/^\ufeff/, '').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim().toUpperCase(), l.slice(l.indexOf('=') + 1).trim()]));
const dist = join(root, 'dist'), screens = existsSync(join(dist, 'index.html')) ? files(dist, '') : test ? [] : stop('dist/ is missing: run "npm run build" first');
const c = text => JSON.stringify(text ?? '');
mkdirSync(out, {recursive: true});
writeFileSync(join(out, 'config.h'), `// Made by build.mjs.
#pragma once
#define RES_SQL 100
#define RES_BRIDGE 200
#define VERSION ${c(config.version)}
#define APP_ID ${c(process.argv.includes('--id') ? id : config.identifier)}
#define BROWSER_ARGS ${c(config.app.windows[0].additionalBrowserArgs)}
#define CSP ${c(config.app.security.csp)}
#define UPDATE_URL ${c(updater.endpoints[0])}
#define UPDATE_KEY ${c(updater.pubkey)}
#define LASTFM_KEY ${c(keys.KEY)}
#define LASTFM_SECRET ${c(keys.SECRET)}
struct Asset { const char *path; int id; };
inline constexpr Asset ASSETS[] = {${screens.map((f, i) => `{${c(relative(dist, f).replaceAll('\\', '/'))}, ${1000 + i}}`).join(', ') || '{"", 0}'}};
`);
writeFileSync(join(out, 'app.manifest'), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
 <dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
 <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
 <application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>
  <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
  <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">permonitorv2,permonitor</dpiAwareness>
  <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
 </windowsSettings></application>
</assembly>
`);
const numbers = config.version.split('.').join(',') + ',0', put = (n, file) => `${n} RCDATA ${c(file)}`;
writeFileSync(join(out, 'app.rc'), [`1 ICON ${c(join(root, 'src-tauri/icons/icon.ico'))}`, `1 24 ${c(join(out, 'app.manifest'))}`,
    ...['schema', 'numbers', 'covers', 'years'].map((n, i) => put(101 + i, join(root, 'src-tauri/src', n + '.sql'))), put(200, join(native, 'src/bridge.js')),
    ...screens.map((f, i) => put(1000 + i, f)),
    `1 VERSIONINFO FILEVERSION ${numbers} PRODUCTVERSION ${numbers} BEGIN BLOCK "StringFileInfo" BEGIN BLOCK "040904b0" BEGIN VALUE "FileDescription", ${c(config.productName)} VALUE "ProductName", ${c(config.productName)} VALUE "FileVersion", ${c(config.version)} VALUE "ProductVersion", ${c(config.version)} END END BLOCK "VarFileInfo" BEGIN VALUE "Translation", 0x409, 1200 END END`].join('\n'));
if (spawnSync('rc', ['/nologo', '/fo', join(out, 'app.res'), join(out, 'app.rc')], {env, stdio: 'inherit'}).status !== 0) stop('rc failed');

const objects = join(out, test ? 'test' : 'app'), name = join(out, test ? 'tests.exe' : 'Cadence.exe');
mkdirSync(objects, {recursive: true});
const sources = files(join(native, 'src'), '.cpp').filter(f => !test || !f.endsWith('window.cpp'));
if (test) sources.push(join(native, 'tests/tests.cpp'));
run('cl', [...common, '/GL', '/W4', '/WX', '/I' + out, '/I' + join(native, 'src'), ...include(third), ...tagdirs, `/Fo${objects}\\`, ...sources]);
run('link', [`/OUT:${name}`, `/SUBSYSTEM:${test ? 'CONSOLE' : 'WINDOWS'}`, '/LTCG', '/OPT:REF', '/OPT:ICF', '/WX', '/MANIFEST:NO', ...sources.map(f => join(objects, f.split(/[\\/]/).pop().replace('.cpp', '.obj'))), join(out, 'app.res'), libraries, ...(test ? [] : [join(third, 'webview2/WebView2LoaderStatic.lib')]),
    opusLib, '/DELAYLOAD:mfplat.dll', '/DELAYLOAD:mfreadwrite.dll', ...'delayimp mfplat mfreadwrite mfuuid propsys windowscodecs winhttp bcrypt crypt32 shlwapi shell32 ole32 oleaut32 user32 gdi32 advapi32 dwmapi mmdevapi version'.split(' ').map(l => l + '.lib')]);
console.log(name, statSync(name).size, 'bytes');
if (test) process.exit(spawnSync(name, {stdio: 'inherit', cwd: root}).status ?? 1);
