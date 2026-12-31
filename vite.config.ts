import {defineConfig} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {cpSync} from 'node:fs';
import type {Helpers,Root} from 'postcss';
// `--mode demo` adds the demo tracks the tests use. Normal builds ship none.
const demo={name:'demo-tracks',apply:'build' as const,closeBundle(){cpSync('tools/demo','dist',{recursive:true})}};
// All of the app's styles sit in a layer, so a theme of the listener's wins whatever it selects.
const layer={postcssPlugin:'app-layer',OnceExit(root:Root,{AtRule}:Helpers){const nodes=root.nodes;root.removeAll();root.append(new AtRule({name:'layer',params:'app',nodes}))}};
export default defineConfig(({mode})=>({plugins:[svelte(),mode==='demo'&&demo],base:'./',css:{postcss:{plugins:[layer]}},server:{port:1420,strictPort:true},build:{target:'es2022',assetsInlineLimit:0}}));
