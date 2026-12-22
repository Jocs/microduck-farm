#!/usr/bin/env bash
# Run from the project root. SDKs supplied through PATH take precedence outside this workspace.
if [ -x .work/go/bin/go ]; then
 export GOPATH="$PWD/.work/gopath" PATH="$PWD/.work/go/bin:$PATH"
fi
if [ -x .work/cargo/bin/rustup ]; then
 export RUSTUP_HOME="$PWD/.work/rustup" CARGO_HOME="$PWD/.work/cargo" PATH="$PWD/.work/cargo/bin:$PATH"
fi
export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true PLAYWRIGHT_SKIP_BROWSER_GC=1
