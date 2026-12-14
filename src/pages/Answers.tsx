// GITUS_COMMUNITY_ACTIONS_V1
import { jwtDecode } from "jwt-decode";
import { apiUrl } from "@/lib/settings";
// GITUS_COMMUNITY_UI_V1
﻿import React, { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useParams, useNavigate } from 'react-router-dom';
import { useToast } from "@/components/ui/use-toast";
import { MessageSquare, Send, ChevronLeft, Reply, Trash2 } from "lucide-react";
import { motion } from "framer-motion";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n";
import CodeSnippet, { extractCodeBlocks, textWithoutCodeBlocks } from "@/components/CodeSnippet";

interface Answer {
    id: number;
    answer: string;
    user: string;
    user_id: number;
    created_at: string;
    comments?: Comment[];
}

interface Comment {
    id: number;
    comment: string;
    user: string;
    user_id: number;
    created_at: string;
    is_deleted?: boolean;
}

const Answers = () => {
    const { id: forumId } = useParams<{ id: string }>();
    const [answers, setAnswers] = useState<Answer[]>([]);
    const [newAnswer, setNewAnswer] = useState('');
    const [newComment, setNewComment] = useState<{ text: string, answerId: number | null }>({ text: '', answerId: null });
    const [showAddAnswerModal, setShowAddAnswerModal] = useState(false);
    const [showAddCommentModal, setShowAddCommentModal] = useState(false);
    const [question, setQuestion] = useState<{ title: string, user: string, status?: string } | null>(null);
    const { toast } = useToast();
    const navigate = useNavigate();
    const { t } = useI18n();
    const [publishing,setPublishing]=useState(false);
    const token = localStorage.getItem('token');
    const [deleteTarget,setDeleteTarget]=useState<{kind:"answer"|"comment";answerId:number;commentId?:number}|null>(null);
    const [deleting,setDeleting]=useState(false);
    let identity:{id?:number;role?:string;scope?:string;exp?:number}={};
    try{if(token)identity=jwtDecode(token);}catch{}
    const canDelete=(owner:number)=>Boolean(token&&identity.id&&(!identity.exp||identity.exp*1000>Date.now())&&((identity.role==="admin"&&identity.scope!=="platform-guest")||Number(owner)===Number(identity.id)));
    const deletePublication=async()=>{
        if(!deleteTarget||deleting||!token)return;
        const target=deleteTarget;setDeleting(true);
        try{
            const path=target.kind==="answer"?"/forums/"+forumId+"/answers/"+target.answerId:"/answers/"+target.answerId+"/comments/"+target.commentId;
            const response=await fetch(apiUrl(path),{method:"DELETE",headers:{Authorization:"Bearer "+token}});
            const data=await response.json().catch(()=>null);
            if(!response.ok)throw Error(data?.message||"Не удалось удалить публикацию.");
            setAnswers(old=>target.kind==="answer"?old.filter(item=>item.id!==target.answerId):old.map(item=>item.id===target.answerId?{...item,comments:(item.comments||[]).filter(comment=>comment.id!==target.commentId)}:item));
            setDeleteTarget(null);toast({title:target.kind==="answer"?"Ответ удалён":"Комментарий удалён"});
        }catch(e){toast({title:"Ошибка",description:e instanceof Error?e.message:"Не удалось удалить публикацию.",variant:"destructive"});}
        finally{setDeleting(false);}
    };
    const isQuestionSolved = question?.status === "\u0440\u0435\u0448\u0451\u043d";

    const renderTextWithCode = (text = "", source = "forum-answer") => {
        const codeBlocks = extractCodeBlocks(text);
        const plainText = textWithoutCodeBlocks(text);

        return (
            <div className="space-y-4">
                {plainText && <p className="whitespace-pre-wrap">{plainText}</p>}
                {codeBlocks.map((block) => (
                    <CodeSnippet
                        key={`${source}-${block.index}`}
                        code={block.code}
                        language={block.language}
                        source={`${source}-${block.index}`}
                    />
                ))}
            </div>
        );
    };

    const fetchAnswers = async () => {
        try {
            // Fetch question details
            const questionRes = await fetch(`http://localhost:5000/forums/${forumId}`);
            if (!questionRes.ok) throw new Error('Failed to fetch question');
            const questionData = await questionRes.json();
            setQuestion(questionData);

            // Fetch answers
            const answersRes = await fetch(`http://localhost:5000/forums/${forumId}/answers`);
            if (!answersRes.ok) throw new Error('Failed to fetch answers');
            const answersData = await answersRes.json();

            // Fetch comments for each answer
            const answersWithComments = await Promise.all(
                answersData.map(async (answer: Answer) => {
                    const commentsRes = await fetch(`http://localhost:5000/answers/${answer.id}/comments`);
                    if (!commentsRes.ok) throw new Error('Failed to fetch comments');
                    const comments = await commentsRes.json();
                    return { ...answer, comments };
                })
            );

            setAnswers(answersWithComments);
        } catch (error) {
            toast({
                title: "Ошибка",
                description: error.message,
                variant: "destructive"
            });
        }
    };

    const addAnswer = async () => {
        if(publishing)return;
        if (!newAnswer.trim()) {
            toast({
                title: "Ошибка",
                description: "Ответ не может быть пустым",
                variant: "destructive"
            });
            return;
        }

        if (!token) {
            toast({
                title: "Ошибка",
                description: "Для публикации необходимо войти в аккаунт",
                variant: "destructive"
            });
            return;
        }

        setPublishing(true);
        try {
            const response = await fetch(`http://localhost:5000/forums/${forumId}/answers`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({
                    answer: newAnswer,
                }),
            });

            if (!response.ok) { const data=await response.json().catch(()=>null); throw new Error(data?.message || (response.status===401?"Сессия истекла. Войдите снова.":response.status===429?"Лимит публикаций достигнут. Попробуйте позже.": "Не удалось выполнить запрос ("+response.status+")")); }

            const newAnswerFromDB = await response.json();
            setAnswers(prev => [...prev, {
                ...newAnswerFromDB,
                comments: []
            }]);
            setNewAnswer('');
            setShowAddAnswerModal(false);
            toast({
                title: "Успешно",
                description: "Ответ был успешно добавлен",
            });
        } catch (error) {
            toast({
                title: "Ошибка",
                description: error.message || "Не удалось добавить ответ",
                variant: "destructive"
            });
        } finally {setPublishing(false);}
    };

    const addComment = async () => {
        if(publishing)return;
        if (!newComment.text.trim() || !newComment.answerId) {
            toast({
                title: "Ошибка",
                description: "Комментарий не может быть пустым",
                variant: "destructive"
            });
            return;
        }

        if (!token) {
            toast({
                title: "Ошибка",
                description: "Для публикации необходимо войти в аккаунт",
                variant: "destructive"
            });
            return;
        }

        setPublishing(true);
        try {
            const response = await fetch(`http://localhost:5000/answers/${newComment.answerId}/comments`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({
                    comment: newComment.text,
                }),
            });

            if (!response.ok) { const data=await response.json().catch(()=>null); throw new Error(data?.message || (response.status===401?"Сессия истекла. Войдите снова.":response.status===429?"Лимит публикаций достигнут. Попробуйте позже.": "Не удалось выполнить запрос ("+response.status+")")); }

            const newCommentFromDB = await response.json();

            setAnswers(prev => prev.map(answer => {
                if (answer.id === newComment.answerId) {
                    return {
                        ...answer,
                        comments: [...(answer.comments || []), newCommentFromDB]
                    };
                }
                return answer;
            }));

            setNewComment({ text: '', answerId: null });
            setShowAddCommentModal(false);
            toast({
                title: "Успешно",
                description: "Комментарий добавлен",
            });
        } catch (error) {
            toast({
                title: "Ошибка",
                description: error.message || "Не удалось добавить комментарий",
                variant: "destructive"
            });
        } finally {setPublishing(false);}
    };

    const formatDateTime = (dateString: string) => {
        const date = new Date(dateString);
        return date.toLocaleString('ru-RU', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    useEffect(() => {
        fetchAnswers();
    }, [forumId]);

    return (
        <div className="min-h-full bg-gray-50 p-0 dark:bg-gray-900 sm:p-2 lg:p-4">
            <div className="max-w-3xl mx-auto space-y-6">
                <div className="flex items-center gap-4">
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => navigate(-1)}
                    >
                        <ChevronLeft className="w-5 h-5" />
                    </Button>
                    <div>
                        <h1 className="text-2xl font-bold flex items-center gap-2">
                            <MessageSquare className="w-6 h-6" />
                            Ответы
                        </h1>
                        {question && (
                            <p className="text-gray-600 dark:text-gray-400">
                                Вопрос: "{question.title}"
                            </p>
                        )}
                    </div>
                </div>

                <div className="space-y-3">
                    {answers.length > 0 ? (
                        answers.map((answer, index) => (
                            <motion.div
                                key={answer.id}
                                initial={{ opacity: 0, y: 20 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ delay: index * 0.1 }}
                            >
                                <Card className="rounded-xl border-border/80 bg-card shadow-none">
                                    <CardHeader className="p-3 pb-2 sm:p-4 sm:pb-2">
                                        <div className="flex items-center gap-3">
                                            <Avatar className="w-8 h-8">
                                                <AvatarFallback>
                                                    {answer.user?.charAt(0) || 'A'}
                                                </AvatarFallback>
                                            </Avatar>
                                            <div className="flex-1">
                                                <div className="flex justify-between items-start">
                                                    <p className="font-medium">{answer.user}</p>
                                                    <Badge variant="outline" className="text-xs">
                                                        {formatDateTime(answer.created_at)}
                                                    </Badge>
                                                    {canDelete(answer.user_id)&&<Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" title="Удалить ответ" aria-label="Удалить ответ" onClick={()=>setDeleteTarget({kind:"answer",answerId:answer.id})}><Trash2 className="h-4 w-4"/></Button>}
                                                </div>
                                            </div>
                                        </div>
                                    </CardHeader>
                                    <CardContent className="px-3 pb-3 sm:px-4 sm:pb-4">
                                        <div className="mb-4 text-gray-800 dark:text-gray-200">
                                            {renderTextWithCode(answer.answer, `forum-answer-${answer.id}`)}
                                        </div>

                                        {/* Комментарии к ответу */}
                                        {answer.comments && answer.comments.length > 0 && (
                                            <div className="mt-4 border-t pt-4 space-y-4">
                                                <h3 className="text-sm font-medium text-gray-500 dark:text-gray-400 flex items-center gap-2">
                                                    <Reply className="w-4 h-4" />
                                                    Комментарии ({answer.comments.length})
                                                </h3>
                                                <div className="space-y-3 pl-4 border-l-2 border-gray-200 dark:border-gray-700">
                                                    {answer.comments.map(comment => (
                                                        <div key={comment.id} className="group relative hover:bg-muted/50 p-2 rounded-lg transition-colors">
                                                            <div className="flex items-start gap-2">
                                                                <Avatar className="w-6 h-6 mt-1">
                                                                    <AvatarFallback>
                                                                        {comment.user?.charAt(0) || 'C'}
                                                                    </AvatarFallback>
                                                                </Avatar>
                                                                <div className="flex-1">
                                                                    <div className="flex items-center gap-2">
                                                                        <p className="text-sm font-medium">{comment.user}</p>
                                                                        <span className="text-xs text-gray-500 dark:text-gray-400">
                                                                            {formatDateTime(comment.created_at)}
                                                                        </span>
                                                                        {canDelete(comment.user_id)&&<Button type="button" size="icon" variant="ghost" className="ml-auto h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive" title="Удалить комментарий" aria-label="Удалить комментарий" onClick={()=>setDeleteTarget({kind:"comment",answerId:answer.id,commentId:comment.id})}><Trash2 className="h-3.5 w-3.5"/></Button>}
                                                                    </div>
                                                                    <div className="mt-1 text-sm text-gray-700 dark:text-gray-300">
                                                                        {renderTextWithCode(comment.comment, `forum-comment-${comment.id}`)}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            className="mt-3 gap-1 text-sm"
                                            onClick={() => {
                                                setNewComment({ text: '', answerId: answer.id });
                                                setShowAddCommentModal(true);
                                            }}
                                        >
                                            <Reply className="w-4 h-4" />
                                            Добавить комментарий
                                        </Button>
                                    </CardContent>
                                </Card>
                            </motion.div>
                        ))
                    ) : (
                        <Card className="text-center p-8">
                            <div className="text-gray-500 dark:text-gray-400">
                                <MessageSquare className="mx-auto h-10 w-10 mb-4" />
                                <p className="text-lg">Пока нет ответов</p>
                                <p className="text-sm">Будьте первым, кто ответит на этот вопрос!</p>
                            </div>
                        </Card>
                    )}
                </div>

                {!isQuestionSolved ? (
                    <Button
                        className="w-full gap-2"
                        onClick={() => setShowAddAnswerModal(true)}
                    >
                        <Send className="w-4 h-4" />
                        {t("addAnswer")}
                    </Button>
                ) : (
                    <Card className="p-4 text-center text-sm text-muted-foreground">
                        {t("solvedQuestionNoAnswers")}
                    </Card>
                )}

                {/* Модальное окно для добавления ответа */}
                <Dialog open={!!deleteTarget} onOpenChange={open=>{if(!open&&!deleting)setDeleteTarget(null);}}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{deleteTarget?.kind==="answer"?"Удалить ответ?":"Удалить комментарий?"}</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">{deleteTarget?.kind==="answer"?"Ответ и все комментарии к нему будут удалены без возможности восстановления.":"Комментарий будет удалён. Ответ и остальные комментарии сохранятся."}</p><div className="flex justify-end gap-2"><Button variant="outline" disabled={deleting} onClick={()=>setDeleteTarget(null)}>Отмена</Button><Button variant="destructive" disabled={deleting} onClick={()=>void deletePublication()}>{deleting?"Удаление…":"Удалить"}</Button></div></DialogContent></Dialog>
                <Dialog open={showAddAnswerModal} onOpenChange={setShowAddAnswerModal}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>Ваш ответ</DialogTitle>
                        </DialogHeader>
                        <Textarea
                            value={newAnswer}
                            onChange={(e) => setNewAnswer(e.target.value)}
                            placeholder="Напишите ваш ответ здесь..."
                            rows={8}
                            className="min-h-[200px] text-base"
                        />
                        <div className="flex justify-end gap-2">
                            <Button
                                variant="outline"
                                onClick={() => setShowAddAnswerModal(false)}
                            >
                                Отмена
                            </Button>
                            <Button disabled={publishing||!newAnswer.trim()} onClick={addAnswer}>Опубликовать ответ</Button>
                        </div>
                    </DialogContent>
                </Dialog>

                {/* Модальное окно для добавления комментария */}
                <Dialog open={showAddCommentModal} onOpenChange={setShowAddCommentModal}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>Добавить комментарий</DialogTitle>
                        </DialogHeader>
                        <Textarea
                            value={newComment.text}
                            onChange={(e) => setNewComment({ ...newComment, text: e.target.value })}
                            placeholder="Напишите ваш комментарий здесь..."
                            rows={4}
                            className="min-h-[100px] text-base"
                        />
                        <div className="flex justify-end gap-2">
                            <Button
                                variant="outline"
                                onClick={() => setShowAddCommentModal(false)}
                            >
                                Отмена
                            </Button>
                            <Button disabled={publishing||!newComment.text.trim()} onClick={addComment}>Опубликовать комментарий</Button>
                        </div>
                    </DialogContent>
                </Dialog>
            </div>
        </div>
    );
};

export default Answers;
