export const lead =
  'Bring your MicroDucks to the farm, play from anywhere, and pass the controls to a friend.'
export const strap = 'Raise your ducks. Share the fun.'
export const description =
  'Meet Pip and Echo in a browser simulation. See through their eyes, switch ducks, and take turns with a friend. No robot or account required.'
export const nav = [
  ['Demo', '/#demo'],
  ['Play together', '/#share'],
  ['Games', '/#play'],
  ['Get started', '/#start'],
  ['FAQ', '/#faq'],
  ['Docs', '/docs'],
]
export const ticker = [
  'Meet your flock',
  'See through their eyes',
  'Take turns',
  'Chase the dot',
  'Kick a ball',
  'Sing a duet',
]
export const handoff = [
  ['Pick one duck.', 'Create a private invite for Pip.'],
  ['Let your friend in.', 'Check their device and approve the request.'],
  ['Pass the controls.', 'When your friend asks for a turn, release control so they can take over.'],
] as const
export const features = [
  {
    title: 'Meet the flock.',
    text: 'Give each duck a name, see who’s online, and switch from Pip’s camera to Echo’s. Check their 3D poses as they move.',
    scene: 'control',
    label: 'Try the controls',
    href: '/app/demo?panel=control',
    alt: 'Pip’s simulated camera and 3D pose as it turns toward the purple ball',
  },
  {
    title: 'Away from home?',
    text: 'We’re building a way to check in on Pip from your phone while your computer stays off. Real-world testing is still ahead.',
    scene: 'remote',
    label: 'How remote access works',
    href: '/docs#network',
    alt: 'Pip at home and a phone paired only with Pip',
  },
]
export const games = [
  [
    'chorus',
    'Duet',
    'Give Pip the melody and Echo the harmony. Turn up the sound and hear them sing together.',
    'Pip and Echo singing under pink stage lights',
  ],
  [
    'football',
    'Auto soccer',
    'Place the ball and watch Pip line up a shot, pick a foot, and kick.',
    'Pip shooting a ball towards a net',
  ],
  [
    'laser',
    'Laser chase',
    'Drag the red dot. Watch Pip turn its head and follow.',
    'Pip following a red spot across the floor',
  ],
  [
    'explore',
    'Explore',
    'Let Echo wander around obstacles. Take the controls whenever you like.',
    'Echo walking through a pine forest',
  ],
] as const
export const paths = [
  {
    title: 'I’m just curious.',
    text: 'Meet Pip and Echo in your browser. No sign-up or hardware needed.',
    links: [['Try the demo', '/#demo']],
  },
  {
    title: 'I have an invite.',
    text: 'Open the private link or enter your code. Check the duck’s name and ID, then request access.',
    links: [
      ['Enter a code', '/app/add'],
      ['Pairing guide', '/docs#pair'],
    ],
  },
  {
    title: 'I have a MicroDuck.',
    text: 'Check the hardware target and setup guide before you build the app. Real robot movement is still disabled.',
    links: [
      ['Check compatibility', '#compatibility'],
      ['Setup guide', '/docs#install'],
    ],
  },
] as const
export const upstream = [
  ['Microduck', 'https://github.com/pollen-robotics/microduck'],
  ['Microduck-kissqy', 'https://github.com/kissqy/Microduck-kissqy'],
] as const

