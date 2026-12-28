import {defineConfig} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {cpSync} from 'node:fs';
// `--mode demo` adds the demo tracks the tests use. Normal builds ship none.
const demo={name:'demo-tracks',apply:'build' as const,closeBundle(){cpSync('tools/demo','dist',{recursive:true})}};
export default defineConfig(({mode})=>({plugins:[svelte(),mode==='demo'&&demo],base:'./',server:{port:1420,strictPort:true},build:{target:'es2022',assetsInlineLimit:0}}));
