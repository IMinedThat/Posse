# Source after selecting the Compose project. Trust only a preloaded local image.
case "$project" in ''|[-_]*|*[!a-z0-9_-]*) echo 'Invalid project name' >&2; exit 2;; esac
if [ -f .lab/linux/screens ] && [ -z "${COMPOSE_FILE:-}" ]; then
  export COMPOSE_FILE=compose.yaml:deploy/screens.yaml
fi
release=.lab/linux/$project
image_id() {
  [ "${#1}" = 71 ] && printf '%s\n' "$1" | grep -Eq '^sha256:[0-9a-f]{64}$'
}
verify_image() {
  image_id "$1" && [ "$(docker image inspect --format '{{.Id}}' "$1")" = "$1" ]
}
select_release() {
  export PAI_IMAGE=personal-ai:dev
  if [ -f "$release/current" ]; then
    pin=$(cat "$release/current")
    image_id "$pin" || { echo 'Invalid local release ID.' >&2; exit 1; }
    export PAI_IMAGE="$pin" PAI_OFFLINE=1
  fi
}
maintenance_lock() {
  mkdir -p "$release"
  # Nested recovery and startup scripts inherit the same locked file description.
  if ! [ /proc/self/fd/9 -ef "$release/lock" ]; then
    exec 9>>"$release/lock"
  fi
  flock -n 9 || { echo 'Maintenance already running.' >&2; exit 1; }
  select_release
}
prepare_password() {
  mkdir -p .lab/compose
  chmod 700 .lab/compose
  if [ ! -e .lab/compose/password ]; then
    if docker volume inspect "${project}_database" >/dev/null 2>&1; then
      echo "Existing database detected. Recover .lab/compose/password first." >&2; exit 1
    fi
    (set -C; od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > .lab/compose/password)
  fi
  [ -s .lab/compose/password ] || { echo "Empty database password file" >&2; exit 1; }
  chmod 600 .lab/compose/password
}
select_release

# Check the host route as well as the in-container health probe. Never send
# the owner key to a listener that has not proved its workspace identity.
check_workspace_route() {
  nonce=$(cat /proc/sys/kernel/random/uuid) || return 1
  proof=$(curl --noproxy '*' -fsS --max-time 3 --max-filesize 128 "http://127.0.0.1:4319/desktop?nonce=$nonce") || return 1
  expected=$(compose exec -T -u node controller node --input-type=module -e '
    import {createHmac} from "node:crypto";
    import {readFileSync} from "node:fs";
    const key = readFileSync(".lab/server/owner");
    console.log(JSON.stringify(createHmac("sha256", key).update("desktop:" + process.argv[1]).digest("hex")));
  ' "$nonce") || return 1
  [ -n "$expected" ] && [ "$proof" = "$expected" ] || {
    echo 'Port 4319 answered for a different workspace. Check PAI_PROJECT and port mappings.' >&2
    return 2
  }
}
