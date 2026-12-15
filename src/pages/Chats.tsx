import {chatAction as dialogAction} from "@/lib/chat-actions";
// GITUS_NO_NUMERIC_JSX_V1
// GITUS_CHAT_COMPACT_V1
import { useChatActions } from "@/components/ChatActions";
// GITUS_CHAT_ACTIONS_UI_V1
import { confirmDialog,promptDialog } from "@/lib/dialogs";
import { useChatReceipts,ReceiptMark } from "@/components/ChatReceipts";
// GITUS_RECEIPTS_V1
﻿import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { jwtDecode } from 'jwt-decode';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import ChatComposerInput from "@/components/ChatComposerInput";
import { shouldSendChatOnKeyDown } from "@/lib/chat-text.mjs";
// GITUS_COMPOSER_V2
import { useToast } from "@/components/ui/use-toast";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
    FileIcon,
    FileImageIcon,
    FileVideoIcon,
    FileAudioIcon,
    FileTextIcon,
    FileArchiveIcon,
    FileCheckIcon,
    SendHorizonal,
    Paperclip,
    Trash2,
    Pin,
    PinOff,
    Ban,
    Eraser,
    ChevronLeft,
    ChevronUp,
    MoreVertical,
    X
} from 'lucide-react';
import { format } from "date-fns";
import { ru } from "date-fns/locale";
import { motion, AnimatePresence } from "framer-motion";
import { getWsUrl, readSettings } from "@/lib/settings";
import { createReconnectingWebSocket } from "@/lib/reconnecting-websocket";
import { readOnlineUserIds, subscribeOnlineUserIds, writeOnlineUserIds } from "@/lib/realtime";
import VoiceCallControls from "@/components/VoiceCallControls";
import VoiceMessageBubble from "@/components/VoiceMessageBubble";
import ChatExpressionPicker from "@/components/ChatExpressionPicker";
import StickerBubble from "@/components/StickerBubble";
import ChatMessageText from "@/components/ChatMessageText";
import { ReplyComposer, ReplyQuote, ReplyAction, useReplyGestures, isExpressionMessage } from "@/components/ChatReply";
import { sendSticker } from "@/lib/stickers";

import { Mic } from 'lucide-react';

interface User {
    id: number;
    username: string;
    avatar: string;
    isFriend: boolean;
    isOnline?: boolean;
}

interface Message {
    id: number;
    chat_id: number;
    user_id: number;
    message: string;
    created_at: string;
    username: string;
    read: boolean;
    media?: string;
    file_name?: string;
    file_path?: string;
    file_size?: string;
    is_pinned?: boolean | number;
    self_pinned?: boolean | number;
    duration?: number; // Добавляем поле для длительности
    sticker_id?: number | null;
    reply_to_id?: number | null;
    forward_author?: string | null;
    edited_at?: string | null;
    is_deleted?: boolean | number;
}

interface DecodedToken {
    id: number;
    username: string;
}

type SpeechRecognitionLike = {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    start: () => void;
    stop: () => void;
    abort: () => void;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null;
    onerror: ((event: Event) => void) | null;
};

type SpeechRecognitionEventLike = {
    resultIndex: number;
    results: ArrayLike<{
        isFinal: boolean;
        0: { transcript: string };
    }>;
};

