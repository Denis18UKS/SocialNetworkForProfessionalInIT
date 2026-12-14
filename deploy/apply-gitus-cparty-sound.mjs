import fs from 'node:fs';
function patchAudio(s){
 if(s.includes("GITUS_CPARTY_SOUND_V3"))return s;
 const req=(a,b)=>{if(!s.includes(a))throw Error("C-Party sound anchor missing: "+a);s=s.replace(a,b);};
 req('return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;','return Number.isFinite(value) && value > 0.001 ? Math.min(1, value) : 1;');
 req('  const [playerVolume, setPlayerVolume] = useState(initialVolumeRef.current);',`  const [playerVolume, setPlayerVolume] = useState(initialVolumeRef.current);
  // GITUS_CPARTY_SOUND_V3: actual video audio is primary; separate Android audio only by user choice.
  const volumeRef = useRef(initialVolumeRef.current);
  const [separateAudio, setSeparateAudio] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [mediaAudioError, setMediaAudioError] = useState(false);`);
 req('Boolean(room?.is_owner && nativeAndroidRef.current)','Boolean(room?.is_owner && nativeAndroidRef.current && separateAudio)');
 req('    try { localStorage.setItem(CPARTY_VOLUME_KEY, String(value)); } catch {}','    if (value > 0.001) { try { localStorage.setItem(CPARTY_VOLUME_KEY, String(value)); } catch {} }');
 req('      video.volume = normalized;','      video.defaultMuted = false;\n      video.volume = normalized;');
 req('      video.defaultMuted = useDedicatedOwnerAudio;','');
 req('    persistVolume(normalized);\n    if (normalized > 0.001)', '    volumeRef.current = normalized;\n    persistVolume(normalized);\n    if (normalized > 0.001)');
 req('  }, [playerVolume, useDedicatedOwnerAudio]);','  }, [playerVolume, useDedicatedOwnerAudio, room?.id, streamUrl]);');
 req('    const audio = syncOwnerAudio();\n    if (!audio) return;', '    const audio = syncOwnerAudio();\n    if (!audio) return;');
 req('    const video = videoRef.current;\n    if (video && !useDedicatedOwnerAudio) {\n      video.volume = playerVolume;\n      video.muted = playerVolume <= 0.001;\n    }',`    setPlayBlocked(false);
    const video = videoRef.current;
    if (video && !useDedicatedOwnerAudio) {
      video.defaultMuted = false;
      video.volume = volumeRef.current;
      video.muted = volumeRef.current <= 0.001;
    }`);
 req('    if (Math.abs(normalized - playerVolume) < 0.005) return;','    if (video.readyState < 1 || Math.abs(normalized - volumeRef.current) < 0.005) return;\n    volumeRef.current = normalized;');
 req('    // Apply immediately so PC volume changes while the thumb is moving, without waiting for React render.','    volumeRef.current = normalized;\n    // Apply immediately so PC volume changes while the thumb is moving, without waiting for React render.');
 req('  const toggleMute = () => {',`  const restoreFilmAudio = async () => {
    const video = videoRef.current;
    if (!video) return;
    const value = volumeRef.current > 0.001 ? volumeRef.current : lastAudibleVolumeRef.current || 1;
    changeVolume(value);
    if (useDedicatedOwnerAudio) {
      await enableOwnerAudio();
      return;
    }
    video.defaultMuted = false;
    video.muted = false;
    video.volume = value;
    if (room?.is_owner || room?.playback_state === "playing") {
      try { await video.play(); setPlayBlocked(false); }
      catch { setPlayBlocked(true); }
    }
  };

  const toggleMute = () => {`);
 // Existing participant sync may differ in deployed playlist patch; preserve all other logic.
 s=s.replaceAll('await video.play().catch(() => undefined)','await video.play().then(() => setPlayBlocked(false)).catch(() => setPlayBlocked(true))');
 req('                onVolumeChange={handleNativeVideoVolume}',`                onLoadedMetadata={() => { applyVolumeToMedia(volumeRef.current); setMediaAudioError(false); }}
                onCanPlay={() => applyVolumeToMedia(volumeRef.current)}
                onError={() => setMediaAudioError(true)}
                onVolumeChange={handleNativeVideoVolume}`);
 req('              {useDedicatedOwnerAudio && ownerAudioMuted && playerVolume > 0.001 && (',`              {(playBlocked || mediaAudioError) && (
                <button type="button" onClick={() => void restoreFilmAudio()} className="absolute left-3 top-12 rounded-lg bg-black/80 px-3 py-2 text-sm text-white">Запустить видео со звуком</button>
              )}
              {useDedicatedOwnerAudio && ownerAudioMuted && playerVolume > 0.001 && (`);
 req('              <div className="flex min-w-[250px] items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-white"',`              <button type="button" onClick={() => void restoreFilmAudio()} className="rounded-lg bg-white/10 px-3 py-2 text-white">Восстановить звук</button>
              {room.is_owner && nativeAndroidRef.current && <button type="button" onClick={() => { ownerAudioRef.current?.pause(); setSeparateAudio(v => !v); }} className="rounded-lg bg-white/10 px-3 py-2 text-white">{separateAudio ? "Обычный звук" : "Резервный звук"}</button>}
              <div className="flex min-w-[250px] items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-white"`);
 return s;
}
const p='src/pages/CinemaPartyRoom.tsx';fs.writeFileSync(p,patchAudio(fs.readFileSync(p,'utf8')));
console.log('GITUS_CPARTY_SOUND_V3 applied');
