#!/bin/sh
# Build the two standalone executables away from both the checkout and the data.
set -eu
source_dir=$1
build_dir=$2
sh "$source_dir/scripts/parity/reference.sh" "$source_dir" "$build_dir"
mkdir -p "$build_dir/rust"
tar -C "$source_dir" -cf "$build_dir/native.tar" Cargo.toml Cargo.lock rust-toolchain.toml build.rs src shell tests benches minisign.pub LICENSE README.md
tar -C "$build_dir/rust" -xf "$build_dir/native.tar"
(
    cd "$build_dir/rust"
    CARGO_TARGET_DIR="$build_dir/target" cargo build --locked --release
)
