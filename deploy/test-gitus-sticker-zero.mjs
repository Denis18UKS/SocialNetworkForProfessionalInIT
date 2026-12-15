import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
for(const path of ['src/pages/Chats.tsx','src/pages/GroupChats.tsx']){
 const source=fs.readFileSync(path,'utf8');
 assert(source.includes('{Boolean(!msg.sticker_id || msg.is_deleted) &&'),path+' must coerce MySQL numeric flags');
 assert(!/\{\s*\(!msg\.sticker_id\s*\|\|\s*msg\.is_deleted\)\s*&&/.test(source),path+' still has a numeric JSX condition');
}
const render=msg=>renderToStaticMarkup(React.createElement('div',null,Boolean(!msg.sticker_id||msg.is_deleted)&&Boolean(msg.message)&&React.createElement('span',null,msg.message)));
for(const flag of [0,false,null,undefined])assert.equal(render({sticker_id:4,is_deleted:flag,message:''}),'<div></div>');
assert.equal(render({sticker_id:4,is_deleted:0,message:'legacy caption'}),'<div></div>');
assert.equal(render({sticker_id:null,is_deleted:0,message:'0'}),'<div><span>0</span></div>');
assert.equal(render({sticker_id:4,is_deleted:1,message:'Сообщение удалено'}),'<div><span>Сообщение удалено</span></div>');
console.log('Sticker numeric flag regression passed');
