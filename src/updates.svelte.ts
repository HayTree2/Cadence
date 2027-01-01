import {getSetting,setting} from './library';

/** Whether a new release is installed without asking. */
export const updates=$state({auto:false});
export async function loadUpdates(){updates.auto=await getSetting('auto-update')==='on'}
export async function setAutoUpdate(on:boolean){updates.auto=on;await setting('auto-update',on?'on':'off')}
