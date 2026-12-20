#!/usr/bin/env bash
# Builds the browser WASM package into public/wasm (generated, gitignored).
#
# The no-modules wasm-bindgen target declares `wasm_bindgen` as a top-level
# lexical binding, not a window property. The loader appends an explicit
# window assignment so the Next client can reach it from a module.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

rustup target add wasm32-unknown-unknown
cargo build --manifest-path rust/Cargo.toml -p devproof-wasm \
  --target wasm32-unknown-unknown --release \
  --config 'profile.release.lto=true' \
  --config 'profile.release.opt-level="z"' \
  --config 'profile.release.codegen-units=1'

rm -rf public/wasm
mkdir -p public/wasm
wasm-bindgen --target no-modules --out-dir public/wasm \
  rust/target/wasm32-unknown-unknown/release/devproof_wasm.wasm
printf '\nwindow.wasm_bindgen = wasm_bindgen;\n' >> public/wasm/devproof_wasm.js

echo "WASM artifacts:"
ls -lh public/wasm/devproof_wasm_bg.wasm public/wasm/devproof_wasm.js
