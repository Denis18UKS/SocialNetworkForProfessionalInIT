import { useEffect, useRef, useState } from "react";
import { Download, FileText, Loader2, Pause, Play } from "lucide-react";

type VoiceMessageBubbleProps = {
  src: string;
  filename?: string;
  transcript?: string;
  revealed: boolean;
  onToggleTranscript: () => void;
  onMissingTranscript: () => void;
  transcribing?: boolean;
  transcriptError?: string;
};

// Decorative waveform, with position tracking; not a measured amplitude plot.
const waveform = [10,18,12,24,15,30,14,22,34,18,27,13,20,32,16,26,12,22,30,18,24,13,20,28,12,25,18,30,14,24,10,19,12,8];
const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  return Math.floor(seconds / 60) + ":" + Math.floor(seconds % 60).toString().padStart(2, "0");
};
const control = "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-current transition hover:bg-black/10 dark:hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60";

const VoiceMessageBubble = ({src,filename,transcript,revealed,onToggleTranscript,onMissingTranscript,transcribing=false,transcriptError}: VoiceMessageBubbleProps) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying,setIsPlaying]=useState(false);
  const [currentTime,setCurrentTime]=useState(0);
  const [duration,setDuration]=useState(0);
  const [playbackError,setPlaybackError]=useState("");

  useEffect(()=>{
    const audio=audioRef.current;
    if(!audio)return;
    const time=()=>setCurrentTime(Number.isFinite(audio.currentTime)?audio.currentTime:0);
    const meta=()=>setDuration(Number.isFinite(audio.duration)&&audio.duration>0?audio.duration:0);
    const pause=()=>setIsPlaying(false);
    const play=()=>{setIsPlaying(true);setPlaybackError("");};
    const error=()=>{setIsPlaying(false);setPlaybackError("Не удалось воспроизвести аудио в этом браузере.");};
    setIsPlaying(false);setCurrentTime(0);setDuration(0);setPlaybackError("");
    const handlers: [string,EventListener][]=[["timeupdate",time],["loadedmetadata",meta],["durationchange",meta],["ended",pause],["pause",pause],["play",play],["error",error]];
    for(const [event,handler] of handlers)audio.addEventListener(event,handler);
    meta();time();
    return()=>{for(const [event,handler] of handlers)audio.removeEventListener(event,handler);audio.pause();};
  },[src]);

  const togglePlay=async()=>{
    const audio=audioRef.current;if(!audio)return;
    if(!audio.paused){audio.pause();return;}
    try{if(audio.ended)audio.currentTime=0;await audio.play();setIsPlaying(!audio.paused);setPlaybackError("");}
    catch{setIsPlaying(false);setPlaybackError("Не удалось воспроизвести аудио. Попробуйте ещё раз или скачайте файл.");}
  };
  const seek=(value:number)=>{
    const audio=audioRef.current;
    if(!audio||!duration||!Number.isFinite(value))return;
    try{audio.currentTime=Math.max(0,Math.min(duration,value));setCurrentTime(audio.currentTime);}catch{/* Browser may not expose seekable ranges yet. */}
  };
  const progress=duration?Math.max(0,Math.min(1,currentTime/duration)):0;
  const transcriptLabel=transcribing?"Распознаём голосовое сообщение":revealed?"Скрыть расшифровку":transcript?"Показать расшифровку":"Расшифровать как текст";

  return (
    <div data-voice-message="compact" className="w-[284px] max-w-full min-w-0 text-current">
      <audio ref={audioRef} src={src} preload="metadata" className="hidden"/>
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" onClick={()=>void togglePlay()} aria-label={isPlaying?"Пауза":"Воспроизвести"} title={isPlaying?"Пауза":"Воспроизвести"} className={control+" h-10 w-10 bg-black/10 dark:bg-white/10"}>
          {isPlaying?<Pause className="h-5 w-5 fill-current"/>:<Play className="ml-0.5 h-5 w-5 fill-current"/>}
        </button>
        <div className="min-w-0 flex-1 px-1">
          <div className="relative flex h-7 items-center rounded-sm focus-within:outline focus-within:outline-1">
            <svg viewBox="0 0 170 36" preserveAspectRatio="none" className="block h-6 w-full overflow-visible" aria-hidden="true">
              {waveform.map((height,index)=><rect key={index} x={index*5+1} y={(36-height)/2} width={3} height={height} rx={1.5} fill="currentColor" opacity={index/waveform.length<progress?1:0.35}/>)}
            </svg>
            {duration>0&&<input type="range" min={0} max={duration} step={0.1} value={Math.min(duration,currentTime)} onChange={event=>seek(Number(event.currentTarget.value))} aria-label="Позиция воспроизведения" aria-valuetext={formatTime(currentTime)+" из "+formatTime(duration)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"/>}
          </div>
          <div className="flex justify-between gap-1 text-[11px] leading-none tabular-nums opacity-80"><span>{formatTime(currentTime)}</span><span>{duration?formatTime(duration):"–:––"}</span></div>
        </div>
        <button type="button" className={control+(revealed?" bg-black/10 dark:bg-white/10":"")} aria-label={transcriptLabel} title={transcriptLabel} aria-expanded={revealed} disabled={transcribing} onClick={()=>transcript?onToggleTranscript():onMissingTranscript()}>
          {transcribing?<Loader2 className="h-4 w-4 animate-spin"/>:<FileText className="h-4 w-4"/>}
        </button>
        <a className={control} href={src} download={filename||"voice-message"} target="_blank" rel="noopener noreferrer" aria-label="Скачать аудио" title="Скачать аудио"><Download className="h-4 w-4"/></a>
      </div>
      {transcribing&&<p role="status" className="mt-1 text-xs opacity-80">Распознаём голосовое сообщение…</p>}
      {playbackError&&<p role="alert" className="mt-1 text-xs">{playbackError}</p>}
      {transcriptError&&<p role="alert" className="mt-1 text-xs">{transcriptError} <button type="button" className="underline" onClick={onMissingTranscript}>Повторить</button></p>}
      {revealed&&transcript&&<div className="mt-2 border-t border-black/15 dark:border-white/20 pt-2 text-sm leading-relaxed whitespace-pre-wrap break-words">{transcript}</div>}
    </div>
  );
};
export default VoiceMessageBubble;
