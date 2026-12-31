// Gives the page the interface it had before (`window.__TAURI_INTERNALS__`), over WebView2's own
// messages. Runs before the page, and only in the page itself, never in YouTube's frame.
if (window.top === window) (() => {
    const host = window.chrome.webview, waiting = new Map(), callbacks = new Map(), listeners = new Map();
    let last = 0;
    const send = (cmd, args) => new Promise((resolve, reject) => {
        waiting.set(++last, {resolve, reject});
        host.postMessage(JSON.stringify({id: last, cmd, args}));
    });
    host.addEventListener('message', ({data}) => {
        if (data.event) {
            for (const [id, l] of [...listeners]) if (l.event === data.event) callbacks.get(l.handler)?.({event: data.event, id, payload: data.payload});
            return;
        }
        const call = waiting.get(data.id);
        waiting.delete(data.id);
        if ('error' in data) call?.reject(data.error);
        else call?.resolve(data.value);
    });
    const here = {
        'plugin:event|listen': async ({event, handler}) => (listeners.set(++last, {event, handler}), last),
        'plugin:event|unlisten': async ({eventId}) => void listeners.delete(eventId),
        // The sound itself comes as a file; as a message it would be copied several times.
        youtube_cached_audio: async args => {
            const path = await send('youtube_cached_file', args), got = await fetch('/audio/' + path.split('\\').pop());
            if (!got.ok) throw 'The song could not be read';
            return got.arrayBuffer();
        },
    };
    window.isTauri = true;
    // What only this engine can do is shown only here: transitions, equal loudness, visuals, imports, Discord.
    window.cadenceEngine = true;
    window.__TAURI_INTERNALS__ = {
        metadata: {currentWindow: {label: 'main'}, currentWebview: {windowLabel: 'main', label: 'main'}},
        invoke: (cmd, args = {}) => here[cmd] ? here[cmd](args) : send(cmd, args),
        transformCallback: (callback, once) => {
            const id = ++last;
            callbacks.set(id, value => {
                if (once) callbacks.delete(id);
                return callback?.(value);
            });
            return id;
        },
        unregisterCallback: id => void callbacks.delete(id),
        convertFileSrc: (path, kind = 'asset') => `https://${kind}.localhost/${encodeURIComponent(path)}`,
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener: (_, id) => void listeners.delete(id)};
    // The page's own title bar: drag to move, double-click to maximize.
    document.addEventListener('mousedown', e => {
        if (e.button || e.detail > 2 || !e.target.hasAttribute?.('data-tauri-drag-region')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        send(e.detail === 2 ? 'plugin:window|toggle_maximize' : 'plugin:window|start_dragging', {});
    });
})();
