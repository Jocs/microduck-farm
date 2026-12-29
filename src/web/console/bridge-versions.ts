// Match exact Bridge releases. An unfamiliar build must not inherit a maintenance
// operation or a diagnosis from the closest version number.
export const enrollmentTarget = '0.4.6'
const remotePermitVersions = ['0.4.1', '0.4.2', '0.4.3', '0.4.4', '0.4.5']
const enrollmentUpgrades = new Set([
  '0.2.0',
  '0.2.1',
  '0.3.0',
  '0.3.1',
  '0.3.2',
  '0.4.0',
  ...remotePermitVersions,
])

export function canUpgradeForEnrollment(bridge: string) {
  return enrollmentUpgrades.has(bridge)
}

export function supportsSupplyDetails(bridge: string) {
  return bridge === enrollmentTarget || enrollmentUpgrades.has(bridge)
}

// Once the duck is idle, 0.3.0 and 0.3.1 show their upgrade notice to
// any local pilot. Later releases show it only to the managing Mac.
export function idleUpgradeReason(bridge: string, macManager: boolean) {
  if (bridge === '0.3.0') return 'Upgrade to Bridge 0.4.6 to fix sit/stand and add left kicks.'
  if (bridge === '0.3.1')
    return 'Upgrade to Bridge 0.4.6 to see voltage and servo temperature when protection ends control.'
  if (!macManager) return
  if (bridge === '0.3.2') return 'Upgrade to Bridge 0.4.6 for independent iOS control.'
  if (bridge === '0.4.0') return 'Upgrade to Bridge 0.4.6 for Mac and iPhone pairing.'
  if (remotePermitVersions.includes(bridge))
    return 'Upgrade to Bridge 0.4.6 to restrict control to the authenticated LAN.'
}
