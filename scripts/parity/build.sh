#!/bin/sh
# Build the two standalone executables away from both the checkout and the data.
set -eu
source_dir=$1
build_dir=$2
baseline=0fa32eeb2035eacfc3369942f19218127eac7bad
test "$(git -C "$source_dir" rev-parse 'v0.14.0^{commit}')" = "$baseline"
mkdir -p "$build_dir/ts" "$build_dir/rust"
git -C "$source_dir" archive "$baseline" --output="$build_dir/release.tar"
tar -xf "$build_dir/release.tar" -C "$build_dir/ts"
tar -C "$source_dir" -cf "$build_dir/native.tar" Cargo.toml Cargo.lock rust-toolchain.toml build.rs src shell tests minisign.pub LICENSE README.md
tar -C "$build_dir/rust" -xf "$build_dir/native.tar"
(
    cd "$build_dir/ts"
    pnpm install --frozen-lockfile --ignore-scripts
    pnpm build
    test "$(node dist/bin/forgemap.mjs --version)" = 0.14.0
)
(
    cd "$build_dir/rust"
    CARGO_TARGET_DIR="$build_dir/target" cargo build --locked --release
)
