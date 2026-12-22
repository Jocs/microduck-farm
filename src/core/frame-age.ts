// The simulator and test browser run on the same loopback host. Each synthetic
// VP8 frame carries its pre-encode time as 24 low-order milliseconds followed
// by a fixed marker. Clock changes and missing markers fail closed. Real cameras
// must supply their own independently verified capture timestamps.
export const stampMod = 2 ** 24
export const stampMarker = 0xa5
export const stampWidth = 32 * 8
export const liveLimit = 500

export function fixtureFrameAge(row: Uint8ClampedArray, wall = Date.now()) {
  if (row.length !== stampWidth * 4) return Infinity
  let value = 0
  for (let i = 0; i < 32; i++) {
    const level = row[(i * 8 + 4) * 4]
    if (level > 80 && level < 175) return Infinity
    if (level >= 175) value |= 1 << i
  }
  if (value >>> 24 !== stampMarker) return Infinity
  return (wall - (value & (stampMod - 1)) + stampMod) % stampMod
}

export function frameAge(at: number, now = performance.now()) {
  return !Number.isFinite(at) || !at || at > now ? Infinity : now - at
}
export function hasLiveFrame(at: number, now = performance.now()) {
  return frameAge(at, now) < liveLimit
}
