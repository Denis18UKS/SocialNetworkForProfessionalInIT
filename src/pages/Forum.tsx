import {confirmDialog,promptDialog,alertDialog} from "@/lib/dialogs";
// GITUS_SOCIAL_DIALOGS_V1
// GITUS_COMMUNITY_UI_V1
import React, { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { useNavigate, useParams } from "react-router-dom";
import { MessageSquare, Plus, Check, ChevronLeft, Trash2 } from "lucide-react";
import { useAuth } from "@/pages/AuthContext";
import { motion } from "framer-motion";
import CodeSnippet, { extractCodeBlocks, textWithoutCodeBlocks } from "@/components/CodeSnippet";

interface Question {
    id: number;
    title: string;
    description: string;
    status: string;
    created_at: string;
    user: string;
    user_id: number;
}

const Forum = () => {
    const [questions, setQuestions] = useState<Question[]>([]);
    const [showAddQuestionModal, setShowAddQuestionModal] = useState(false);
    const [selectedQuestion, setSelectedQuestion] = useState<Question | null>(null);
    const [newQuestion, setNewQuestion] = useState({ title: '', description: '' });
    const { toast } = useToast();
    const { isAuthenticated } = useAuth();
    const token = localStorage.getItem('token');
    const navigate = useNavigate();

    const getUserFromToken = () => {
        if (!token) return null;
        try {
            const base64Url = token.split('.')[1];
            const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
            const jsonPayload = decodeURIComponent(
                atob(base64).split('').map(c =>
                    '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)
                ).join('')
            );
            return JSON.parse(jsonPayload);
        } catch (error) {
            console.error('Error decoding token:', error);
            return null;
        }
    };

    const currentUser = getUserFromToken();
    const renderTextWithCode = (text = "", source = "forum") => {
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

    const canResolveQuestion = (question: Question) =>
        question.status !== 'решён' &&
        isAuthenticated &&
        currentUser && currentUser.role !== 'guest' &&
        (currentUser.role === 'admin' || Number(currentUser.id) === Number(question.user_id));

    const canDeleteQuestion = () => isAuthenticated && currentUser?.role === 'admin';

    const fetchQuestions = async () => {
        try {
            const response = await fetch('http://localhost:5000/forums');
            if (!response.ok) { const data=await response.json().catch(()=>null); throw new Error(data?.message || (response.status===401?"Сессия истекла. Войдите снова.":response.status===429?"Лимит публикаций достигнут. Попробуйте позже.": "Не удалось выполнить запрос ("+response.status+")")); }
            const data = await response.json();
            setQuestions(data);
        } catch (error) {
            toast({
                title: "Ошибка",
                description: "Не удалось загрузить вопросы",
                variant: "destructive"
            });
        }
    };

    const addQuestion = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newQuestion.title.trim() || !newQuestion.description.trim()) {
            toast({
                title: "Ошибка",
                description: "Пожалуйста, заполните все поля",
                variant: "destructive"
            });
            return;
        }

        if (!isAuthenticated || !token) {
            toast({
                title: "Ошибка",
                description: "Вы должны быть авторизованы",
                variant: "destructive"
            });
            return;
        }

        try {
            const response = await fetch('http://localhost:5000/forums', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({
                    title: newQuestion.title,
                    description: newQuestion.description,

                }),
            });

            if (!response.ok) { const data=await response.json().catch(()=>null); throw new Error(data?.message || (response.status===401?"Сессия истекла. Войдите снова.":response.status===429?"Лимит публикаций достигнут. Попробуйте позже.": "Не удалось выполнить запрос ("+response.status+")")); }

            const newQuestionFromDB = await response.json();
            setQuestions(prev => [...prev, newQuestionFromDB]);
            setShowAddQuestionModal(false);
            setNewQuestion({ title: '', description: '' });
            toast({
                title: "Успешно",
                description: "Вопрос успешно создан"
            });
        } catch (error) {
            toast({
                title: "Ошибка",
                description: error instanceof Error ? error.message : "Не удалось создать вопрос",
                variant: "destructive"
            });
        }
    };

    const handleCloseQuestion = async (questionId: number) => {
        if (!isAuthenticated || !token) {
            toast({
                title: "Ошибка",
                description: "Вы должны быть авторизованы",
                variant: "destructive"
            });
            return;
        }

        try {
            const response = await fetch(`http://localhost:5000/forums/${questionId}/status`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({ status: 'решён' }),
            });

            if (!response.ok) { const data=await response.json().catch(()=>null); throw new Error(data?.message || (response.status===401?"Сессия истекла. Войдите снова.":response.status===429?"Лимит публикаций достигнут. Попробуйте позже.": "Не удалось выполнить запрос ("+response.status+")")); }

            setQuestions(prev =>
                prev.map(q =>
                    q.id === questionId ? { ...q, status: 'решён' } : q
                )
            );
            toast({
                title: "Успешно",
                description: "Вопрос помечен как решённый"
            });
        } catch (error) {
            toast({
                title: "Ошибка",
                description: error instanceof Error ? error.message : "Не удалось обновить статус вопроса",
                variant: "destructive"
            });
        }
    };

    const handleDeleteQuestion = async (questionId: number) => {
        if (!token || !canDeleteQuestion()) return;
        if (!await confirmDialog("Вы уверены, что хотите удалить этот вопрос?")) return;

        try {
            const response = await fetch(`http://localhost:5000/forums/${questionId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` },
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => null);
                throw new Error(errorData?.message || "Не удалось удалить вопрос");
            }

            setQuestions(prev => prev.filter(q => q.id !== questionId));
            if (selectedQuestion?.id === questionId) setSelectedQuestion(null);
            toast({ title: "Вопрос удален", description: "Вопрос и ответы к нему удалены" });
        } catch (error) {
            toast({
                title: "Ошибка",
                description: error instanceof Error ? error.message : "Не удалось удалить вопрос",
                variant: "destructive",
            });
        }
    };

    useEffect(() => {
        fetchQuestions();
    }, []);

    return (
        <div className="min-h-full bg-gray-50 p-0 dark:bg-gray-900 sm:p-2 lg:p-4">
            <div className="max-w-6xl mx-auto space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Button
                        variant="ghost"
                        onClick={() => navigate(-1)}
                        className="gap-1"
                    >
                        <ChevronLeft className="w-4 h-4" />
                        Назад
                    </Button>
                    <h1 className="text-3xl font-bold flex items-center gap-2">
                        <MessageSquare className="w-8 h-8" />
                        Форум
                    </h1>
                    <Button
                        onClick={() => setShowAddQuestionModal(true)}
                        className="gap-1"
                    >
                        <Plus className="w-4 h-4" />
                        Новый вопрос
                    </Button>
                </div>

                <div className="space-y-2.5">
{questions.length===0&&<div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Пока нет вопросов. Создайте первый вопрос.</div>}
{questions.map(q=>(<motion.article key={q.id} initial={{opacity:0,y:6}} animate={{opacity:1,y:0}} className="min-w-0 rounded-xl border border-border/80 bg-card transition-colors hover:border-primary/30">
<div className="flex items-start gap-3 p-3 sm:p-4"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40 text-muted-foreground"><MessageSquare className="h-[18px] w-[18px]"/></div>
<div className="min-w-0 flex-1"><div className="flex flex-wrap items-start gap-x-3 gap-y-1"><button type="button" onClick={()=>setSelectedQuestion(q)} className="min-w-0 flex-1 break-words text-left text-base font-semibold text-foreground hover:text-primary hover:underline">{q.title}</button><Badge variant="outline" className={q.status==="решён"?"shrink-0 border-emerald-500/30 text-emerald-500":"shrink-0 border-primary/30 text-primary"}>{q.status==="решён"?"Решён":"Открыт"}</Badge></div>
<p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{textWithoutCodeBlocks(q.description)||q.description}</p><div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 font-semibold text-primary">{(q.user||"А").charAt(0).toUpperCase()}</span><span className="font-medium text-foreground">{q.user||"Аноним"}</span><span>·</span><time>{new Date(q.created_at).toLocaleDateString("ru-RU")}</time></div></div></div>
<div className="flex flex-wrap items-center gap-1 border-t border-border/60 px-2 py-1.5 sm:px-3"><Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={()=>setSelectedQuestion(q)}>Открыть вопрос</Button><Button size="sm" variant="secondary" className="h-8 gap-1.5 px-2.5 text-xs" onClick={()=>navigate("/forums/"+q.id+"/answers")}><MessageSquare className="h-4 w-4"/>Ответы</Button><div className="ml-auto flex flex-wrap gap-1">
{canResolveQuestion(q)&&<Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs" onClick={()=>handleCloseQuestion(q.id)}><Check className="h-4 w-4"/>Решён</Button>}{canDeleteQuestion()&&<Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-destructive" onClick={()=>handleDeleteQuestion(q.id)}><Trash2 className="h-4 w-4"/>Удалить</Button>}</div></div></motion.article>))}</div>

{/* Модальное окно просмотра вопроса */}
                <Dialog open={!!selectedQuestion} onOpenChange={(open) => !open && setSelectedQuestion(null)}>
                    <DialogContent className="sm:max-w-[800px] max-h-[90vh] overflow-y-auto">
                        <DialogHeader>
                            <DialogTitle className="text-2xl">{selectedQuestion?.title}</DialogTitle>
                            <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 mt-2">
                                <span>Автор: {selectedQuestion?.user || 'Аноним'}</span>
                                <span>•</span>
                                <span>
                                    {selectedQuestion && new Date(selectedQuestion.created_at).toLocaleDateString()}
                                </span>
                                <Badge
                                    variant={selectedQuestion?.status === 'решён' ? 'default' : 'outline'}
                                    className={`ml-2 ${selectedQuestion?.status === 'решён'
                                        ? 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200'
                                        : ''
                                        }`}
                                >
                                    {selectedQuestion?.status}
                                </Badge>
                            </div>
                        </DialogHeader>
                        <div className="prose dark:prose-invert max-w-none">
                            {renderTextWithCode(selectedQuestion?.description || "", `forum-question-${selectedQuestion?.id}`)}
                        </div>
                        <div className="flex gap-2 mt-4">
                            <Button
                                onClick={() => selectedQuestion && navigate(`/forums/${selectedQuestion.id}/answers`)}
                            >
                                Посмотреть ответы
                            </Button>
                            <Button
                                variant="outline"
                                onClick={() => setSelectedQuestion(null)}
                            >
                                Закрыть
                            </Button>
                        </div>
                    </DialogContent>
                </Dialog>

                {/* Модальное окно добавления вопроса */}
                <Dialog open={showAddQuestionModal} onOpenChange={setShowAddQuestionModal}>
                    <DialogContent className="sm:max-w-[600px]">
                        <DialogHeader>
                            <DialogTitle className="text-xl">Новый вопрос</DialogTitle>
                        </DialogHeader>
                        <form onSubmit={addQuestion}>
                            <div className="space-y-4">
                                <div>
                                    <Label>Тема вопроса</Label>
                                    <Input
                                        value={newQuestion.title}
                                        onChange={(e) => setNewQuestion({
                                            ...newQuestion,
                                            title: e.target.value
                                        })}
                                        placeholder="Кратко опишите ваш вопрос"
                                        required
                                    />
                                </div>
                                <div>
                                    <Label>Подробное описание</Label>
                                    <Textarea
                                        value={newQuestion.description}
                                        onChange={(e) => setNewQuestion({
                                            ...newQuestion,
                                            description: e.target.value
                                        })}
                                        rows={5}
                                        placeholder="Укажите как можно больше деталей..."
                                        required
                                    />
                                </div>
                            </div>
                            <div className="flex justify-end gap-2 mt-6">
                                <Button
                                    variant="outline"
                                    type="button"
                                    onClick={() => setShowAddQuestionModal(false)}
                                >
                                    Отмена
                                </Button>
                                <Button type="submit">Опубликовать вопрос</Button>
                            </div>
                        </form>
                    </DialogContent>
                </Dialog>
            </div>
        </div>
    );
};

export default Forum;
