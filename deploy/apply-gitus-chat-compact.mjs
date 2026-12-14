import fs from 'node:fs';
function compact(s){
 if(s.includes("GITUS_CHAT_COMPACT_V1"))return s;
 const a=s.indexOf('<div className="flex items-center justify-between mt-1">',s.indexOf('actions.bar(msg)'));
 if(a<0)throw Error("footer anchor");
 const end=s.indexOf('</motion.div>',a);
 if(end<0)throw Error("row end");
 const tail=s.slice(a,end),last=tail.lastIndexOf('</div>');
 if(last<0||!tail.includes('actions.menuButton(msg)'))throw Error("footer structure");
 const footer=`<div className="mt-0.5 flex flex-wrap items-center justify-end gap-1 text-[11px] leading-4 select-none" title={formatDate(msg.created_at)}>
                                                    <span className={!expression && msg.user_id === currentUser?.id ? 'text-white/75' : 'text-gray-500 dark:text-gray-400'}>
                                                        {msg.edited_at && !msg.is_deleted ? "изм. " : ""}{format(new Date(msg.created_at), "HH:mm")}
                                                    </span>
                                                    {msg.user_id === currentUser?.id && !msg.is_deleted && <ReceiptMark receipt={receipts[msg.id]} />}
                                                </div>
                                            `;
 s=s.slice(0,a)+footer+tail.slice(last)+s.slice(end);
 s=s.replace(/rounded-lg p-(?:2\.5|3) sm:max-w-\[80%\] sm:p-4 (?=\$\{expression)/g,'rounded-xl px-2.5 py-1.5 sm:max-w-[80%] sm:px-3 sm:py-2 ');
 s=s.replace('max-w-5xl space-y-4 overflow-x-hidden','max-w-5xl space-y-2 overflow-x-hidden');
 s=s.replaceAll('text-[14px] leading-relaxed md:text-[17px]','text-[14px] leading-snug md:text-[16px]');
 return '// GITUS_CHAT_COMPACT_V1\n'+s;
}
for(const p of ['src/pages/Chats.tsx','src/pages/GroupChats.tsx'])fs.writeFileSync(p,compact(fs.readFileSync(p,'utf8')));
