#!/bin/sh
# Continue the native hunt bench with the local HTTP proxy.
set -eu

usage() { printf 'Usage: %s [start|stop|status]\n' "$0"; }
[ "$#" -le 1 ] || { usage >&2; exit 2; }
action=${1:-start}
case "$action" in
  start|stop|status) ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ "$action" = start ]; then
  root=$(CDPATH= cd -- "$here/../.." && pwd)
  if [ ! -d "$root/.dsh-test-hunt" ]; then
    printf 'The existing hunt data directory is missing: %s/.dsh-test-hunt\n' "$root" >&2
    exit 1
  fi
  if [ -z "${DSH_HARNESS:-}" ] && [ ! -d "$root/deepseek-harness" ] && [ -d "$root/../deepseek-harness" ]; then
    DSH_HARNESS="$root/../deepseek-harness"
    export DSH_HARNESS
  fi

  proxy=${DS_BOT_PROXY:-http://127.0.0.1:10808}
  HTTP_PROXY=$proxy HTTPS_PROXY=$proxy ALL_PROXY=$proxy
  http_proxy=$proxy https_proxy=$proxy all_proxy=$proxy
  NO_PROXY=localhost,127.0.0.1,::1
  no_proxy=$NO_PROXY
  NODE_USE_ENV_PROXY=1
  BENCH_OPEN=${BENCH_OPEN:-1}
  export HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy NO_PROXY no_proxy NODE_USE_ENV_PROXY BENCH_OPEN
fi

exec "$here/bench.sh" hunt 3101 8798 "$action"
