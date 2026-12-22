#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
mkdir -p artifacts
cd bridge
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -mod=readonly -trimpath -buildvcs=false -ldflags="-s -w -buildid=" -o ../artifacts/duck-bridge-linux-arm64 ./cmd/bridge
cd ../artifacts
gzip -n -9 -c duck-bridge-linux-arm64 >duck-bridge-linux-arm64.gz
if command -v shasum >/dev/null; then
 shasum -a 256 duck-bridge-linux-arm64 duck-bridge-linux-arm64.gz > SHA256SUMS
else
 sha256sum duck-bridge-linux-arm64 duck-bridge-linux-arm64.gz > SHA256SUMS
fi
cat SHA256SUMS
