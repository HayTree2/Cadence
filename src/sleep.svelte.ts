// The sleep timer: stop after a number of minutes, or when the song or album ends. Not kept between starts.
export const sleep=$state<{choice:number|'song'|'album'|null,until:number}>({choice:null,until:0});
export function setSleep(choice:typeof sleep.choice){
 sleep.choice=choice;sleep.until=typeof choice==='number'?Date.now()+choice*60000:0;
}
