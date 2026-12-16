#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root";exit 1; }
home=/opt/socialbird-language
model="$home/model"
if [[ -s "$model/model.bin" && -x "$home/venv/bin/python" ]];then
 sudo -u socialbird "$home/venv/bin/python" -c 'import faster_whisper; print("Voice engine already installed")'
 exit 0
fi
available=$(awk '/MemAvailable:/{print $2}' /proc/meminfo)
[[ "$available" -ge 700000 ]] || { echo "Insufficient free RAM for local recognition (need about 700 MiB available). No changes made.";exit 1; }
disk=$(df -Pk /opt | awk 'NR==2{print $4}')
[[ "$disk" -ge 1500000 ]] || { echo "Need at least 1.5 GB free disk";exit 1; }
if ! command -v ffmpeg >/dev/null || ! python3 -m venv --help >/dev/null 2>&1 || ! dpkg -s python3-venv >/dev/null 2>&1;then
 apt-get update
 apt-get install -y --no-install-recommends python3-venv ffmpeg
fi
install -d -m 755 "$home"
python3 -m venv "$home/venv"
"$home/venv/bin/pip" install --disable-pip-version-check 'faster-whisper==1.1.1'
"$home/venv/bin/python" - "$model" <<'PY'
import sys
from huggingface_hub import snapshot_download
snapshot_download(repo_id='Systran/faster-whisper-base',local_dir=sys.argv[1],allow_patterns=['config.json','model.bin','tokenizer.json','vocabulary.*','preprocessor_config.json'])
PY
chmod -R a+rX "$home"
sudo -u socialbird "$home/venv/bin/python" - <<'PY'
from faster_whisper import WhisperModel
WhisperModel('/opt/socialbird-language/model',device='cpu',compute_type='int8',cpu_threads=2,local_files_only=True)
print('GITUS_VOICE_ENGINE_OK')
PY
