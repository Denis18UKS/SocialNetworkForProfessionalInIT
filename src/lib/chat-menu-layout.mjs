export function fitChatMenu(anchor,size,viewport,margin=8){
 const left=viewport.left+margin,top=viewport.top+margin;
 const right=viewport.left+viewport.width-margin,bottom=viewport.top+viewport.height-margin;
 const width=Math.min(size.width,Math.max(0,right-left)),height=Math.min(size.height,Math.max(0,bottom-top));
 const x=anchor.x+width<=right?anchor.x:anchor.x-width;
 const y=anchor.y+height<=bottom?anchor.y:anchor.y-height;
 return {left:Math.max(left,Math.min(x,right-width)),top:Math.max(top,Math.min(y,bottom-height)),width,height};
}
