#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root";exit 1; }
home=/opt/socialbird-language
model="$home/model"
available=$(awk '/MemAvailable:/{print $2}' /proc/meminfo)
[[ "$available" -ge 700000 ]] || { echo "Insufficient free RAM for local recognition (need about 700 MiB available). No changes made.";exit 1; }
if ! command -v ffmpeg >/dev/null || ! dpkg -s python3-venv >/dev/null 2>&1;then
 apt-get update
 apt-get install -y --no-install-recommends python3-venv ffmpeg
fi
install -d -m 755 "$home"
if [[ ! -x "$home/venv/bin/python" ]];then python3 -m venv "$home/venv";fi
# Repair an interrupted installation instead of returning early on model.bin.
"$home/venv/bin/python" -m pip install --disable-pip-version-check 'faster-whisper==1.1.1' 'requests>=2.32,<3'
"$home/venv/bin/python" -m pip check
if [[ -s "$model/model.bin" && -s "$model/config.json" && -s "$model/tokenizer.json" ]] && compgen -G "$model/vocabulary.*" >/dev/null;then
 echo "Existing Whisper model found; reusing downloaded files."
else
 disk=$(df -Pk /opt | awk 'NR==2{print $4}')
 [[ "$disk" -ge 1500000 ]] || { echo "Need at least 1.5 GB free disk";exit 1; }
 "$home/venv/bin/python" - "$model" <<'PY'
import sys
from huggingface_hub import snapshot_download
snapshot_download(repo_id='Systran/faster-whisper-base',local_dir=sys.argv[1],allow_patterns=['config.json','model.bin','tokenizer.json','vocabulary.*','preprocessor_config.json'])
PY
fi
chmod -R a+rX "$home"
sudo -u socialbird "$home/venv/bin/python" - <<'PY'
import requests
import numpy as np
from faster_whisper import WhisperModel
model=WhisperModel('/opt/socialbird-language/model',device='cpu',compute_type='int8',cpu_threads=2,local_files_only=True)
segments,info=model.transcribe(np.zeros(16000,dtype=np.float32),language='ru',vad_filter=True)
list(segments)
print('GITUS_VOICE_ENGINE_OK')
PY
