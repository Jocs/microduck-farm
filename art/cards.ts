/** Original comic backgrounds. Every character is a separate pose of our joint rig. */
import sharp from 'sharp'
const media = 'public/media/'
const ink = '#0d0d20'
const ducks: Record<string, string> = {}
for (const key of ['pip', 'hike', 'shoot', 'track', 'singer', 'reply']) {
  const file = (key === 'pip' ? media : '.work/') + key + '.webp'
  ducks[key] = 'data:image/png;base64,' + (await sharp(file).png().toBuffer()).toString('base64')
}
const many = (count: number, fn: (index: number) => string) =>
  Array.from({ length: count }, (_, i) => fn(i)).join('')
const bird = (
  name: string,
  x: number,
  y: number,
  h: number,
  angle = 0,
) => `<g transform="translate(${x} ${y}) rotate(${angle} 0 ${h / 2})">
<image x="${(-h * 340) / 780}" width="${(h * 680) / 780}" height="${h}" xlink:href="${ducks[name]}" filter="url(#badge)"/></g>`
const line = (d: string, c = ink, w = 3, more = '') =>
  `<path d="${d}" stroke="${c}" fill="none" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`
const shape = (d: string, c: string, b = 'none', w = 2) =>
  `<path d="${d}" fill="${c}" stroke="${b}" stroke-width="${w}" stroke-linejoin="round"/>`
const dot = (x: number, y: number, r: number, c: string, b = 'none', w = 2) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="${b}" stroke-width="${w}"/>`
const rect = (x: number, y: number, w: number, h: number, c: string, b = 'none', r = 0, thick = 3) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" stroke="${b}" rx="${r}" stroke-width="${thick}"/>`
const rays = (x: number, y: number, count: number, c: string, a: number) =>
  `<g opacity="${a}" transform="translate(${x} ${y})">${many(count, (i) => `<path transform="rotate(${(i * 360) / count})" d="M0 -1L-52 -720H35Z" fill="${c}"/>`)}</g>`
const star = (x: number, y: number, r: number, c: string) =>
  `<path d="M-3 -23L2 -5 16 -1 3 4 1 21 -3 5 -16 0 -5 -4Z" transform="translate(${x} ${y}) scale(${r})" fill="${c}" stroke="${ink}" stroke-width="2.6"/>`
const ellipse = (x: number, y: number, a: number, b: number, c: string) =>
  `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="${c}"/>`
const slices = (
  x: number,
  y: number,
  n: number,
  flip = 1,
) => `<g transform="translate(${x} ${y}) scale(${flip} 1)">
  ${many(n, (i) => shape(`M${(-i % 2) * 28} ${i * 13}l${i % 2 ? 104 : 79} -15 -98 22Z`, '#fff'))}</g>`
