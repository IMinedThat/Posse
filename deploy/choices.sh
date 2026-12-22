# Only read literal choices. An interrupted build may leave a partial model set.
validate_choices() {
  case "${POSSE_MODEL:-small}" in small|large) ;; *) echo 'Choose POSSE_MODEL=small or large.' >&2; return 2;; esac
  case "${POSSE_ENGINES:-core}" in core|all) ;; *) echo 'Choose POSSE_ENGINES=core or all.' >&2; return 2;; esac
}
initial_choices() {
  validate_choices || return 2
  [ ! -f "$release/current" ] && [ "${PAI_OFFLINE:-0}" != 1 ] || return 0
  if [ -f "$release/setup" ]; then
    read -r saved_model saved_engines < "$release/setup" || return 1
    POSSE_MODEL=${POSSE_MODEL:-$saved_model}
    POSSE_ENGINES=${POSSE_ENGINES:-$saved_engines}
  elif [ "${1:-}" = install ] && [ -z "${POSSE_MODEL:-}" ] && [ ! -e .lab/models/qwen.gguf ] &&
    [ "$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)" -ge 4000000 ]; then
    POSSE_MODEL=large
  fi
  export POSSE_MODEL=${POSSE_MODEL:-small} POSSE_ENGINES=${POSSE_ENGINES:-core}
  validate_choices || return 2
  printf '%s %s\n' "$POSSE_MODEL" "$POSSE_ENGINES" > "$release/setup.new"
  mv "$release/setup.new" "$release/setup"
  echo "Setup: $POSSE_MODEL model selection, $POSSE_ENGINES engines."
}
update_engines() {
  validate_choices || return 2
  if [ -z "${POSSE_ENGINES:-}" ]; then
    # Inspect the running controller, including installations from older releases.
    POSSE_ENGINES=$(compose exec -T -u node controller sh -ec '
      count=0
      for engine in claude gemini opencode; do
        if command -v "$engine" >/dev/null; then count=$((count+1)); fi
      done
      case "$count" in
        0) echo core ;;
        3) echo all ;;
        *) echo "Partial engine set. Choose POSSE_ENGINES=core or all for this update." >&2; exit 1 ;;
      esac
    ') || return 1
    case "$POSSE_ENGINES" in core|all) ;; *) echo 'Could not verify the installed engine set.' >&2; return 1;; esac
  fi
  export POSSE_ENGINES
  echo "Building update with $POSSE_ENGINES engines."
  if [ "$POSSE_ENGINES" = core ]; then
    echo 'Bots made on Hermes move to Codex with their chats. Their integrations turn off until you enable them again. Use POSSE_ENGINES=all to keep Hermes.'
  fi
}

# Some distributions backport the localhost fix without changing the major version.
warn_port_publishing() {
  version=$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)
  major=${version%%.*}
  case "$major" in
    ''|*[!0-9]*) ;;
    *) if [ "$major" -ge 28 ]; then return 0; fi ;;
  esac
  echo 'Check Docker port isolation before use. Prefer Engine 28+ or confirm the localhost publishing fix with your distributor. Keep ports 4319 and 55444 off untrusted networks.' >&2
}