const getSpeechRecognition = () => {
    const speechWindow = window as typeof window & {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    return speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
};

const MAX_CHAT_UPLOAD_BYTES = 100 * 1024 * 1024;
const MAX_TRANSPORT_FILENAME_CHARS = 48;

const makeTransportFile = (file: File) => {
    const originalName = String(file.name || 'file');
    if (Array.from(originalName).length <= MAX_TRANSPORT_FILENAME_CHARS) return file;

    const lastDot = originalName.lastIndexOf('.');
    const extension = lastDot > 0 && lastDot < originalName.length - 1
        ? originalName.slice(lastDot).replace(/[^.a-zA-Z0-9_-]/g, '').slice(0, 20)
        : '';
    const base = lastDot > 0 ? originalName.slice(0, lastDot) : originalName;
    const reserved = extension ? Array.from(extension).length : 0;
    const safeBaseLength = Math.max(16, MAX_TRANSPORT_FILENAME_CHARS - reserved);
    const shortBase = Array.from(base).slice(0, safeBaseLength).join('').trim() || 'file';
    const transportName = `${shortBase}${extension}`;

    return new File([file], transportName, {
        type: file.type || 'application/octet-stream',
        lastModified: file.lastModified,
    });
};

const Chats = () => {

    const [socket, setSocket] = useState<WebSocket | null>(null);

    const { chatId } = useParams<{ chatId: string }>();
    const [selectedUser, setSelectedUser] = useState<User | null>(null);
    const [messages, setMessages] = useState<Message[]>([]);
    const [newMessage, setNewMessage] = useState('');
    // GITUS_REPLY_V1
    const [replyTarget, setReplyTarget] = useState<Message | null>(null);
    const replyGestures = useReplyGestures();
    useEffect(() => { setReplyTarget(null); }, [chatId]);
    const clearSentReply = (id: number | null | undefined) => setReplyTarget(current => current?.id === id ? null : current);
    const [users, setUsers] = useState<User[]>([]);
    const [filteredUsers, setFilteredUsers] = useState<User[]>([]);
    // GITUS_HIDE_DIALOG_V1
    const [hiddenPeers,setHiddenPeers]=useState<number[]>([]);

    const [searchQuery, setSearchQuery] = useState('');
    const shownUsers=filteredUsers.filter(user=>searchQuery.trim()||!hiddenPeers.includes(Number(user.id)));
    const [currentUser, setCurrentUser] = useState<DecodedToken | null>(null);
    const [unreadMessagesCount, setUnreadMessagesCount] = useState<{ [key: number]: number }>({});
    const [showScrollButton, setShowScrollButton] = useState(false);
    const [mediaFile, setMediaFile] = useState<File | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    const navigate = useNavigate();
    const messagesEndRef = useRef<HTMLDivElement | null>(null);
    const messagesContainerRef = useRef<HTMLDivElement | null>(null);
    const messageRefs = useRef<Record<number, HTMLDivElement | null>>({});
    const receipts = useChatReceipts("personal",Number(chatId),currentUser?.id,messages,messageRefs);
    const actions = useChatActions("personal",Number(chatId),messages,currentUser?.id,rows=>setMessages(prev=>{const out=[...prev];for(const row of rows){const i=out.findIndex(m=>m.id===row.id);if(i>=0)out[i]={...out[i],...row};else out.push(row as Message);}return out;}));
    const [isRecording, setIsRecording] = useState(false);
    const mediaRecorder = useRef<MediaRecorder | null>(null);
    const audioChunks = useRef<Blob[]>([]);
    const recordingCancelledRef = useRef(false);
    const sendVoiceMessageRef = useRef<(file: File) => void>(() => undefined);
    const speechRecognitionRef = useRef<SpeechRecognitionLike | null>(null);
    const voiceTranscriptRef = useRef("");
    const [recordingTime, setRecordingTime] = useState(0);
    const [showCancelRecording, setShowCancelRecording] = useState(false);
    const timerRef = useRef<NodeJS.Timeout | null>(null);

    const [showDeleteOptions, setShowDeleteOptions] = useState(false);
    const [messageToDelete, setMessageToDelete] = useState<Message | null>(null);
    const [translatedMessages, setTranslatedMessages] = useState<Record<number, string>>({});
    const [messageTranscriptions, setMessageTranscriptions] = useState<Record<number, string>>({});
    const [translationSettingsVersion, setTranslationSettingsVersion] = useState(0);
    const [revealedVoiceTextIds, setRevealedVoiceTextIds] = useState<Record<number, boolean>>({});
    const [onlineUserIds, setOnlineUserIds] = useState<number[]>(readOnlineUserIds);
    const [isSelectedUserBlocked, setIsSelectedUserBlocked] = useState(false);
    const [isBlockedBySelectedUser, setIsBlockedBySelectedUser] = useState(false);
    const [highlightedMessageId, setHighlightedMessageId] = useState<number | null>(null);

    const isMessagePinned = (message: Message) => Boolean(message.is_pinned || message.self_pinned);
    const getPinLabel = (message: Message) => message.is_pinned ? "Закреплено для всех" : "Закреплено у вас";
    const pinnedForEveryone = messages.find((message) => Boolean(message.is_pinned));
    const pinnedForSelf = messages.find((message) => Boolean(message.self_pinned) && !message.is_pinned);
    const pinnedMessages = [pinnedForEveryone, pinnedForSelf].filter(Boolean) as Message[];
    const getPinnedMessagePreview = (message: Message) => message.message || message.file_name || "Файл";
    const messageRestrictionText = isBlockedBySelectedUser
        ? "Вы не можете написать: пользователь ограничил круг лиц"
        : isSelectedUserBlocked
            ? "Вы добавили пользователя в черный список. Разблокируйте его, чтобы написать."
            : "";

    const formatDuration = (seconds: number) => {
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = Math.floor(seconds % 60);
        return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
    };

    const isVoiceMessage = (message: Message) => {
        const mediaPath = message.media || message.file_path || "";
        const fileName = (message.file_name || "").toLowerCase();
        const isAudio = /\.(wav|webm|ogg|mp3)$/i.test(mediaPath) || /\.(wav|webm|ogg|mp3)$/i.test(fileName);
        return isAudio && (fileName.includes("voice") || fileName.includes("голос") || fileName === "voice-message.wav");
    };

    // SOCIALBIRD_CHAT_EXPRESSION_V1: portal-expression-handler
    const handleEmojiClick = (emoji: string) => {
        setNewMessage(prev => prev + emoji);
    };

    const startRecording = async () => {
        try {
            setRecordingTime(0);
            recordingCancelledRef.current = false;
            voiceTranscriptRef.current = "";
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaRecorder.current = new MediaRecorder(stream);
            const settings = readSettings();
            const SpeechRecognition = getSpeechRecognition();

            if (SpeechRecognition) {
                const recognition = new SpeechRecognition();
                recognition.lang = settings.appLanguage === "en" ? "en-US" : "ru-RU";
                recognition.continuous = true;
                recognition.interimResults = true;
                recognition.onresult = (event) => {
                    let transcript = "";
                    for (let index = 0; index < event.results.length; index += 1) {
                        transcript += event.results[index][0]?.transcript || "";
                    }
                    voiceTranscriptRef.current = transcript.trim();
                };
                recognition.onerror = () => undefined;
                speechRecognitionRef.current = recognition;
                recognition.start();
            }

            mediaRecorder.current.ondataavailable = (e) => {
                if (e.data.size > 0) {
                    audioChunks.current.push(e.data);
                }
            };

            mediaRecorder.current.onstop = async () => {
                const audioBlob = new Blob(audioChunks.current, { type: 'audio/wav' });
                const audioFile = new File([audioBlob], 'voice-message.wav', {
                    type: 'audio/wav',
                    lastModified: Date.now()
                });

                if (!recordingCancelledRef.current && audioBlob.size > 0) {
                    sendVoiceMessageRef.current(audioFile);
                }
                audioChunks.current = [];
                stream.getTracks().forEach(track => track.stop());
                setRecordingTime(0);
                recordingCancelledRef.current = false;
            };

            mediaRecorder.current.start();
            setIsRecording(true);
            setShowCancelRecording(true);

            timerRef.current = setInterval(() => {
                setRecordingTime(prev => prev + 1);
            }, 1000);
        } catch (error) {
            console.error('Ошибка доступа к микрофону:', error);
            toast.error('Не удалось получить доступ к микрофону');
        }
    };

    const stopRecording = () => {
        if (mediaRecorder.current?.state === 'recording') {
            recordingCancelledRef.current = false;
            mediaRecorder.current.stop();
            speechRecognitionRef.current?.stop();
            speechRecognitionRef.current = null;
            setIsRecording(false);
            setShowCancelRecording(false);
            if (timerRef.current) clearInterval(timerRef.current);
        }
    };

    const cancelRecording = () => {
        if (mediaRecorder.current?.state === 'recording') {
            recordingCancelledRef.current = true;
            mediaRecorder.current.stop();
            speechRecognitionRef.current?.abort();
            speechRecognitionRef.current = null;
            audioChunks.current = [];
            setIsRecording(false);
            setShowCancelRecording(false);
            setRecordingTime(0);
            if (timerRef.current) clearInterval(timerRef.current);
        }
    };

    useEffect(() => {
        const fetchFriends = async () => {
            const token = localStorage.getItem("token");
            if (!token) {
                setIsLoading(false);
                navigate('/login');
                return;
            }

            const controller = new AbortController();
            const timeoutId = window.setTimeout(() => controller.abort(), 10000);

            try {
                const decodedToken = jwtDecode<DecodedToken>(token);
                setCurrentUser(decodedToken);

                const response = await fetch('http://localhost:5000/friends', {
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` },
                    signal: controller.signal,
                });
                if (!response.ok) throw new Error("Не удалось загрузить список друзей");

                const friends = await response.json();
                const safeFriends = Array.isArray(friends) ? friends : [];
                setUsers(safeFriends);
                setFilteredUsers(safeFriends);
            } catch (error) {
                console.error("Ошибка загрузки друзей:", error);
                if (error instanceof DOMException && error.name === "AbortError") {
                    toast.error("Сервер не ответил. Проверьте, запущен ли backend.");
                } else {
                    navigate('/login');
                }
            } finally {
                window.clearTimeout(timeoutId);
                setIsLoading(false);
            }
        };

        fetchFriends();
    }, [navigate]);

    useEffect(() => {
        const applyOnlineUsers = (userIds: number[]) => {
            setOnlineUserIds(userIds);
            setUsers(prev => prev.map(user => ({ ...user, isOnline: userIds.includes(user.id) })));
            setFilteredUsers(prev => prev.map(user => ({ ...user, isOnline: userIds.includes(user.id) })));
        };

        applyOnlineUsers(readOnlineUserIds());
        return subscribeOnlineUserIds(applyOnlineUsers);
    }, []);

    useEffect(() => {
        const handleScroll = () => {
            if (messagesContainerRef.current) {
                const { scrollTop, scrollHeight, clientHeight } = messagesContainerRef.current;
                setShowScrollButton(scrollTop < scrollHeight - clientHeight - 100);
            }
        };

        if (messagesContainerRef.current) {
            messagesContainerRef.current.addEventListener('scroll', handleScroll);
        }

        return () => {
            if (messagesContainerRef.current) {
                messagesContainerRef.current.removeEventListener('scroll', handleScroll);
            }
        };
    }, []);

    const scrollToBottom = () => {
        messagesContainerRef.current?.scrollTo({
            top: messagesContainerRef.current.scrollHeight,
            behavior: 'smooth'
        });
    };

    const scrollToMessage = (messageId: number) => {
        const target = messageRefs.current[messageId];
        if (!target) return;

        target.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightedMessageId(messageId);
        window.setTimeout(() => setHighlightedMessageId(null), 1400);
    };

    useEffect(() => {
        if (!chatId) return;

        const fetchChatDetails = async () => {
            const token = localStorage.getItem("token");
            if (!token) return;

            try {
                const response = await fetch(`http://localhost:5000/chats/${chatId}`, {
                    headers: { 'Authorization': `Bearer ${token}` },
                });
                if (!response.ok) return;

                const data = await response.json();
                if (data.user) {
                    const userIds = readOnlineUserIds();
                    const chatUser = {
                        ...data.user,
                        isFriend: true,
                        isOnline: userIds.includes(data.user.id),
                    };
                    setSelectedUser(chatUser);
                    setUsers(prev => prev.some(user => user.id === chatUser.id) ? prev : [chatUser, ...prev]);
                    setFilteredUsers(prev => prev.some(user => user.id === chatUser.id) ? prev : [chatUser, ...prev]);
                }
            } catch (error) {
                console.error("Ошибка загрузки чата:", error);
            }
        };

        const fetchMessages = async () => {
            const token = localStorage.getItem("token");
            try {
                const response = await fetch(`http://localhost:5000/messages/${chatId}`, {
                    method: 'GET',
                    headers: { 'Authorization': `Bearer ${token}` },
                });
                const messagesData = await response.json();
                setMessages(Array.isArray(messagesData) ? messagesData : []);
                setUnreadMessagesCount(prev => ({ ...prev, [Number(chatId)]: 0 }));

                // Прокрутка вниз после загрузки сообщений
                setTimeout(scrollToBottom, 100);
            } catch (error) {
                console.error("Ошибка загрузки сообщений:", error);
            }
        };

        fetchChatDetails();
        fetchMessages();
    }, [chatId]);

    useEffect(() => {
        if (!selectedUser) return;

        const token = localStorage.getItem("token");
        if (!token) return;

        fetch(`http://localhost:5000/blacklist/${selectedUser.id}/status`, {
            headers: { 'Authorization': `Bearer ${token}` },
        })
            .then(response => response.json())
            .then(data => {
                setIsSelectedUserBlocked(Boolean(data.blocked));
                setIsBlockedBySelectedUser(Boolean(data.blockedBy));
            })
            .catch(() => {
                setIsSelectedUserBlocked(false);
                setIsBlockedBySelectedUser(false);
            });
    }, [selectedUser]);

    useEffect(() => {
        const socket = createReconnectingWebSocket(getWsUrl());

        socket.onopen = () => {
            const token = localStorage.getItem("token");
            if (token) {
                socket.send(JSON.stringify({ type: "AUTH", token }));
            }
        };

        socket.onmessage = (event) => {
            const notification = JSON.parse(event.data);
            if(notification.type==="CHAT_RECEIPTS_CHANGED") window.dispatchEvent(new CustomEvent("sb-chat-receipts",{detail:notification.data}));
            if(notification.type==="CHAT_REACTIONS_CHANGED") window.dispatchEvent(new CustomEvent("sb-chat-reactions",{detail:notification.data}));
            if(notification.type==="CHAT_MESSAGE_EDITED" && notification.data.scope==="personal" && Number(notification.data.chatId)===Number(chatId)) {const m=notification.data.message;setMessages(prev=>prev.map(x=>x.id===m.id?{...x,...m}:x));setTranslatedMessages(prev=>{const next={...prev};delete next[m.id];return next;});}


            if (notification.type === 'ONLINE_USERS' || notification.type === 'USER_PRESENCE') {
                const userIds = notification.data.userIds || [];
                writeOnlineUserIds(userIds);
                setOnlineUserIds(userIds);
                setUsers(prev => prev.map(user => ({ ...user, isOnline: userIds.includes(user.id) })));
                setFilteredUsers(prev => prev.map(user => ({ ...user, isOnline: userIds.includes(user.id) })));
            }

            if (notification.type === 'NEW_MESSAGE') {
                const message = notification.data;
                if (message.user_id !== currentUser?.id) {
                    setHiddenPeers(prev=>prev.filter(id=>id!==Number(message.user_id)));
                    if (message.chat_id !== Number(chatId)) {
                        toast(`Новое сообщение от ${message.username || 'Неизвестный'}`);
                        setUnreadMessagesCount(prev => ({
                            ...prev,
                            [message.chat_id]: (prev[message.chat_id] || 0) + 1
                        }));
                    } else {
                        setMessages(prev => [...prev, message]);
                        setTimeout(scrollToBottom, 100);
                    }
                }
            }
            if (notification.type === 'DELETE_MESSAGE') {
                setMessages(prev => prev.filter(msg => msg.id !== notification.data.messageId));
            }
            if (notification.type === 'CLEAR_CHAT') {
                const clearedChatId = Number(notification.data.chatId);
                if (clearedChatId === Number(chatId)) {
                    setMessages([]);
                    setTranslatedMessages({});
                }
            }
            if (notification.type === 'PIN_MESSAGE') {
                const updatedMessage = notification.data;
                setMessages(prev => prev.map(msg => (
                    msg.id === updatedMessage.id
                        ? { ...msg, ...updatedMessage, self_pinned: updatedMessage.self_pinned ?? msg.self_pinned }
                        : msg
                )));
            }
            if (notification.type === 'USER_BLOCKED') {
                const { blockerId, blockedId } = notification.data;
                if (selectedUser && currentUser?.id === blockedId && selectedUser.id === blockerId) {
                    setIsBlockedBySelectedUser(true);
                }
                if (selectedUser && currentUser?.id === blockerId && selectedUser.id === blockedId) {
                    setIsSelectedUserBlocked(true);
                }
            }
            if (notification.type === 'USER_UNBLOCKED') {
                const { blockerId, blockedId } = notification.data;
                if (selectedUser && currentUser?.id === blockedId && selectedUser.id === blockerId) {
                    setIsBlockedBySelectedUser(false);
                }
                if (selectedUser && currentUser?.id === blockerId && selectedUser.id === blockedId) {
                    setIsSelectedUserBlocked(false);
                }
            }
        };

        return () => socket.close();
    }, [chatId, currentUser?.id, selectedUser]);

    useEffect(()=>{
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
    const selectChat = (user: User) => {
        if (selectedUser?.id === user.id) return;

        setSelectedUser(user);
        setMessages([]);
        setIsSelectedUserBlocked(false);
        setIsBlockedBySelectedUser(false);
        setUnreadMessagesCount(prev => ({ ...prev, [user.id]: 0 }));

        const token = localStorage.getItem("token");
        if (!token) return;

        fetch('http://localhost:5000/chats', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
            },
            body: JSON.stringify({ userId2: user.id }),
        })
            .then(response => response.json())
            .then(async chatData => {
                if (chatData.id) {
                    if(hiddenPeers.includes(Number(user.id))){await dialogAction("hidden-dialogs","POST",{peerId:user.id,hidden:false});setHiddenPeers(prev=>prev.filter(id=>id!==Number(user.id)));window.dispatchEvent(new Event("sb-dialog-visibility"));}
                    navigate(`/chats/${chatData.id}`);
                }
            })
            .catch(err => {console.error("Ошибка при создании чата",err);toast.error("Не удалось открыть диалог");});
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files.length > 0) {
            const file = e.target.files[0];
            if (file.size > MAX_CHAT_UPLOAD_BYTES) {
                toast.error("Файл слишком большой. Максимальный размер — 100 МБ.");
                e.target.value = "";
                setMediaFile(null);
                return;
            }
            setMediaFile(file);
        }
    };

    const sendMediaMessage = async (file: File, messageText = newMessage.trim(), replyId = replyTarget && Number(replyTarget.chat_id) === Number(chatId) ? replyTarget.id : null) => {
        if (file.size > MAX_CHAT_UPLOAD_BYTES) {
            toast.error("Файл слишком большой. Максимальный размер — 100 МБ.");
            return;
        }
        if (isBlockedBySelectedUser) {
            toast.error("Вы не можете написать: пользователь ограничил круг лиц");
            return;
        }
        if (isSelectedUserBlocked) {
            toast.error("Вы добавили пользователя в черный список");
            return;
        }

        const token = localStorage.getItem("token");
        if (!token) return;
        if (!chatId) return;

        const formData = new FormData();
        formData.append('chatId', String(chatId));
        formData.append('message', messageText);
        if (replyId) formData.append('replyToId', String(replyId));
        const transportFile = makeTransportFile(file);
        formData.append('media', transportFile, transportFile.name);

        try {
            const response = await fetch(`http://localhost:5000/messages/upload`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                },
                body: formData
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => null);
                throw new Error(errorData?.message || 'Ошибка при отправке сообщения');
            }
            const sentMessage = await response.json();
            setMessages(prev => prev.some(m => m.id === sentMessage.id) ? prev : [...prev, sentMessage]);
            clearSentReply(replyId);
            setNewMessage('');
            setMediaFile(null);
            setTimeout(scrollToBottom, 100);
        } catch (error) {
            console.error('Ошибка:', error);
            toast.error(error instanceof Error ? error.message : "Не удалось отправить сообщение");
        }
    };

    sendVoiceMessageRef.current = (file: File) => {
        void sendMediaMessage(file, voiceTranscriptRef.current);
    };

    // SOCIALBIRD_CHAT_EXPRESSION_V1: sticker-send
    const handleSendSticker = async (stickerId: number) => {
        if (isBlockedBySelectedUser || isSelectedUserBlocked) {
            toast.error(isBlockedBySelectedUser ? 'Данный пользователь ограничил круг лиц' : 'Сначала разблокируйте пользователя');
            return;
        }
        const targetChatId = Number(chatId);
        if (!targetChatId) return;
        try {
            const replyId = replyTarget && Number(replyTarget.chat_id) === Number(chatId) ? replyTarget.id : null;
            const sentMessage = await sendSticker('personal', targetChatId, stickerId, replyId);
            clearSentReply(replyId);
            setMessages(current => current.some(m => m.id === sentMessage.id) ? current : [...current, sentMessage]);
            window.setTimeout(scrollToBottom, 100);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Не удалось отправить стикер');
        }
    };

    const sendMessage = async () => {
        const replyId = replyTarget && Number(replyTarget.chat_id) === Number(chatId) ? replyTarget.id : null;
        if (newMessage.trim() === '' && !mediaFile) return;

        if (mediaFile) {
            await sendMediaMessage(mediaFile);
            return;
        }

        if (isBlockedBySelectedUser) {
            toast.error("Вы не можете написать: пользователь ограничил круг лиц");
            return;
        }
        if (isSelectedUserBlocked) {
            toast.error("Вы добавили пользователя в черный список");
            return;
        }

        const token = localStorage.getItem("token");
        if (!token) return;

        const payload: any = {
            chatId: Number(chatId),
            message: newMessage.trim(),
            replyToId: replyId
        };

        try {
            const response = await fetch(`http://localhost:5000/messages`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => null);
                throw new Error(errorData?.message || 'Ошибка при отправке сообщения');
            }
            const sentMessage = await response.json();
            setMessages(prev => prev.some(m => m.id === sentMessage.id) ? prev : [...prev, sentMessage]);
            clearSentReply(replyId);
            setNewMessage('');
            setTimeout(scrollToBottom, 100);
        } catch (error) {
            console.error('Ошибка:', error);
            toast.error(error instanceof Error ? error.message : "Не удалось отправить сообщение");
        }
    };

    useEffect(() => {
        const handleSettingsChange = () => {
            setTranslatedMessages({});
            setMessageTranscriptions({});
            setTranslationSettingsVersion((version) => version + 1);
        };

        window.addEventListener("itbird-settings-change", handleSettingsChange);
        window.addEventListener("storage", handleSettingsChange);
        return () => {
            window.removeEventListener("itbird-settings-change", handleSettingsChange);
            window.removeEventListener("storage", handleSettingsChange);
        };
    }, []);

    useEffect(() => {
        const settings = readSettings();
        if (!settings.autoTranslate) {
            setTranslatedMessages({});
            setMessageTranscriptions({});
            return;
        }

        const token = localStorage.getItem("token");
        if (!token) return;

        messages
            .filter((msg) => msg.message && !translatedMessages[msg.id])
            .forEach(async (msg) => {
                try {
                    const response = await fetch("http://localhost:5000/translate", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify({
                            text: msg.message,
                            target: settings.translateLanguage,
                            transcription: settings.transcriptionEnabled,
                        }),
                    });
                    if (!response.ok) return;
                    const data = await response.json();
                    setTranslatedMessages((current) => ({ ...current, [msg.id]: data.translated }));
                    if (data.transcription) {
                        setMessageTranscriptions((current) => ({ ...current, [msg.id]: data.transcription }));
                    }
                } catch (error) {
                    console.error("Translation error:", error);
                }
            });
    }, [messages, translatedMessages, translationSettingsVersion]);

    const handleDeleteMessage = async (messageId: number) => {
        const token = localStorage.getItem("token");
        if (!token) return;

        try {
            const response = await fetch(`http://localhost:5000/messages/${messageId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                }
            });

            if (response.ok) {
                setMessages(prevMessages => prevMessages.filter(msg => msg.id !== messageId));
            } else {
                throw new Error('Ошибка при удалении сообщения');
            }
        } catch (error) {
            console.error('Ошибка:', error);
            toast.error('Ошибка при удалении сообщения');
        } finally {
            setShowDeleteOptions(false);
            setMessageToDelete(null);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (!e.nativeEvent.isComposing && shouldSendChatOnKeyDown({key:e.key,shiftKey:e.shiftKey,coarsePointer:window.matchMedia("(pointer: coarse)").matches,mobileUserAgent:/Android|iPhone|iPad/i.test(navigator.userAgent),touchPoints:navigator.maxTouchPoints,viewportWidth:window.innerWidth})) {
            e.preventDefault();
            sendMessage();
        }
    };

    const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const query = e.target.value.toLowerCase();
        setSearchQuery(query);
        setFilteredUsers(users.filter((user: User) => user.username.toLowerCase().includes(query)));
    };

    const handleClearChat = async () => {
        if (!chatId) return;

        const mode = await promptDialog("Как очистить чат?\n1 - только у себя\n2 - для всех", "1");
        if (mode === null) return;

        const normalizedMode = mode.trim();
        if (normalizedMode !== "1" && normalizedMode !== "2") {
            toast.error("Выберите вариант 1 или 2");
            return;
        }

        const clearForEveryone = normalizedMode === "2";
        if (clearForEveryone) {
            if (!await confirmDialog("Вы уверены, что хотите очистить этот чат для всех? Это удалит все сообщения у обоих участников.")) return;
        } else if (!await confirmDialog("Очистить этот чат только у себя?")) {
            return;
        }

        const token = localStorage.getItem("token");
        if (!token) return;

        try {
            const response = await fetch(
                clearForEveryone
                    ? `http://localhost:5000/chats/${chatId}/messages`
                    : `http://localhost:5000/chats/${chatId}/clear`,
                {
                method: clearForEveryone ? 'DELETE' : 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                }
            );
            if (!response.ok) throw new Error();
            setMessages([]);
            setTranslatedMessages({});
            toast.success(clearForEveryone ? "Чат очищен для всех" : "Чат очищен");
        } catch {
            toast.error("Не удалось очистить чат");
        }
    };

    const handleToggleBlockUser = async () => {
        if (!selectedUser) return;
        const actionText = isSelectedUserBlocked ? "разблокировать пользователя" : "добавить пользователя в черный список";
        if (!await confirmDialog(`Вы уверены, что хотите ${actionText}?`)) return;

        const token = localStorage.getItem("token");
        if (!token) return;

        try {
            const response = await fetch(`http://localhost:5000/blacklist/${selectedUser.id}`, {
                method: isSelectedUserBlocked ? 'DELETE' : 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (!response.ok) throw new Error();
            setIsSelectedUserBlocked(!isSelectedUserBlocked);
            toast.success(isSelectedUserBlocked ? "Пользователь разблокирован" : "Пользователь добавлен в черный список");
        } catch {
            toast.error("Не удалось изменить черный список");
        }
    };

    const handleTogglePinMessage = async (message: Message) => {
        const token = localStorage.getItem("token");
        if (!token) return;

        const isPinnedForAll = Boolean(message.is_pinned);
        const isPinnedForSelf = Boolean(message.self_pinned);
        let action = "";

        if (isPinnedForAll) {
            if (!await confirmDialog("Открепить сообщение для всех?")) return;
            action = "unpin";
        } else if (isPinnedForSelf) {
            action = "unpin-self";
        } else {
            const mode = await promptDialog("Как закрепить сообщение?\n1 - только для себя\n2 - для всех", "1");
            if (mode === null) return;

            if (mode.trim() === "1") {
                action = "pin-self";
            } else if (mode.trim() === "2") {
                if (!await confirmDialog("Вы уверены, что хотите закрепить сообщение для всех?")) return;
                action = "pin";
            } else {
                toast.error("Выберите вариант 1 или 2");
                return;
            }
        }

        try {
            const response = await fetch(`http://localhost:5000/messages/${message.id}/${action}`, {
                method: 'PATCH',
                headers: { 'Authorization': `Bearer ${token}` },
            });
            if (!response.ok) throw new Error();
            const updatedMessage = await response.json();
            setMessages(prev => prev.map(item => (
                item.id === message.id
                    ? { ...item, ...updatedMessage, self_pinned: updatedMessage.self_pinned ?? item.self_pinned }
                    : item
            )));
        } catch {
            toast.error("Не удалось изменить закрепление");
        }
    };

    const getAvatarUrl = (avatar: string) => {
        return avatar ? `http://localhost:5000${avatar}` : '/images/default-avatar.png';
    };

    const formatDate = (dateString: string) => {
        const date = new Date(dateString);
        return format(date, "d MMMM yyyy HH:mm", { locale: ru });
    };

    const getFileIcon = (ext: string) => {
        const fileIcons = {
            jpg: <FileImageIcon className="w-4 h-4 text-pink-500" />,
            jpeg: <FileImageIcon className="w-4 h-4 text-pink-500" />,
            png: <FileImageIcon className="w-4 h-4 text-pink-500" />,
            gif: <FileImageIcon className="w-4 h-4 text-pink-500" />,
            webp: <FileImageIcon className="w-4 h-4 text-pink-500" />,
            mp4: <FileVideoIcon className="w-4 h-4 text-purple-500" />,
            webm: <FileVideoIcon className="w-4 h-4 text-purple-500" />,
            ogg: <FileVideoIcon className="w-4 h-4 text-purple-500" />,
            mp3: <FileAudioIcon className="w-4 h-4 text-green-500" />,
            wav: <FileAudioIcon className="w-4 h-4 text-green-500" />,
            pdf: <FileTextIcon className="w-4 h-4 text-red-500" />,
            zip: <FileArchiveIcon className="w-4 h-4 text-yellow-500" />,
            rar: <FileArchiveIcon className="w-4 h-4 text-yellow-500" />,
            '7z': <FileArchiveIcon className="w-4 h-4 text-yellow-500" />,
            default: <FileIcon className="w-4 h-4 text-gray-500" />
        };

        return fileIcons[ext as keyof typeof fileIcons] || fileIcons.default;
    };

    const formatFileSize = (size: number) => {
        if (size < 1024) return `${size} B`;
        if (size < 1048576) return `${(size / 1024).toFixed(1)} KB`;
        if (size < 1073741824) return `${(size / 1048576).toFixed(1)} MB`;
        return `${(size / 1073741824).toFixed(1)} GB`;
    };

    if (isLoading) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[#6E59A5]"></div>
            </div>
        );
    }

    if (!currentUser) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4 text-center dark:bg-gray-900">
                <div className="rounded-lg border bg-white p-6 text-gray-700 shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200">
                    Не удалось определить пользователя. Войдите в аккаунт заново.
                </div>
            </div>
        );
    }

    return (
        <div className="h-full min-h-0 overflow-hidden bg-gray-50 dark:bg-gray-900">
            <ToastContainer position="top-right" autoClose={3000} />
            <div className="flex h-full min-h-0">
                {/* Список чатов */}
                <motion.aside
                    initial={{ x: -20, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    transition={{ duration: 0.3 }}
                    className={`${selectedUser ? "hidden md:block" : "block"} h-full w-full shrink-0 border-r border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800 md:w-80`}
                >
                    <Card className="flex h-full min-h-0 flex-col rounded-none border-0">
                        <CardHeader className="border-b border-gray-200 dark:border-gray-700">
                            <CardTitle className="text-xl">Чаты</CardTitle>
                            <Input
                                type="text"
                                placeholder="Поиск друзей..."
                                value={searchQuery}
                                onChange={handleSearchChange}
                                className="w-full mt-2"
                            />
                        </CardHeader>
                        <CardContent className="min-h-0 flex-1 overflow-y-auto p-0">
                            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                                {shownUsers.length === 0 ? (
                                    <li className="p-4 text-center text-gray-500">Нет диалогов</li>
                                ) : (
                                    shownUsers.map(user => (
                                        <motion.li
                                            key={user.id}
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            transition={{ duration: 0.2 }}
                                            onClick={() => selectChat(user)}
                                            className={`p-3 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors ${selectedUser?.id === user.id ? 'bg-gray-100 dark:bg-gray-700' : ''}`}
                                        >
                                            <div className="flex items-center space-x-3">
                                                <div className="relative">
                                                <Avatar>
                                                    <AvatarImage src={getAvatarUrl(user.avatar)} />
                                                    <AvatarFallback>{user.username.charAt(0)}</AvatarFallback>
                                                </Avatar>
                                                    <span className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white dark:border-gray-800 ${user.isOnline ? 'bg-green-500' : 'bg-gray-400'}`} />
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <p className="font-medium truncate">{user.username}</p>
                                                    <p className="text-sm text-gray-500 dark:text-gray-400 truncate">
                                                        {user.isOnline ? "Онлайн" : "Оффлайн"}
                                                    </p>
                                                </div>
                                                <DropdownMenu>
                                                  <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Действия диалога" onClick={e=>e.stopPropagation()}><MoreVertical className="h-4 w-4"/></Button></DropdownMenuTrigger>
                                                  <DropdownMenuContent align="end" onClick={e=>e.stopPropagation()}>
                                                    <DropdownMenuItem className="text-red-500" onSelect={()=>void hideDialog(user)}><Trash2 className="mr-2 h-4 w-4"/>Удалить диалог</DropdownMenuItem>
                                                  </DropdownMenuContent>
                                                </DropdownMenu>
                                                {unreadMessagesCount[user.id] > 0 && (
                                                    <Badge variant="destructive" className="ml-2">
                                                        {unreadMessagesCount[user.id]}
                                                    </Badge>
                                                )}
                                            </div>
                                        </motion.li>
                                    ))
                                )}
                            </ul>
                        </CardContent>
                    </Card>
                </motion.aside>

                {/* Основной чат */}
                <div className={`${selectedUser ? "flex" : "hidden md:flex"} min-h-0 min-w-0 w-full max-w-full flex-1 flex-col overflow-hidden`}>
                    {selectedUser ? (
                        <>
                            {/* Шапка чата */}
                            <Card className="w-full min-w-0 max-w-full shrink-0 overflow-hidden rounded-none border-0 border-b border-gray-200 dark:border-gray-700">
                                <CardHeader className="shrink-0 px-3 py-2 sm:px-6 sm:py-3">
                                    <div className="flex min-w-0 items-center space-x-3">
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-9 w-9 shrink-0 p-0 md:hidden"
                                            onClick={() => {
                                                setSelectedUser(null);
                                                navigate('/chats');
                                            }}
                                            title="К списку чатов"
                                        >
                                            <ChevronLeft className="h-5 w-5" />
                                        </Button>
                                        <div className="relative">
                                        <Avatar>
                                            <AvatarImage src={getAvatarUrl(selectedUser.avatar)} />
                                            <AvatarFallback>{selectedUser.username.charAt(0)}</AvatarFallback>
                                        </Avatar>
                                            <span className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white dark:border-gray-950 ${onlineUserIds.includes(selectedUser.id) ? 'bg-green-500' : 'bg-gray-400'}`} />
                                        </div>
                                        <div className="min-w-0">
                                            <CardTitle className="truncate">{selectedUser.username}</CardTitle>
                                            <CardDescription className="text-sm">
                                                {onlineUserIds.includes(selectedUser.id) ? "Онлайн" : "Оффлайн"}
                                            </CardDescription>
                                        </div>
                                    </div>
                                    <div className="mt-2 flex w-full min-w-0 max-w-full flex-nowrap items-center gap-2 overflow-x-auto overscroll-x-contain pb-1 pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mt-3 sm:flex-wrap sm:justify-end sm:overflow-visible sm:pb-0 sm:pr-0">
                                        {pinnedMessages.map((pinnedMessage) => (
                                            <button
                                                key={`pinned-${pinnedMessage.id}-${pinnedMessage.is_pinned ? 'all' : 'self'}`}
                                                type="button"
                                                onClick={() => scrollToMessage(pinnedMessage.id)}
                                                className="w-[190px] shrink-0 rounded-md border border-[#6E59A5]/30 bg-[#6E59A5]/10 px-2 py-1.5 text-left transition-colors hover:bg-[#6E59A5]/15 dark:bg-[#6E59A5]/20 sm:w-auto sm:min-w-0 sm:max-w-[260px] sm:px-3 sm:py-2"
                                                title="Перейти к закрепленному сообщению"
                                            >
                                                <div className="flex items-center gap-2 text-xs font-semibold text-[#6E59A5] dark:text-purple-200">
                                                    <Pin className="h-3.5 w-3.5 shrink-0" />
                                                    <span>{getPinLabel(pinnedMessage)}</span>
                                                </div>
                                                <div className="mt-0.5 truncate text-xs text-gray-700 dark:text-gray-200">
                                                    {getPinnedMessagePreview(pinnedMessage)}
                                                </div>
                                            </button>
                                        ))}
                                        <VoiceCallControls
                                            currentUserId={currentUser?.id}
                                            mode="private"
                                            chatId={chatId || selectedUser.id}
                                            title={selectedUser.username}
                                            participants={[selectedUser]}
                                        />
                                        <DropdownMenu>
                                            <DropdownMenuTrigger asChild>
                                                <Button variant="outline" size="sm" className="h-9 w-9 p-0" title="Действия чата">
                                                    <MoreVertical className="h-4 w-4" />
                                                </Button>
                                            </DropdownMenuTrigger>
                                            <DropdownMenuContent align="end">
                                                <DropdownMenuItem onClick={()=>selectedUser&&void hideDialog(selectedUser)} className="text-red-500">
                                                    <Trash2 className="mr-2 h-4 w-4"/>Удалить диалог
                                                </DropdownMenuItem>
                                                <DropdownMenuItem onClick={handleClearChat}>
                                                    <Eraser className="mr-2 h-4 w-4" />
                                                    Очистить чат
                                                </DropdownMenuItem>
                                                <DropdownMenuItem onClick={handleToggleBlockUser}>
                                                    <Ban className={`mr-2 h-4 w-4 ${isSelectedUserBlocked ? 'text-red-500' : ''}`} />
                                                    {isSelectedUserBlocked ? "Разблокировать" : "В черный список"}
                                                </DropdownMenuItem>
                                            </DropdownMenuContent>
                                        </DropdownMenu>
                                    </div>
                                </CardHeader>
                            </Card>

                            {/* Сообщения */}
                            <div
                                ref={messagesContainerRef}
                                className="min-h-0 flex-1 overflow-y-auto bg-gray-50 p-2 overscroll-contain dark:bg-gray-900/50 sm:p-4"
                            >
                                <div className="mx-auto w-full min-w-0 max-w-5xl space-y-2 overflow-x-hidden">
                                    {messages.map((msg) => { const expression = isExpressionMessage(msg); return (
                                        <motion.div
                                            key={msg.id}
                                            {...actions.gestures(msg,() => { if (!msg.is_deleted) setReplyTarget(msg); })}
                                            ref={(element) => {
                                                messageRefs.current[msg.id] = element;
                                            }}
                                            initial={{ opacity: 0, y: 10 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            transition={{ duration: 0.2 }}
                                            className={`flex rounded-xl transition-shadow ${msg.user_id === currentUser?.id ? 'justify-end' : 'justify-start'} ${highlightedMessageId === msg.id ? 'ring-2 ring-[#6E59A5] ring-offset-4 ring-offset-gray-50 dark:ring-offset-gray-900/50' : ''}`}
                                        >
                                            {actions.selection.length>0 && !msg.is_deleted && <input type="checkbox" aria-label="Выбрать сообщение" className="mx-2 self-center" checked={actions.selection.includes(msg.id)} onChange={()=>actions.toggle(msg.id)} />}
                                            <div
                                                className={`min-w-0 max-w-[88%] overflow-hidden break-words rounded-xl px-2.5 py-1.5 sm:max-w-[80%] sm:px-3 sm:py-2 ${expression ? 'bg-transparent text-foreground shadow-none !p-1' : msg.user_id === currentUser?.id
                                                    ? 'bg-[#6E59A5] text-white rounded-tr-none'
                                                    : 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white rounded-tl-none shadow-sm'}`}
                                            >
                                                {msg.user_id !== currentUser?.id && (
                                                    <div className="text-xs md:text-sm font-medium text-gray-500 dark:text-gray-400 mb-1">
                                                        {msg.username}
                                                    </div>
                                                )}

                                                {Boolean(msg.forward_author) && !msg.is_deleted && <div className="mb-1 text-sm font-semibold opacity-85">{msg.forward_author}</div>}
                                                {msg.reply_to_id ? <ReplyQuote message={messages.find(item => Number(item.id) === Number(msg.reply_to_id))} onJump={() => scrollToMessage(Number(msg.reply_to_id))} /> : null}
                                                {msg.sticker_id && !msg.is_deleted ? <StickerBubble stickerId={Number(msg.sticker_id)} /> : null}
                                                {Boolean(!msg.sticker_id || msg.is_deleted) && Boolean(msg.message) && Boolean(!isVoiceMessage(msg) || revealedVoiceTextIds[msg.id]) && (
                                                    <div className="space-y-1 text-[14px] leading-snug md:text-[16px]">
                                                        <ChatMessageText text={expression ? msg.message : translatedMessages[msg.id] || msg.message} largeEmoji={expression && !msg.sticker_id} />
                                                        {!expression && Boolean(messageTranscriptions[msg.id]) && (
                                                            <div className="text-xs opacity-80">Как читать: {messageTranscriptions[msg.id]}</div>
                                                        )}
                                                        {!expression && Boolean(translatedMessages[msg.id]) && translatedMessages[msg.id] !== msg.message && (
                                                            <div className="text-xs opacity-70"><ChatMessageText text={msg.message} /></div>
                                                        )}
                                                    </div>
                                                )}

                                                {/* Медиафайлы */}
                                                {Boolean(msg.media || msg.file_path) && (() => {
                                                    const mediaPath = msg.media || msg.file_path || "";
                                                    const mediaUrl = `http://localhost:5000${mediaPath}`;
                                                    const ext = mediaPath.split('.').pop()?.toLowerCase() || '';
                                                    const fileSize = msg.file_size ? formatFileSize(Number(msg.file_size)) : null;

                                                    const renderDownloadLink = (icon: React.ReactNode, label: string) => (
                                                        <div className="mt-2">
                                                            <a
                                                                href={mediaUrl}
                                                                download={msg.file_name || true} // Добавляем атрибут download
                                                                className="flex w-full min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-md border border-gray-200 bg-white px-2.5 py-1 text-gray-800 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:hover:bg-gray-600 sm:px-3"
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                onClick={(e) => {
                                                                    // Для Chrome иногда нужно принудительное скачивание
                                                                    if (!msg.file_name) {
                                                                        e.preventDefault();
                                                                        const link = document.createElement('a');
                                                                        link.href = mediaUrl;
                                                                        link.download = msg.file_name || 'file';
                                                                        document.body.appendChild(link);
                                                                        link.click();
                                                                        document.body.removeChild(link);
                                                                    }
                                                                }}
                                                            >
                                                                {icon}
                                                                <span className="min-w-0 flex-1 truncate">{label}</span>
                                                                {Boolean(fileSize) && (
                                                                    <span className="ml-1 shrink-0 text-xs text-gray-500 dark:text-gray-400 sm:ml-2">
                                                                        {fileSize}
                                                                    </span>
                                                                )}
                                                            </a>
                                                        </div>
                                                    );

                                                    if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) {
                                                        return (
                                                            <div className="mt-2">
                                                                <img
                                                                    src={mediaUrl}
                                                                    alt="Изображение"
                                                                    className="max-w-full max-h-64 object-contain rounded"
                                                                />
                                                                {renderDownloadLink(
                                                                    <FileImageIcon className="w-4 h-4 text-pink-500" />,
                                                                    msg.file_name || 'Скачать изображение'
                                                                )}
                                                            </div>
                                                        );
                                                    }

                                                    if (['mp4', 'webm', 'ogg'].includes(ext)) {
                                                        return (
                                                            <div className="mt-2">
                                                                <video controls preload="metadata" playsInline className="block aspect-video max-h-[60vh] w-full min-w-0 max-w-full rounded bg-black object-contain">
                                                                    <source src={mediaUrl} type={`video/${ext}`} />
                                                                </video>
                                                                {renderDownloadLink(
                                                                    <FileVideoIcon className="w-4 h-4 text-purple-500" />,
                                                                    msg.file_name || 'Скачать видео'
                                                                )}
                                                            </div>
                                                        );
                                                    }

                                                    if (['mp3', 'wav', 'ogg'].includes(ext)) {
                                                        const voiceMessage = isVoiceMessage(msg);
                                                        return (
                                                            <div className={voiceMessage ? "mt-2 min-w-0" : "mt-2 w-[280px] max-w-[70vw] overflow-hidden"}>
                                                                {voiceMessage && (
                                                                    <VoiceMessageBubble
                                                                        src={mediaUrl}
                                                                        transcript={msg.message}
                                                                        revealed={Boolean(revealedVoiceTextIds[msg.id])}
                                                                        onToggleTranscript={() => setRevealedVoiceTextIds((current) => ({ ...current, [msg.id]: !current[msg.id] }))}
                                                                        onMissingTranscript={() => toast.info("Для этого голосового сообщения нет сохраненной расшифровки")}
                                                                    />
                                                                )}
                                                                {!voiceMessage && (
                                                                    <audio controls className="block w-full min-w-0">
                                                                        <source src={mediaUrl} type={`audio/${ext}`} />
                                                                    </audio>
                                                                )}
                                                                {renderDownloadLink(
                                                                    <FileAudioIcon className="w-4 h-4 text-green-500" />,
                                                                    msg.file_name || 'Скачать аудио'
                                                                )}
                                                            </div>
                                                        );
                                                    }

                                                    if (ext === 'pdf') {
                                                        return (
                                                            <div className="mt-2">
                                                                <iframe
                                                                    src={mediaUrl}
                                                                    title="PDF файл"
                                                                    className="w-full h-64 rounded border"
                                                                ></iframe>
                                                                {renderDownloadLink(
                                                                    <FileTextIcon className="w-4 h-4" />,
                                                                    msg.file_name || 'Скачать PDF'
                                                                )}
                                                            </div>
                                                        );
                                                    }

                                                    if (['zip', 'rar', '7z'].includes(ext)) {
                                                        return renderDownloadLink(
                                                            <FileArchiveIcon className="w-4 h-4 text-yellow-500" />,
                                                            msg.file_name || 'Скачать архив'
                                                        );
                                                    }

                                                    return renderDownloadLink(
                                                        <FileIcon className="w-4 h-4 text-gray-500" />,
                                                        msg.file_name || 'Скачать файл'
                                                    );
                                                })()}

                                                {!msg.is_deleted && actions.bar(msg)}
                                                {isMessagePinned(msg) ? (
                                                    <div className="mt-2 text-xs font-medium opacity-80">{getPinLabel(msg)}</div>
                                                ) : null}

                                                <div className="mt-0.5 flex flex-wrap items-center justify-end gap-1 text-[11px] leading-4 select-none" title={formatDate(msg.created_at)}>
                                                    <span className={!expression && msg.user_id === currentUser?.id ? 'text-white/75' : 'text-gray-500 dark:text-gray-400'}>
                                                        {msg.edited_at && !msg.is_deleted ? "изм. " : ""}{format(new Date(msg.created_at), "HH:mm")}
                                                    </span>
                                                    {msg.user_id === currentUser?.id && !msg.is_deleted && <ReceiptMark receipt={receipts[msg.id]} />}
                                                </div>
                                            </div>
                                        </motion.div>
                                    ); })}
                                    <div ref={messagesEndRef} />
                                    {actions.render({onReply:id=>{const m=messages.find(x=>x.id===id);if(m)setReplyTarget(m);},onPin:id=>{const m=messages.find(x=>x.id===id);if(m)void handleTogglePinMessage(m);},onDelete:id=>{const m=messages.find(x=>x.id===id);if(m){setMessageToDelete(m);setShowDeleteOptions(true);}}})}
                                </div>
                            </div>

                            {/* Поле ввода сообщения */}
                            <div className="mobile-bottom-safe w-full min-w-0 max-w-full shrink-0 overflow-hidden border-t border-gray-200 bg-white px-2 pb-2 pt-2 dark:border-gray-700 dark:bg-gray-800 sm:p-4">
                                <div className="mx-auto w-full min-w-0 max-w-5xl overflow-hidden">
                                    {messageRestrictionText ? (
                                        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-center text-sm font-medium text-gray-600 dark:border-gray-700 dark:bg-gray-900/60 dark:text-gray-300">
                                            {messageRestrictionText}
                                        </div>
                                    ) : (
                                        <>
                                    {actions.selection.length>0&&<div className="mb-2 flex items-center justify-between rounded-lg bg-muted p-2"><span>Выбрано: {actions.selection.length}</span><div className="flex gap-2"><Button onClick={actions.forwardSelected}>Переслать</Button><Button variant="ghost" onClick={actions.clearSelection}>Отмена</Button></div></div>}
                                    {replyTarget && Number(replyTarget.chat_id) === Number(chatId) && <ReplyComposer message={replyTarget} onCancel={() => setReplyTarget(null)} onJump={() => scrollToMessage(replyTarget.id)} />}
                                    
<div className="flex w-full min-w-0 max-w-full items-end gap-2 overflow-hidden">
                                        <label className="shrink-0 cursor-pointer rounded-full p-2 hover:bg-gray-100 dark:hover:bg-gray-700">
                                            <Paperclip className="w-5 h-5 text-gray-500" />
                                            <input
                                                type="file"
                                                onChange={handleFileChange}
                                                className="hidden"
                                                accept="image/*,video/*,audio/*,.pdf,.zip,.rar,.7z"
                                            />
                                        </label>

                                        <div className="flex shrink-0 items-end gap-0.5 relative">
                                            {/* SOCIALBIRD_CHAT_EXPRESSION_V1: portal-trigger */}
                                            <ChatExpressionPicker
                                                onEmojiSelect={handleEmojiClick}
                                                onStickerSelect={handleSendSticker}
                                            />

                                            {/* Кнопка записи аудио */}
                                            <div className="relative">
                                                <button
                                                    onMouseDown={startRecording}
                                                    onMouseUp={stopRecording}
                                                    onTouchStart={startRecording}
                                                    onTouchEnd={stopRecording}
                                                    className={`p-2 rounded-full ${isRecording
                                                        ? 'bg-red-100 dark:bg-red-900/20 animate-pulse'
                                                        : 'hover:bg-gray-100 dark:hover:bg-gray-700'
                                                        }`}
                                                >
                                                    <Mic className={`w-5 h-5 ${isRecording ? 'text-red-600' : 'text-gray-500'}`} />
                                                </button>

                                                {showCancelRecording && (
                                                    <motion.button
                                                        initial={{ opacity: 0, scale: 0.5 }}
                                                        animate={{ opacity: 1, scale: 1 }}
                                                        className="absolute -top-2 -right-2 bg-red-500 text-white p-1 rounded-full"
                                                        onClick={cancelRecording}
                                                    >
                                                        <X className="w-3 h-3" />
                                                    </motion.button>
                                                )}
                                            </div>

                                            {isRecording && (
                                                <div className="flex items-center gap-2 ml-2 text-red-600 dark:text-red-400">
                                                    <span className="text-sm">{formatDuration(recordingTime)}</span>
                                                    <div className="w-2 h-2 bg-red-600 rounded-full animate-pulse" />
                                                </div>
                                            )}
                                        </div>
                                        <div className="relative min-w-0 flex-1">
                                            <ChatComposerInput
                                                value={newMessage}
                                                onChange={(e) => setNewMessage(e.target.value)}
                                                onKeyDown={handleKeyDown}
                                                placeholder="Напишите сообщение..."
                                                
                                                rows={1}
                                            />
                                        </div>

                                        <Button
                                            onClick={sendMessage}
                                            size="sm"
                                            className="h-10 w-10 shrink-0 rounded-full bg-[#6E59A5] p-0 hover:bg-[#5a4a8a]"
                                            disabled={!newMessage.trim() && !mediaFile}
                                        >
                                            <SendHorizonal className="w-4 h-4" />
                                        </Button>
                                    </div>

                                    {mediaFile && (
                                        <div className="mt-2 flex min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-md bg-gray-100 p-2 dark:bg-gray-700">
                                            <FileIcon className="w-4 h-4 text-gray-500" />
                                            <span className="min-w-0 flex-1 truncate text-sm">{mediaFile.name}</span>
                                            <button
                                                onClick={() => setMediaFile(null)}
                                                className="shrink-0 text-gray-500 hover:text-red-500"
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                    <line x1="18" y1="6" x2="6" y2="18"></line>
                                                    <line x1="6" y1="6" x2="18" y2="18"></line>
                                                </svg>
                                            </button>
                                        </div>
                                    )}
                                        </>
                                    )}
                                </div>
                            </div>
                        </>
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
                            <div className="max-w-md text-center">
                                <h3 className="text-xl font-medium text-gray-900 dark:text-white mb-2">Выберите чат</h3>
                                <p className="text-gray-500 dark:text-gray-400">
                                    Выберите собеседника из списка, чтобы начать общение
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Кнопка прокрутки вниз */}
                    <AnimatePresence>
                        {showScrollButton && (
                            <motion.button
                                initial={{ opacity: 0, y: 20 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: 20 }}
                                onClick={scrollToBottom}
                                className="fixed right-3 bottom-[calc(5.5rem+var(--mobile-safe-bottom))] bg-[#6E59A5] hover:bg-[#5a4a8a] text-white p-2 rounded-full shadow-lg sm:right-8 sm:bottom-[calc(6rem+var(--mobile-safe-bottom))]"
                            >
                                <ChevronUp className="w-5 h-5 rotate-180" />
                            </motion.button>
                        )}
                    </AnimatePresence>
                </div>
            </div>
            <AnimatePresence>
                {showDeleteOptions && messageToDelete && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
                        onClick={() => setShowDeleteOptions(false)}
                    >
                        <motion.div
                            initial={{ y: 20, opacity: 0 }}
                            animate={{ y: 0, opacity: 1 }}
                            exit={{ y: 20, opacity: 0 }}
                            className="bg-white dark:bg-gray-800 rounded-lg p-6 w-full max-w-md"
                            onClick={e => e.stopPropagation()}
                        >
                            <h3 className="text-lg font-medium mb-4">Удалить сообщение</h3>
                            <p className="mb-4">Сообщение будет полностью удалено из чата.</p>

                            <div className="space-y-3">
                                <Button
                                    variant="destructive"
                                    className="w-full"
                                    onClick={() => handleDeleteMessage(messageToDelete.id)}
                                >
                                    Удалить
                                </Button>
                            </div>

                            <div className="mt-4 flex justify-end">
                                <Button
                                    variant="ghost"
                                    onClick={() => setShowDeleteOptions(false)}
                                >
                                    Отмена
                                </Button>
                            </div>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div >
    );
};

export default Chats;