const defs = `<defs>
 <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#00abe5"/><stop offset="1" stop-color="#afffff"/></linearGradient>
 <linearGradient id="stadium" x2="0" y2="1"><stop stop-color="#ff6d19"/><stop offset="1" stop-color="#ffeb3a"/></linearGradient>
 <linearGradient id="city" x2="0" y2="1"><stop stop-color="#181345"/><stop offset="1" stop-color="#b644fd"/></linearGradient>
 <linearGradient id="show" x2="0" y2="1"><stop stop-color="#ec2990"/><stop offset="1" stop-color="#ffb23a"/></linearGradient>
 <pattern id="dots" patternUnits="userSpaceOnUse" width="6" height="6"><circle cx="3" cy="3" r="1.4" fill="#080817"/></pattern>
 <pattern id="check" patternUnits="userSpaceOnUse" width="32" height="32">
  <path d="M0 0h32v32H0Z" fill="#fff"/><path d="M0 0h16v16H0ZM16 16h16v16H16Z" fill="${ink}"/>
 </pattern>
 <filter id="badge" x="-8%" y="-8%" width="116%" height="116%" color-interpolation-filters="sRGB">
   <feMorphology in="SourceAlpha" operator="dilate" radius="6" result="border"/>
   <feFlood flood-color="#fffdf4" result="paper"/>
   <feComposite in="paper" in2="border" operator="in" result="sticker"/>
   <feMorphology in="SourceAlpha" operator="dilate" radius="2" result="outline"/>
   <feMerge><feMergeNode in="sticker"/><feMergeNode in="outline"/><feMergeNode in="SourceGraphic"/></feMerge>
 </filter>
</defs>`
async function save(name: string, content: string, w = 400, h = 360, k = 2) {
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w * k}" height="${h * k}" viewBox="0 0 ${w} ${h}">${defs}${content}</svg>`
  await sharp(Buffer.from(markup))
    .webp({ quality: 92, effort: 6 })
    .toFile(media + name + '.webp')
}
const screen = `<g opacity=".32">${shape('M0 100L208 0H0ZM0 76L285 0H0ZM400 310l-220 50h221Z', 'url(#dots)')}</g>`
const pine = (
  x: number,
  y: number,
  s: number,
  c: string,
) => `<g transform="translate(${x} ${y}) scale(${s})">
  ${shape('M-6 9V-22H-47L-27 -60H-38L-20 -90H-29L0 -145 29 -90H20L38 -60H27L47 -22H6V9Z', c, ink, 3)}
  ${shape('M0 -139L-25 -93H-16L-32 -63H-23L-41 -26H-28L-11 -68H-20L-5 -97H-12Z', '#a6ffe1')}
</g>`
await save(
  'explore-art',
  [
    rect(0, 0, 400, 360, 'url(#sky)'),
    rays(217, 196, 19, 'white', 0.21),
    dot(325, 68, 38, '#ffe550'),
    screen,
    many(5, (i) => dot(30 + 24 * i, 135 - (i % 3) * 15, 31, '#f9f9e4')),
    shape('M-8 191L69 93 181 192 272 125 323 162 392 89 438 144 420 265H-20Z', '#4676b9', ink, 3),
    shape(
      'M18 156L69 95 115 135 84 126 85 136 63 120 44 147 49 131Z M355 131 L392 91 427 139 396 117 385 127 388 115Z',
      '#fff',
    ),
    shape('M-9 154Q79 201 187 196T410 134V363H-10Z', '#1c9881', ink, 4),
    pine(34, 232, 1.04, '#085662'),
    pine(98, 207, 0.62, '#0b756f'),
    pine(284, 207, 0.68, '#1b645d'),
    pine(360, 235, 1.17, '#073d49'),
    shape('M0 257Q148 189 405 202V367H0Z', '#68de89', ink, 4),
    shape('M-6 330Q102 232 345 191L302 209Q154 264 153 366H-7Z', '#ffe376', ink, 3),
    many(12, (i) => shape(`M${i * 39} ${300 - i * 3}l-10 -11 11 5 2-12 6 9 6-2-6 9Z`, '#186a57')),
    ellipse(192, 309, 113, 13, '#10334f'),
    slices(-10, 134, 4),
    star(78, 54, 0.85, '#ffe934'),
    bird('hike', 184, 0, 329, 5),
    line('M304 120Q365 76 383 113', '#fffdf0', 4, 'stroke-dasharray="7 10"'),
    shape(
      'M304 146C299 132 280 116 280 102a24 24 0 0 1 48 0C328 116 310 134 304 146Z',
      '#ff5e29',
      ink,
      4,
    ),
    dot(304, 103, 9, '#fff8e8', ink, 3),
    star(328, 290, 0.92, 'white'),
  ].join(''),
)
const net = [
  shape('M249 144L367 110 413 124 413 232 363 221 249 237Z', '#f4deae', ink, 4),
  many(12, (i) => line(`M${252 + i * 11} ${144 - i * 3}l0 ${93 + i * 1.5}`, '#876985', 1.5)),
  many(8, (i) => line(`M246 ${145 + i * 13}l125 ${-36 + 2.7 * i}`, '#876985', 1.5)),
  line('M249 238V142l120-34v110', ink, 13),
  line('M249 238V142l120-34v110', 'white', 7),
].join('')
const ball = `<g transform="translate(327 199) rotate(15)">
  ${dot(0, 0, 38, 'white', ink, 5)}
  ${shape('M-32 13A35 35 0 0 0 37 -1Q26 35 -32 13Z', '#99b9f5')}
  ${shape('M0-14 14-3 8 12H-8L-14 -3ZM-10 -35H10L4 -28H-5ZM30-21 35-5 28-10ZM35 14 22 29 20 20ZM-34 14 -22 29 -20 20ZM-32-19 -36-5 -28-10Z', ink, ink, 2)}
  ${line('M0-14V-30M13-3L29-11M8 12L22 22M-8 12L-22 22M-14-3L-29-11', ink, 2.5)}
</g>`
await save(
  'football-art',
  [
    rect(0, 0, 400, 360, 'url(#stadium)'),
    rays(320, 209, 23, 'white', 0.48),
    screen,
    shape('M-6 132L412 78V211L-5 267Z', '#c44134', ink, 5),
    many(5, (j) =>
      many(22, (i) =>
        dot(
          i * 20 - 10 + (j % 2) * 7,
          143 + j * 14 - i * 2.6,
          4,
          ['#ffcb53', '#ffecec', '#642562'][(i * j + i + j) % 3],
        ),
      ),
    ),
    shape('M0 214L405 167V204L0 253Z', 'url(#check)', ink, 4),
    shape('M-5 248L412 192V365H-6Z', '#18ae75', ink, 4),
    shape('M44 360L293 211 330 206 144 360Z M306 360L370 201 392 201 371 360Z', '#3bda7f'),
    line('M384 366L394 234 160 262 12 360', 'white', 6),
    net,
    ellipse(160, 319, 97, 13, ink),
    slices(-4, 89, 5),
    slices(5, 230, 3),
    bird('shoot', 151, 8, 330, -4),
    shape('M265 220l-29-26 41 7-13-29 43 27 5 20 6 15-35 49 1-41-39 15Z', '#ffec21', ink, 4),
    ball,
    star(307, 47, 0.82, 'white'),
    star(347, 283, 0.9, '#ffe14f'),
  ].join(''),
)
await save(
  'laser-art',
  [
    rect(0, 0, 400, 360, 'url(#city)'),
    rays(98, 227, 17, '#f568ff', 0.33),
    screen,
    many(21, (i) => {
      const h = 45 + ((i * 43) % 82)
      return (
        rect(i * 23 - 13, 228 - h, 25, h, '#202053', ink, 3) +
        many(3, (j) => rect(i * 23 - 9, 236 - h + j * 12, 9, 4, i % 2 ? '#6a75e2' : '#ee4eb6'))
      )
    }),
    shape('M0 205L402 216V360H0Z', '#17163c'),
    many(15, (i) => line(`M${32 * i} 207L${(i - 6) * 123 + 190} 365`, '#7558f7', 2)),
    many(7, (i) => line(`M0 ${206 + i * i * 4}h400`, '#546bd9', 2)),
    line('M0 209l400 7', '#47fdf1', 6),
    ellipse(210, 309, 111, 12, '#0a071c'),
    slices(412, 104, 6, -1),
    bird('track', 239, 8, 328, -6),
    star(344, 173, 0.71, '#48ffff'),
    line('M-12 76L78 270', '#ff0c54', 10),
    line('M-12 76L78 270', '#fffada', 2.6),
    dot(78, 270, 22, '#ff1a50'),
    ellipse(78, 270, 39, 14, '#ff3061'),
    dot(78, 270, 11, '#fff'),
    line('M45 270h-23m109 0h-21M78 236v-17M78 320v-17', '#ffec47', 5),
    star(84, 81, 1.08, '#68fff3'),
  ].join(''),
)
const note = (
  x: number,
  y: number,
  s: number,
  angle: number,
  c: string,
) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${s})">
 ${shape('M0 0V-35L36 -42V-6a10 8 0 1 1-6-7V-29L6-24V7A11 8 0 1 1 0 0Z', c, ink, 3)}
