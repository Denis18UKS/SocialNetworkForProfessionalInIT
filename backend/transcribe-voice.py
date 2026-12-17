import json, os, sys, tempfile, subprocess, wave, shutil
import numpy as np
from faster_whisper import WhisperModel

source=sys.argv[1]
model_path=sys.argv[2] if len(sys.argv)>2 else '/opt/socialbird-language/model'
stage='decode'
try:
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
    elif magic.startswith(b'ID3') or (len(magic)>1 and magic[0]==255 and magic[1]&224==224):
        fmt='mp3'
    else:
        raise ValueError('unsupported audio container')
    with tempfile.TemporaryDirectory(prefix='sb-voice-') as tmp:
        # Use a seekable local copy, necessary for some MP4/WebM containers.
        local=os.path.join(tmp,'input.audio')
        shutil.copyfile(source,local)
        command=['ffmpeg','-nostdin','-v','error','-protocol_whitelist','file','-f',fmt,'-i',local,'-map','0:a:0','-t','181','-ac','1','-ar','16000','-f','f32le','pipe:1']
        decoded=subprocess.run(command,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=45,check=False)
        if decoded.returncode:
            raise RuntimeError('ffmpeg exit '+str(decoded.returncode)+': '+decoded.stderr.decode('utf-8','replace')[-1000:])
        audio=np.frombuffer(decoded.stdout,dtype='<f4').copy()
        if audio.size>180.05*16000:
            sys.exit('VOICE_TOO_LONG')
        if audio.size==0:
            raise ValueError('audio track empty')
        # Conservative peak gain for quiet recordings; preserve silence.
        peak=float(np.max(np.abs(audio)))
        if 0.0005<peak<0.15:
            audio=np.clip(audio*min(6.0,0.65/peak),-1,1)
        stage='model-load'
        model=WhisperModel(model_path,device='cpu',compute_type='int8',cpu_threads=2,local_files_only=True)
        stage='recognition'
        segments,info=model.transcribe(audio,beam_size=5,vad_filter=True,vad_parameters={'min_silence_duration_ms':350,'speech_pad_ms':250},condition_on_previous_text=False,temperature=0.0)
        text=' '.join(s.text.strip() for s in segments).strip()
        print(json.dumps({'text':text,'language':info.language},ensure_ascii=False))
except Exception as error:
    print('SB_VOICE_STAGE='+stage+' '+type(error).__name__+': '+str(error)[:1500],file=sys.stderr)
    sys.exit(1)
