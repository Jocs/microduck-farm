export const lead =
  'Send a duck exploring. Line up a shot, chase a laser or get two ducks singing together. Switch between them in one console.'
export const strap = 'Your flock. One console.'
export const nav = [
  ['Demo', '/#demo'],
  ['Games', '/#play'],
  ['Get started', '/#start'],
  ['Docs', '/docs'],
]
export const ticker = [
  'Autonomous exploration',
  'Robot soccer',
  'Laser chase',
  'Two-duck chorus',
  'First-person view',
  'Live 3D pose',
  'Switch ducks',
  'Gamepad priority',
]
export const games = [
  [
    'explore',
    'Explore',
    'Let your duck roam and turn away from obstacles. Take the stick to steer.',
    'Echo walking through a pine forest',
  ],
  [
    'football',
    'Auto soccer',
    'Set the ball down. Your duck lines up a shot, picks a foot and kicks.',
    'Pip shooting a ball towards a net',
  ],
  [
    'laser',
    'Laser chase',
    'Drag the red dot and watch your duck turn its head, then follow.',
    'A lavender duck following a red spot across the floor',
  ],
  [
    'chorus',
    'Chorus',
    'Give Pip and Echo a part each, turn on sound and start the duet.',
    'Pip and Echo singing under pink stage lights',
  ],
] as const
export const features = [
  {
    title: 'Run the flock.',
    text: 'Keep several ducks online together. Switch between cameras and live 3D views, drive one duck at a time or start a two-duck chorus.',
    scene: 'control',
    label: 'Try the controls',
    href: '/app/demo?panel=control',
    alt: 'Pip’s camera and live joint pose beside the duck switcher',
  },
  {
    title: 'Beyond home Wi-Fi.',
    text: 'Duck Bridge connects out from your duck. Once paired, a phone on another network can reach it without a computer left on at home.',
    note: 'Remote control awaits hardware and field tests. Real motion is disabled.',
    scene: 'remote',
    label: 'How remote access works',
    href: '/docs#network',
    alt: 'A duck at home connects through Duck Bridge to an authorized phone on another network',
  },
  {
    title: 'Pick your controls.',
    text: 'Try the web console now. Preview a GameSir taking over, or check the desktop and phone app release status.',
    note: 'AI Agent control via MCP is planned for a future release.',
    scene: 'controller',
    label: 'Try the gamepad handoff',
    href: '/app/demo?panel=controller',
    alt: 'The GameSir guide showing the stages of a controller connection',
  },
]
export const downloads = {
  desktop: {
    name: 'Desktop client',
    systems: 'macOS · Windows',
    text: 'Desktop builds are in local testing. Public installers are not available yet.',
  },
  mobile: {
    name: 'Mobile app',
    systems: 'iOS · Android',
    text: 'The phone app is in development. It has not been released on the App Store or Google Play.',
  },
} as const
export const setup = [
  [
    [
      'Join Wi-Fi',
      'Connect your phone or computer to the same Wi-Fi as your calibrated duck. Keep the duck supported.',
    ],
    [
      'Find your duck',
      'In a local desktop or mobile build, choose Connect nearby. Select your duck and verify its SSH fingerprint.',
    ],
    [
      'Install Bridge',
      'Check the device details, then confirm installation. Duck Bridge runs on the duck. Find it in My farm.',
    ],
  ],
  [
    [
      'Get an invite',
      'On the managing device, open Device settings → Connect another device. Share one duck at a time.',
    ],
    [
      'Open the link',
      'On this device, open the invitation or enter its eight-digit code within five minutes. Check the duck’s name and ID.',
    ],
    [
      'Approve access',
      'Request access, then approve this device on the manager. Your duck will appear in My farm.',
    ],
  ],
] as const