</g>`
await save(
  'chorus-art',
  [
    rect(0, 0, 400, 360, 'url(#show)'),
    rays(184, 277, 21, '#ffefb1', 0.3),
    screen,
    shape('M12 0L190 248H66ZM385 0 214 242H327Z', '#fff7be'),
    shape('M0 202L401 193V362H0Z', '#611353', ink, 4),
    many(22, (i) => rect(20 * i - 8, 267 - ((i * 31) % 97), 13, 102, i % 3 ? '#a32385' : '#ff6596')),
    shape('M0 267Q200 216 400 267V361H0Z', '#fb5069', ink, 5),
    ellipse(196, 306, 184, 20, ink),
    bird('reply', 289, 56, 268, 6),
    bird('singer', 117, 44, 285, -7),
    note(190, 78, 0.92, 15, '#49ffff'),
    note(265, 47, 0.67, 21, '#ffd537'),
    note(39, 194, 0.72, -8, '#ffe640'),
    star(68, 43, 0.92, '#fff'),
    star(336, 64, 0.72, '#ffe929'),
    star(202, 208, 0.95, '#fff'),
  ].join(''),
)
await save(
  'remote',
  [
    rect(0, 0, 560, 316, '#152440'),
    rays(275, 159, 21, '#4751a1', 0.23),
    many(10, (i) => line(`M0 ${32 * i}h560`, '#33395b', 1)),
    many(18, (i) => line(`M${i * 32} 0v316`, '#33395b', 1)),
    shape('M12 142L122 43 227 139H207V259H35V142Z', '#ffa443', ink, 5),
    line('M14 144L122 45 230 143', ink, 22),
    line('M14 144L122 45 230 143', '#ff6c28', 13),
    ellipse(123, 259, 90, 10, ink),
    bird('pip', 127, 86, 175),
    line('M182 170C246 170 233 90 311 90S338 192 427 183', '#49fff4', 5, 'stroke-dasharray="9 10"'),
    shape('M283 124a26 26 0 0 1 3-52 34 34 0 0 1 65 1 26 26 0 0 1-2 51Z', '#fdf7ee', ink, 4),
    line('M300 101V91l-7 6m7-6 7 6 M322 88v14l-7-6m7 6 7-6', ink, 3),
    `<g transform="rotate(9 461 155)">${rect(399, 46, 127, 226, '#faf8f0', ink, 10, 6)}
  ${rect(409, 66, 107, 176, '#161826', ink, 3, 2)}
  ${rect(445, 54, 33, 4, ink)}${dot(463, 256, 7, ink)}
  ${bird('pip', 464, 84, 114)}
  ${rect(428, 215, 68, 11, '#48f3d6', 'none', 2)}
  </g>`,
    dot(395, 221, 25, '#37f4df', ink, 4),
    line('M383 220l9 9 16-20', ink, 5),
    star(231, 48, 0.89, '#ffe33d'),
    star(278, 221, 1, '#ffd236'),
  ].join(''),
  560,
  316,
)
