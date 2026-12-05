#!/bin/sh
# Run from the directory in which forgemap normally discovers the config.
# The report goes to stdout. Only the private tmpfs is writable.
set -eu
src=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
exec bwrap --die-with-parent --unshare-pid --unshare-ipc --unshare-uts \
    --ro-bind / / --proc /proc --dev /dev --tmpfs /dev/shm \
    --setenv XDG_RUNTIME_DIR /dev/shm/runtime --setenv TMPDIR /dev/shm/tmp --setenv XDG_CACHE_HOME /dev/shm/cache \
    --setenv GIT_OPTIONAL_LOCKS 0 --setenv GIT_TERMINAL_PROMPT 0 \
    --setenv CLAUDE_CONFIG_DIR /dev/shm/claude --setenv CODEX_HOME /dev/shm/codex \
    --setenv UV_THREADPOOL_SIZE 1 --setenv NO_COLOR 1 --setenv CI true \
    --setenv PYTHONDONTWRITEBYTECODE 1 --setenv FORGEMAP_PARITY_READONLY 1 \
    --chdir "$PWD" sh -eu -c '
        mkdir -p /dev/shm/runtime /dev/shm/tmp /dev/shm/cache /dev/shm/build /dev/shm/claude /dev/shm/codex /dev/shm/cargo
        # Cargo writes its cache even for a build of a locked source. Seed a private home.
        cargo_cache=${CARGO_HOME:-"$HOME/.cargo"}
        if [ -d "$cargo_cache/registry" ]; then cp -a "$cargo_cache/registry" /dev/shm/cargo/; fi
        export CARGO_HOME=/dev/shm/cargo
        export PNPM_CONFIG_STORE_DIR=/dev/shm/pnpm-store
        if [ -n "${FORGEMAP_PARITY_PNPM_STORE:-}" ]; then
            cp -a "$FORGEMAP_PARITY_PNPM_STORE" "$PNPM_CONFIG_STORE_DIR"
        fi
        head=$(git -C "$1" rev-parse --verify HEAD)
        state=clean
        changes=$(git -C "$1" status --porcelain)
        if [ -n "$changes" ]; then state=modified; fi
        printf "Source checkout: %s (%s)\n\n" "$head" "$state"
        sh "$1/scripts/parity/build.sh" "$1" /dev/shm/build >&2
        exec python3 "$1/scripts/parity/compare.py" --real \
            --ts /dev/shm/build/ts/dist/bin/forgemap.mjs --rust /dev/shm/build/target/release/forgemap
    ' sh "$src"