export const faq = [
  [
    'Do I need a duck?',
    'No. Pip and Echo are ready in your browser. Dot starts offline so you can try recovery. The demo never connects to a real robot.',
  ],
  [
    'Does my computer need to stay on?',
    'The public simulation runs independently. On a compatible robot, Duck Bridge runs on the ZERO and connects out to the service. A home computer is not part of the connection path. Hardware tests are still pending.',
  ],
  [
    'Which hardware are you targeting?',
    'The first target is a calibrated kissqy R3 build with a Radxa ZERO 3W, 15 Feetech HD1910 servos, standard feet and V377 running control.141. Other boards and original factory units are outside this preview.',
  ],
  [
    'Do I need an account?',
    'No. A one-time invitation adds one duck on one terminal. Each terminal keeps its own list and names. Your other ducks are never shared with it automatically.',
  ],
  [
    'What has actually been verified?',
    'The simulator exercises motion requests, feedback, loss of contact, handoff and fault recovery. We also test WebRTC with synthetic video and a local relay. Real servos, sensors, Bluetooth and field networks still need hardware tests. Physical motion commands are disabled.',
  ],
]
export const guides = [
  [
    'install',
    'Install Duck Bridge',
    [
      'Start with a calibrated kissqy R3 duck. Finish flashing, Wi-Fi setup, servo calibration and IMU checks with the upstream tools. Stop movement and AI, support the robot and keep it within reach.',
      'In a local desktop or mobile build, choose Connect nearby. Allow local network access, then pick a discovered device or enter user@IP. Find the address on your router or in the “kissqy current IP” Bluetooth name. You do not need to pair Bluetooth to read it.',
      'Verify the SSH fingerprint on a trusted device before entering a password. A changed key can mean the board was reimaged or its address was reused. Check the short ID and verify the new fingerprint in person.',
      'Inspect the device, free space and reported version. Confirm installation to transfer and check the ARM64 binary and start the service. If interrupted, inspect again. Repair and rollback are separate from removing a duck from your list.',
      'Native builds are available from local source for testing. There are no signed store downloads in this preview. Adding firmware, models or calibration files is outside the installer.',
    ],
  ],
  [
    'pair',
    'Pair one duck',
    [
      'On a managing terminal, open the duck, then Device settings → Connect another device. Share the link privately or use its eight-digit code. Both expire after five minutes and share one redemption.',
      'Open the link or choose Add a duck on the other terminal. Check the name and short ID. Request access, then approve that specific terminal on the manager. Repeat for each duck.',
      'Removing a duck clears this terminal’s access. A manager can revoke one guest without affecting the others. If the manager is lost, use SSH recovery on the local network. Uninstalling the service disconnects all terminals.',
      'To rehearse, open the demo and create an invitation. Use a private window for the guest. The yellow sandbox label distinguishes simulated access.',
    ],
  ],
  [
    'controls',
    'Control and stop',
    [
      'Take control only with clear space and a fresh view. Check the pose, return HOME if necessary and enable walking. Select the driving area to use WASD, Q/E and the arrow keys. On touch screens, turn the phone sideways and use the two sticks.',
      'Releasing an input requests zero speed. Stop ends Farm behavior and requests a hold. HOME changes posture. Torque off removes support. Always hold the duck before switching off torque.',
      'Stop does not replace a hardware emergency stop. It cannot force another controller to release. If the stop is unconfirmed, check in person. All real motion writes remain locked in this preview.',
    ],
  ],
  [
    'gamepad',
    'GameSir Nova 2 Lite',
    [
      'Pair to the duck’s ZERO, not to the viewing phone. Support the duck, end activities and verify torque is off first. On a powered-off controller hold A + HOME. Release when the light flashes.',
      'For slow yellow flashes, hold HOME and the small capture key directly below it for about three seconds. Scan on fast flash and check the displayed name and address ending.',
      'Check Bluetooth, physical HID, virtual input and the control service separately. Use reconnect before repair. Power up the duck before pressing HOME on a remembered controller.',
      'With a verified V377 setup in motion mode, Start returns HOME, then Start enables walking once ready. Double Y toggles exploration. The first Start during exploration exits it. Confirm actual button mapping on hardware.',
    ],
  ],
  [
    'network',
    'Network and video',
    [
      'An authorized native build tries the authenticated local path first. An existing local credential can work without external internet. New web sessions and first-time pairing need connectivity. A guest network can isolate devices even when Wi-Fi names match.',
      'For remote access the Bridge connects outbound. WebRTC tries a direct ICE path, then a relay when configured. Never forward SSH, port 8091 or raw control interfaces. A relay may incur bandwidth charges.',
      'Open the camera explicitly. Close preview to release your subscription. A behavior or another viewer may still use the camera. When safety feedback stalls, release control and investigate before resuming.',
    ],
  ],
  [
    'troubleshooting',
    'Troubleshooting',
    [
      'Offline — check power, address and guest isolation. Inspect Bridge and motion service separately. If the ZERO rebooted after Bluetooth connected, check uptime and power. If only Wi-Fi dropped, try a 5 GHz network.',
      'No video — close competing camera applications, check the relay status and retry. Frozen pose — look at sample age and joint feedback. Unknown firmware stays read only. Do not downgrade or overwrite calibration.',
      'Controller connected but no input — inspect HID, the virtual Xbox input and the motion service. Confirm neutral sticks, HOME and policy readiness. Stop any chorus before repairing Bluetooth.',
      'Chorus needs two prepared, nearby ducks with compatible software, audio banks and free Bluetooth. Other enabled ducks in range can hear the BLE broadcast. The demo models this locally.',
    ],
  ],
  [
    'privacy',
    'Privacy and diagnostics',
    [
      'Each terminal stores its own list. Browser authorization uses device-scoped HttpOnly cookies. Pairing tickets are removed from the address bar on arrival. Do not post a code or link publicly.',
      'SSH passwords are used transiently on the installing device. The connection service retains device grants and revocation state. It does not record video, audio or full robot logs. No microphone is requested.',
      'Review the redacted diagnostic preview before sharing. A report includes versions, sample ages, joint feedback and recent events. It excludes camera frames and credentials. The public demo has separate authorization and storage.',
    ],
  ],
] as const