export const faq = [
  {
    title: 'Meet the farm',
    items: [
      {
        id: 'faq-1',
        question: 'What is MicroDuck Farm?',
        answer:
          'MicroDuck Farm is a digital home for your MicroDuck robots. Give each duck a name, see through its eyes, and let a friend take a turn. You can try it all with simulated ducks in your browser today.',
        links: [],
      },
      {
        id: 'faq-2',
        question: 'Do I need a robot or an account to play?',
        answer:
          'No. Open the demo and pick Pip or Echo. You can look for the purple ball, chase a red dot, or get both ducks singing without signing up or installing anything.',
        links: [['Try the demo', '/#demo', 'Start playing']],
      },
      {
        id: 'faq-3',
        question: 'Am I controlling a real robot in the demo?',
        answer:
          'No. Pip and Echo are simulated, including their camera views and movements. You can practice switching ducks and handing over control. Physical movement is disabled while we test the hardware.',
        links: [],
      },
    ],
  },
  {
    title: 'Play together',
    items: [
      {
        id: 'faq-4',
        question: 'Can a friend play if they don’t own a duck?',
        answer:
          'Yes. In the demo console, select Pip and create a private invite in its device settings. Your friend opens the link or enters the code, then you approve their device. They start in viewing mode and can ask for a turn.',
        links: [['How to invite a friend', '/docs#pair']],
      },
      {
        id: 'faq-5',
        question: 'What can my friend see?',
        answer:
          'An invite for Pip gives their approved device access to Pip alone, including its camera view when available. Echo and any ducks you add later stay private. In the demo, all camera views are simulated.',
        links: [['Privacy', '/docs#privacy', 'Privacy details']],
      },
      {
        id: 'faq-6',
        question: 'Can we both steer the same duck?',
        answer:
          'You take turns. If you’re driving Pip, your friend can request control. Once you agree and Pip stops, your friend can take over. You can ask for the next turn the same way.',
        links: [['Controls and stopping', '/docs#controls']],
      },
      {
        id: 'faq-7',
        question: 'When does my friend’s access end?',
        answer:
          'The invite link and code expire after five minutes and share one use. Once you approve a device, its access lasts beyond those five minutes. To end access, revoke that device in the duck’s settings. Taking back the controls only changes who’s driving.',
        links: [['Manage access', '/docs#pair']],
      },
    ],
  },
  {
    title: 'Your own ducks',
    items: [
      {
        id: 'faq-8',
        question: 'Can I play away from home with my computer turned off?',
        answer:
          'That’s the plan. The connection runs from the duck itself, so your home computer can stay off. The duck needs power and a network connection. Remote driving on real hardware still needs field testing and is disabled in this preview.',
        links: [['Remote access', '/docs#network']],
      },
      {
        id: 'faq-9',
        question: 'Will MicroDuck Farm work with my robot?',
        answer:
          'Our first hardware target is a calibrated kissqy R3 build. We haven’t verified it on a physical robot yet. Compatibility with original Pollen Robotics units and other builds is also unconfirmed. Desktop and mobile downloads aren’t available yet.',
        links: [
          ['Hardware target', '#compatibility'],
          ['Setup guide', '/docs#install'],
        ],
      },
      {
        id: 'faq-10',
        question: 'Can I keep several ducks on my phone and computer?',
        answer:
          'Yes. Pair each duck with each device where you want to see it. If you have Pip and Echo on your computer and pair only Pip with your phone, your phone will show just Pip. Each device keeps its own list and names.',
        links: [['Pair a duck', '/docs#pair']],
      },
    ],
  },
] as const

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
      'As a guest, open the private link or enter the code in Add a duck. Check the duck’s name and short ID, then request access. Wait for approval.',
      'As the manager, match the guest’s terminal ID before approving. They can now view this duck and request control. Their access continues until revoked, even after the invitation expires.',
      'Removing a duck clears this terminal’s access. A manager can revoke one guest without affecting the others. If the manager is lost, use SSH recovery on the local network. Uninstalling the service disconnects all terminals.',
      'To practise, create an invite in the demo console and open its link in a private window. Use demo codes only in the demo console. The regular Add a duck page is for real invitations.',
    ],
  ],
  [
    'controls',
    'Control and stop',
    [
      'Take control only with clear space and a fresh view. Check the pose, return HOME if necessary and enable walking. Select the driving area to use WASD, Q/E and the arrow keys. On touch screens, turn the phone sideways and use the two sticks.',
      'When a friend requests a turn, choose Stop & hand over. Wait for the stop to be confirmed before they drive. The local gamepad takes priority. After a disconnect, check the live view and pose, then take control again.',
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
      'The duck needs power and a network connection. Pair your phone separately with each duck. A home computer can stay off by design. Remote driving on hardware is disabled pending field tests.',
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
