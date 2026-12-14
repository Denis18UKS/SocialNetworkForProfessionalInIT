import assert from 'node:assert/strict';
import {fitChatMenu} from '../src/lib/chat-menu-layout.mjs';
for(const viewport of [{left:0,top:0,width:430,height:770},{left:0,top:0,width:320,height:240},{left:15,top:90,width:360,height:320},{left:0,top:0,width:1920,height:1080}]){
 for(const x of [viewport.left,viewport.left+viewport.width/2,viewport.left+viewport.width-1])for(const y of [viewport.top,viewport.top+viewport.height/2,viewport.top+viewport.height-1]){
 const p=fitChatMenu({x,y},{width:260,height:430},viewport);
 assert(p.left>=viewport.left+8);assert(p.top>=viewport.top+8);assert(p.left+p.width<=viewport.left+viewport.width-8);assert(p.top+p.height<=viewport.top+viewport.height-8);
 }}
console.log('Chat context menu viewport checks passed');
