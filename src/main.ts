import { mount } from 'svelte';
import '@fontsource-variable/google-sans-flex/wdth.css';
import './style.css';
import './phone.css';
import App from './App.svelte';

mount(App, { target: document.getElementById('app')! });
