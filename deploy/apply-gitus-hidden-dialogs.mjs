import fs from 'node:fs';
function patchPage(s){
 if(s.includes("GITUS_HIDE_DIALOG_V1"))return s;
 const rep=(a,b)=>{if(!s.includes(a))throw Error("dialog patch missing "+a);s=s.replace(a,b);};
 rep('const [filteredUsers, setFilteredUsers] = useState<User[]>([]);',`const [filteredUsers, setFilteredUsers] = useState<User[]>([]);
    // GITUS_HIDE_DIALOG_V1
    const [hiddenPeers,setHiddenPeers]=useState<number[]>([]);
    const shownUsers=filteredUsers.filter(user=>searchQuery.trim()||!hiddenPeers.includes(Number(user.id)));
`);
 // Move derived state after searchQuery declaration to avoid TDZ.
 rep('    const shownUsers=filteredUsers.filter(user=>searchQuery.trim()||!hiddenPeers.includes(Number(user.id)));\n','');
 rep("const [searchQuery, setSearchQuery] = useState('');",`const [searchQuery, setSearchQuery] = useState('');
    const shownUsers=filteredUsers.filter(user=>searchQuery.trim()||!hiddenPeers.includes(Number(user.id)));`);
 rep('    const selectChat = (user: User) => {',`    useEffect(()=>{
        if(!currentUser?.id)return;
        let alive=true,sequence=0;
        const refresh=async()=>{const id=++sequence;try{const data=await dialogAction<{ids:number[]}>("hidden-dialogs");if(alive&&id===sequence)setHiddenPeers(data.ids.map(Number));}catch(e){console.warn("Hidden dialogs:",e);}};
        void refresh();
        const timer=window.setInterval(refresh,20000);
        window.addEventListener("focus",refresh);
        const changed=()=>void refresh();
        window.addEventListener("sb-dialog-visibility",changed);
        return()=>{alive=false;window.clearInterval(timer);window.removeEventListener("focus",refresh);window.removeEventListener("sb-dialog-visibility",changed);};
    },[currentUser?.id]);
    const hideDialog=async(user:User)=>{
        if(!await confirmDialog("Удалить диалог с "+user.username+" из своего списка? Переписка и дружба сохранятся. Новое сообщение или повторное открытие вернут диалог."))return;
        try{
            await dialogAction("hidden-dialogs","POST",{peerId:user.id,hidden:true});
            setHiddenPeers(prev=>[...new Set([...prev,Number(user.id)])]);
            setSearchQuery("");setFilteredUsers(users);
            if(selectedUser?.id===user.id){setSelectedUser(null);setMessages([]);setReplyTarget(null);setNewMessage("");navigate("/chats");}
            window.dispatchEvent(new Event("sb-dialog-visibility"));
            toast.success("Диалог удалён из списка");
        }catch(e){toast.error((e as Error).message);}
    };
    const selectChat = (user: User) => {`);
 rep('            .then(chatData => {\n                if (chatData.id) {\n                    navigate(`/chats/${chatData.id}`);','            .then(async chatData => {\n                if (chatData.id) {\n                    if(hiddenPeers.includes(Number(user.id))){await dialogAction("hidden-dialogs","POST",{peerId:user.id,hidden:false});setHiddenPeers(prev=>prev.filter(id=>id!==Number(user.id)));window.dispatchEvent(new Event("sb-dialog-visibility"));}\n                    navigate(`/chats/${chatData.id}`);');
 rep("            .catch(err => console.error(\"Ошибка при создании чата\", err));",'            .catch(err => {console.error("Ошибка при создании чата",err);toast.error("Не удалось открыть диалог");});');
 rep("                if (message.user_id !== currentUser?.id) {","                if (message.user_id !== currentUser?.id) {\n                    setHiddenPeers(prev=>prev.filter(id=>id!==Number(message.user_id)));");
 rep('filteredUsers.length === 0 ?', 'shownUsers.length === 0 ?');
 rep('filteredUsers.map(user => (','shownUsers.map(user => (');
 rep('>Нет друзей</li>','>Нет диалогов</li>');
 rep('                                                {unreadMessagesCount[user.id] > 0 && (',`                                                <DropdownMenu>
                                                  <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Действия диалога" onClick={e=>e.stopPropagation()}><MoreVertical className="h-4 w-4"/></Button></DropdownMenuTrigger>
                                                  <DropdownMenuContent align="end" onClick={e=>e.stopPropagation()}>
                                                    <DropdownMenuItem className="text-red-500" onSelect={()=>void hideDialog(user)}><Trash2 className="mr-2 h-4 w-4"/>Удалить диалог</DropdownMenuItem>
                                                  </DropdownMenuContent>
                                                </DropdownMenu>
                                                {unreadMessagesCount[user.id] > 0 && (`);
 rep('<DropdownMenuItem onClick={handleClearChat}>',`<DropdownMenuItem onClick={()=>selectedUser&&void hideDialog(selectedUser)} className="text-red-500">
                                                    <Trash2 className="mr-2 h-4 w-4"/>Удалить диалог
                                                </DropdownMenuItem>
                                                <DropdownMenuItem onClick={handleClearChat}>`);
 return 'import {chatAction as dialogAction} from "@/lib/chat-actions";\n'+s;
}
function patchGuest(s){if(s.includes("GITUS_HIDE_DIALOG_GUEST_V1"))return s;const anchor="   if(method==='GET'||method==='HEAD'){";if(!s.includes(anchor))throw Error("guest guard missing");return s.replace(anchor,"   // GITUS_HIDE_DIALOG_GUEST_V1\n   if((method==='GET'||method==='POST')&&path==='/chat-actions/hidden-dialogs'){await rate(uid,'dialog-visibility',60,30);return next();}\n"+anchor);}
for(const [p,fn] of [['src/pages/Chats.tsx',patchPage],['backend/platform-guests.cjs',patchGuest]])fs.writeFileSync(p,fn(fs.readFileSync(p,'utf8')));
