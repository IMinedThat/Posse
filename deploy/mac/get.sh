#!/bin/bash
# Installs Posse from its GitHub release, or updates it.
#   curl -fsSL https://raw.githubusercontent.com/IMinedThat/Posse/main/deploy/mac/get.sh | bash
set -euo pipefail
main() {
  local from=${POSSE_FROM:-https://github.com/IMinedThat/Posse/releases/download/v0.1.0-beta.5}
  local into=${POSSE_INTO:-/Applications}
  say() { printf '%s\n' "$1"; }
  stop() { say "$1" >&2; exit 1; }
  [[ "$(uname -s)" = Darwin && "$(uname -m)" = arm64 ]] || stop 'Posse needs a Mac with an Apple chip.'
  [[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 15 ]] || stop 'Posse needs macOS 15 or newer.'
  [[ -w "$into" ]] || stop "You can't add apps to $into. Ask whoever manages this Mac."
  local processes command
  processes=$(/bin/ps -axww -o command=)
  while IFS= read -r command; do
    if [[ "$command" == "$into/Posse.app/Contents/MacOS/"* ]]; then
      stop 'Quit Posse first, then run this again.'
    fi
  done <<< "$processes"
  work=$(mktemp -d "${TMPDIR:-/tmp}/posse.XXXXXXXX")
  stage=
  target="$into/Posse.app"
  mounted=no
  installed=no
  cleanup() {
    if [[ -n "$stage" ]]; then
      if [[ "$installed" = no && ( -e "$stage/previous" || -L "$stage/previous" ) ]]; then
        if [[ -e "$target" || -L "$target" ]] || ! mv "$stage/previous" "$target"; then
          say "Recover the previous Posse.app from $stage/previous." >&2
          stage=
        fi
      fi
      if [[ -n "$stage" ]]; then rm -rf -- "$stage"; fi
    fi
    if [[ "$mounted" = no ]] || hdiutil detach -quiet "$work/disk"; then
      rm -rf -- "$work"
    fi
  }
  trap cleanup EXIT
  say 'Downloading Posse…'
  curl -fL --progress-bar "$from/Posse.dmg" -o "$work/Posse.dmg"
  curl -fsSL "$from/Posse.dmg.sha256" -o "$work/Posse.dmg.sha256"
  (cd "$work" && shasum -a 256 -c Posse.dmg.sha256 >/dev/null) || stop 'The download was damaged. Try again.'
  mkdir "$work/disk"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/disk" "$work/Posse.dmg"
  mounted=yes
  codesign --verify --strict "$work/disk/Posse.app" || stop 'The download was damaged. Try again.'
  # Copy beside the old one first, so a failed copy never leaves you without it.
  stage=$(mktemp -d "$into/.Posse.XXXXXXXX")
  ditto "$work/disk/Posse.app" "$stage/new.app"
  if [[ -e "$target" || -L "$target" ]]; then mv "$target" "$stage/previous"; fi
  mv "$stage/new.app" "$target"
  installed=yes
  say "Posse is in $into. Your chats are kept separately and were not touched."
}
main
