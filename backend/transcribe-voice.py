import json, os, sys, tempfile, subprocess, wave
from faster_whisper import WhisperModel

source=sys.argv[1]
with open(source,'rb') as f:
    magic=f.read(32)
if magic.startswith(b'RIFF') and magic[8:12]==b'WAVE':
    fmt='wav'
elif magic.startswith(b'\x1a\x45\xdf\xa3'):
    fmt='matroska'
elif magic.startswith(b'OggS'):
    fmt='ogg'
elif magic[4:8]==b'ftyp':
    fmt='mov'
elif magic.startswith(b'ID3') or (magic[0]==255 and magic[1]&224==224):
    fmt='mp3'
else:
    raise ValueError('unsupported audio container')
with tempfile.TemporaryDirectory(prefix='sb-voice-') as tmp:
    wav=os.path.join(tmp,'audio.wav')
    # Decode the real container, including legacy WebM bytes labelled .wav.
    with open(source,'rb') as f:
        subprocess.run(['ffmpeg','-nostdin','-v','error','-protocol_whitelist','pipe','-f',fmt,'-i','pipe:0','-map','0:a:0','-t','181','-ac','1','-ar','16000','-c:a','pcm_s16le','-y',wav],stdin=f,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=35,check=True)
    with wave.open(wav,'rb') as f:
        if f.getnframes()/f.getframerate()>180.05:
            sys.exit('VOICE_TOO_LONG')
    model=WhisperModel('/opt/socialbird-language/model',device='cpu',compute_type='int8',cpu_threads=2,local_files_only=True)
    segments,info=model.transcribe(wav,beam_size=3,vad_filter=True,condition_on_previous_text=False)
    text=' '.join(s.text.strip() for s in segments).strip()
    print(json.dumps({'text':text,'language':info.language},ensure_ascii=False))
