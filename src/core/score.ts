/** Bench call, an original 16-beat loop. MIDI note numbers, zero means a rest.
 * The simulator and the consenting listener share one score and clock. */
const voices = [
  [60, 64, 67, 72, 69, 67, 64, 62, 60, 62, 64, 67, 69, 64, 62, 60],
  [48, 55, 52, 55, 53, 52, 48, 55, 48, 55, 52, 50, 53, 55, 53, 48],
  [72, 0, 76, 0, 79, 0, 76, 0, 72, 0, 74, 0, 76, 0, 74, 0],
] as const
export const tempo = 160
export const beatMs = 60000 / tempo
export const loopBeats = voices[0].length
export const noteAt = (part: number, beat: number) => voices[part - 1]?.[beat] ?? 0
