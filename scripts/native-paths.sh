#!/usr/bin/env bash
# Avoid including this workstation's absolute source paths in release panic strings.
# Cargo takes unit-separated arguments, so paths with spaces stay intact.
if [ -z "${FARM_PATHS_SET:-}" ]; then
  if [ -z "${CARGO_ENCODED_RUSTFLAGS:-}" ] && [ -n "${RUSTFLAGS:-}" ]; then
    CARGO_ENCODED_RUSTFLAGS="$(printf '%s' "${RUSTFLAGS:-}" | tr ' ' '\037')"
  fi
  for prefix in "$HOME" "$PWD";do
    if [ -n "$prefix" ] && [ "$prefix" != / ];then
      if [ -n "${CARGO_ENCODED_RUSTFLAGS:-}" ];then
        CARGO_ENCODED_RUSTFLAGS+=$'\x1f'
      fi
      CARGO_ENCODED_RUSTFLAGS+="--remap-path-prefix=$prefix=/build"
    fi
  done
  export CARGO_ENCODED_RUSTFLAGS FARM_PATHS_SET=1
fi
