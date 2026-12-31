<script lang="ts">
 import {discord,setDiscord} from './presence.svelte';
</script>
<label class="switch"><span><strong>Discord status</strong><small>{discord.on&&discord.note||'Your profile shows the song you are playing. Its cover is looked up on Deezer.'}</small></span><input type="checkbox" role="switch" checked={discord.on} onchange={e=>void setDiscord(e.currentTarget.checked)}/></label>
