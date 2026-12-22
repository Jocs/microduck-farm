#!/usr/bin/env bash
set -euo pipefail
source scripts/tools.sh
mkdir -p artifacts
cd bridge
build_peer(){
 go build -mod=readonly -trimpath -buildvcs=false -o "../artifacts/$1" "./cmd/$2"
}
build_peer peer peer
build_peer relay relay
build_peer ssh-fixture sshtest
build_peer lease-guard watch
build_peer lan-fixture lantest
