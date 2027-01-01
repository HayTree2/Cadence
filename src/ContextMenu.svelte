<script module lang="ts">
 import type {Component} from 'svelte';
 export type Head={title:string,sub:string,image?:string};
 export type Item={label:string,short?:string,icon?:Component<any>,mark?:string,key?:string,run?:()=>void,sub?:Item[],off?:boolean,line?:boolean};
</script>
<script lang="ts">
 import {ChevronRight} from '@lucide/svelte';
 import {tick} from 'svelte';
 import {pop,rise as lift,unroll} from './motion';
 import {phone} from './gestures';
 let {items,x,y,close,head,quick=[]}:{items:Item[];x:number;y:number;close:()=>void;head?:Head;quick?:Item[]}=$props();
 let box:HTMLDivElement,left=$state(0),top=$state(0),open=$state(''),flip=$state(false),rise=$state(false),inline=$state(false);
 // Keep the menu, and any flyout, inside the window.
 $effect(()=>{x;y;items.length;open='';void tick().then(()=>{if(!box)return;
  left=Math.max(8,Math.min(x,innerWidth-box.offsetWidth-8));top=Math.max(8,Math.min(y,innerHeight-box.offsetHeight-8));
  // A phone has no room beside the menu, so the flyout opens inside it.
  inline=box.offsetWidth*2+32>innerWidth;
  flip=left+box.offsetWidth*2>innerWidth;rise=top+box.offsetHeight/2>innerHeight/2})});
 // An opened list makes the menu taller: move it back up if it now runs off the bottom.
 $effect(()=>{open;if(inline)void tick().then(()=>{if(box)top=Math.max(8,Math.min(top,innerHeight-box.offsetHeight-8))})});
 const show=(node:Element)=>phone.current?lift(node):unroll(node),hide=(node:Element)=>phone.current?lift(node,{ms:220}):pop(node,{ms:120});
 // Only a mouse hovers. A finger coming down would open the list under itself, and lift off on one of its items.
 const hover=(e:PointerEvent,label='')=>{if(e.pointerType==='mouse')open=label};
 function choose(item:Item){
  if(item.sub){open=item.label;return}
  close();item.run?.();
 }
 function keys(e:KeyboardEvent){
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();const all=[...box.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
   const at=all.indexOf(document.activeElement as HTMLButtonElement);
   all[(at+(e.key==='ArrowDown'?1:at<0?0:-1)+all.length)%all.length]?.focus();return;
  }
  const item=[...quick,...items].find(i=>i.key===e.key.toUpperCase()&&!i.off);
  if(item){e.preventDefault();choose(item)}
 }
</script>
<svelte:window onkeydown={keys}/>
<!-- On a phone this dims the page, and takes the tap that closes the menu. -->
<div class="scrim" in:pop={{ms:240}} out:pop={{ms:180}}></div>
<div class={['popup ctx',{inline}]} role="menu" tabindex="-1" bind:this={box} style:left={`${left}px`} style:top={`${top}px`} in:show out:hide>
 {#if head}
  <div class="menuhead">{#if head.image}<img src={head.image} alt=""/>{/if}<span><strong class="cut">{head.title}</strong><small class="cut">{head.sub}</small></span></div>
 {/if}
 {#if quick.length}
  <div class="quick">
   {#each quick as item}
    <button role="menuitem" title={item.key?`${item.label} (${item.key})`:item.label} aria-label={item.label} onpointerenter={hover} onclick={()=>choose(item)}>{#if item.icon}<item.icon size={18}/>{/if}<span>{item.short??item.label}</span></button>
   {/each}
  </div>
 {/if}
 {#each items as item}
  {#if item.line}<hr/>{/if}
  <div class="entry" role="none" onpointerenter={e=>hover(e,item.sub&&item.label)}>
   <button role="menuitem" disabled={item.off} aria-haspopup={item.sub?'menu':undefined} onclick={()=>choose(item)}>
    <span class="glyph">{#if item.icon}<item.icon size={16}/>{/if}</span><span class="cut">{item.label}</span>
    {#if item.key}<kbd>{item.key}</kbd>{/if}{#if item.sub}<ChevronRight size={16}/>{/if}
   </button>
   {#if item.sub&&open===item.label}
    <div class={['popup flyout',{flip,rise}]} role="menu" in:pop={{x:flip?8:-8,ms:200}} out:pop={{ms:100}}>
     {#each item.sub as child}
      <button role="menuitem" disabled={child.off} onclick={()=>choose(child)}><span class="glyph">{#if child.icon}<child.icon size={16}/>{:else if child.mark}{@html child.mark}{/if}</span><span class="cut">{child.label}</span></button>
     {/each}
    </div>
   {/if}
  </div>
 {/each}
</div>
