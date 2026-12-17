#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root";exit 1; }
home=/opt/socialbird-language
model="$home/model-small"
test -x "$home/venv/bin/python"
available=$(awk '/MemAvailable:/{print $2}' /proc/meminfo)
[[ "$available" -ge 1600000 ]] || { echo "Need about 1.6 GB available RAM; keeping base model.";exit 1; }
[[ $(df -Pk "$home" | awk 'NR==2{print $4}') -ge 1800000 ]] || { echo "Need 1.8 GB free disk; keeping base model.";exit 1; }
install -d -m 755 "$model"
rm -f "$model/.verified"
"$home/venv/bin/python" - "$model" <<'PY'
import sys
from huggingface_hub import snapshot_download
snapshot_download(repo_id='Systran/faster-whisper-small',local_dir=sys.argv[1],allow_patterns=['config.json','model.bin','tokenizer.json','vocabulary.*','preprocessor_config.json'])
PY
chmod -R a+rX "$model"
sudo -u socialbird "$home/venv/bin/python" - "$model" <<'PY'
import sys,numpy as np
from faster_whisper import WhisperModel
model=WhisperModel(sys.argv[1],device='cpu',compute_type='int8',cpu_threads=2,local_files_only=True)
segments,_=model.transcribe(np.zeros(16000,dtype=np.float32),language='ru',vad_filter=True)
list(segments)
PY
touch "$model/.verified"
chmod 644 "$model/.verified"
echo GITUS_VOICE_SMALL_OK
