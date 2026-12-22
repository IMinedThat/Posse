#!/bin/sh
set -eu
mkdir -p .lab/models
cd .lab/models
case "${1:-small}" in
  small)
    url=https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf
    name=qwen
    bytes=491400032
    digest=74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db ;;
  large)
    url=https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf
    name=qwen-1.5b
    bytes=1117320736
    digest=6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e ;;
  *) exit 2 ;;
esac
exec 7>."$name".lock
flock -n 7 || { echo 'A model download is running.' >&2; exit 1; }
verify() { echo "$digest  $1" | sha256sum -c -; }
if [ -e "$name.gguf" ]; then
  verify "$name.gguf"
else
  [ "${PAI_OFFLINE:-0}" != 1 ] || { echo "Missing $name.gguf" >&2; exit 1; }
  echo "Downloading $name ($bytes bytes). Partial downloads can resume."
  chunks=$(((bytes+16777215)/16777216))
  export url name bytes chunks
  seq 0 $((chunks-1)) | xargs -P 5 -n1 sh -ec '
    a=$(($0 * 16777216)); b=$((a + 16777215))
    if [ "$b" -ge "$bytes" ]; then b=$((bytes-1)); fi
    size=$((b-a+1))
    file=$(printf "%s.part%02d" "$name" "$0")
    if [ -f "$file" ] && [ "$(wc -c <"$file")" -eq "$size" ]; then
      echo "$name chunk $(($0+1))/$chunks cached"
      exit 0
    fi
    if status=$(curl -q -fsSL --retry 4 --connect-timeout 20 --speed-limit 1024 --speed-time 90 \
      --range "$a-$b" --max-filesize "$size" --write-out "%{http_code}" "$url" -o "$file.tmp") &&
      [ "$status" = 206 ] && [ "$(wc -c <"$file.tmp")" -eq "$size" ]; then
      mv "$file.tmp" "$file"
      echo "$name chunk $(($0+1))/$chunks downloaded"
    else
      rm -f "$file.tmp"
      echo "Could not download $name chunk $(($0+1))/$chunks. Check range support and retry." >&2
      exit 1
    fi
  '
  cat "$name".part?? > "$name.gguf.tmp"
  verify "$name.gguf.tmp" || { rm -f "$name".part?? "$name.gguf.tmp"; exit 1; }
  mv "$name.gguf.tmp" "$name.gguf"
  rm "$name".part??
fi
chmod 644 "$name.gguf"
