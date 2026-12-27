#!/usr/bin/env bash
# Rebuild only the telemetry model. Website renders and portraits are independent.
set -euo pipefail
.work/venv/bin/python art/studio.py --export --console
pnpm exec gltfpack -i .work/console.glb -o public/media/duck-console.glb -kn -km -cc -ce ext
