import { expect, type Page, test } from '@playwright/test'

// Exercise the native UI without a network connection to any device.
async function preflight(
  page: Page,
  access:
    | 'password'
    | 'denied'
    | 'privileged'
    | 'busy'
    | 'prompt'
    | 'upgrade'
    | 'unchanged'
    | 'walking'
    | 'repair',
) {
  await page.addInitScript((access) => {
    const update = ['upgrade', 'unchanged', 'walking'].includes(access)
    const repair = access === 'repair'
    const probe = {
      macPilotAvailable: access === 'upgrade' || repair,
      os: 'linux',
      arch: 'arm64',
      freeMB: 320,
      systemd: 257,
      firmware: 'control.141',
      app: '1.0.377',
      bridge: update ? '0.1.1' : repair ? '0.2.1' : '',
      active: update || repair,
      previous: false,
      motion: true,
      phase: 'control',
      owner:
        access === 'busy' ? 'GameSir' : access === 'walking' ? 'Walking policy enabled' : 'Unknown owner',
      diagnostic: '',
      supported: true,
      privileged: access === 'privileged' || access === 'prompt',
      sudoAvailable: access !== 'denied',
      target: update || repair ? '0.2.1' : 'fixture',
    }
    let counter = 0
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        transformCallback: () => ++counter,
        invoke: async (
          cmd: string,
          args: { op?: string; confirmed?: boolean; sudoPassword?: string; macPilot?: boolean },
        ) => {
          if (cmd === 'check_host') return { user: 'test', ip: '192.0.2.5', fingerprint: 'test key' }
          if (cmd === 'sign_in' && !('sudoPassword' in args)) return probe
          if (cmd === 'end_maintenance') {
            document.documentElement.dataset.maintenance = 'closed'
            return
          }
          if (cmd !== 'maintain') throw new Error('Unexpected command')
          if (args.op === 'probe' && !('sudoPassword' in args)) return probe
          if (repair) {
            if (
              !args.confirmed ||
              args.op !== 'repair' ||
              args.sudoPassword !== 'temporary-repair' ||
              args.macPilot !== true
            )
              throw new Error('Expected a single confirmed repair with Mac enrollment')
            return { status: probe, message: 'Healthy' }
          }
          if (update) {
            if ((args.macPilot === true) !== (access === 'upgrade'))
              throw new Error('Unexpected Mac control enrollment')
            if (!args.confirmed || args.op !== 'upgrade' || args.sudoPassword !== 'temporary-upgrade')
              throw new Error('Expected only a confirmed upgrade with a single authorization')
            return {
              status: {
                ...probe,
                bridge: access === 'unchanged' ? probe.bridge : probe.target,
                previous: true,
              },
              message: 'Healthy',
            }
          }
          if (!args.confirmed || !['install', 'bind'].includes(args.op || ''))
            throw new Error('Not authorized')
          if (access === 'privileged' && 'sudoPassword' in args) throw new Error('Unexpected password')
          if (access === 'prompt' && !('sudoPassword' in args))
            throw 'This operation requires a sudo password.'
          if (
            (access === 'password' || access === 'prompt') &&
            args.sudoPassword !== 'temporary-' + args.op
          )
            throw new Error(
              'sudo authorization failed. Check the password and account permissions on the duck.',
            )
          if (args.op === 'bind') return { id: 'a'.repeat(32) }
          return { status: { ...probe, active: true, bridge: 'fixture' }, message: 'Healthy' }
        },
      },
    })
  }, access)
  await page.goto('/app')
  await page.getByRole('button', { name: 'Connect nearby' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByRole('checkbox').check()
  await modal.getByLabel('SSH user and local IP').fill('test@192.0.2.5')
  await modal.getByRole('button', { name: 'Check identity' }).click()
  const trust = modal.getByRole('checkbox', { name: /Trust this verified/ })
  const ssh = modal.getByLabel('SSH password')
  await expect(ssh).toBeDisabled()
  await expect(ssh).toHaveAttribute('placeholder', 'Verify the host above first')
  await trust.check()
  await expect(ssh).toHaveAttribute('placeholder', 'Enter the duck’s SSH password')
  await ssh.fill('discard')
  await trust.uncheck()
  await expect(ssh).toHaveValue('')
  await trust.check()
  await ssh.fill('fixture-ssh')
  await modal.getByRole('button', { name: 'Run preflight' }).click()
  await expect(modal).toHaveAccessibleName('Installation check')
  return modal
}

test('upgrading confirms the active version and closes SSH without pairing', async ({ page }) => {
  for (const access of ['walking', 'unchanged', 'upgrade'] as const) {
    const isolated = await page.context().newPage()
    const modal = await preflight(isolated, access)
    await expect(modal).toContainText('0.1.1 → 0.2.1')
    const update = modal.getByRole('button', { name: 'Upgrade Bridge' })
    if (access === 'walking') {
      await expect(update).toBeDisabled()
      await expect(modal).toContainText('Walking policy enabled')
    } else {
      await update.click()
      await expect(update).toBeDisabled()
      const sudo = modal.getByLabel('sudo password on the duck')
      await expect(sudo).toBeDisabled()
      const confirmed = modal.getByRole('checkbox', { name: /I am on site/ })
      if (access === 'upgrade') {
        const pilot = modal.getByRole('checkbox', { name: 'Enable on-site controls from this Mac' })
        await expect(pilot).not.toBeChecked()
        await confirmed.check()
        await sudo.fill('discard')
        await pilot.check()
        await expect(confirmed).not.toBeChecked()
        await expect(sudo).toBeDisabled()
      }
      await confirmed.check()
      await expect(sudo).toHaveValue('')
      await sudo.fill('temporary-upgrade')
      await update.click()
      if (access === 'unchanged') {
        await expect(modal.getByRole('alert')).toContainText('version unconfirmed')
        await expect(modal).toHaveAccessibleName('Installation check')
      } else {
        await expect(modal).toHaveAccessibleName('Bridge updated')
        await expect(modal).toContainText('Bridge 0.2.1 · Online')
        await expect(modal.locator('input[type=password]')).toHaveCount(0)
        await expect(isolated.locator('html')).toHaveAttribute('data-maintenance', 'closed')
        await expect(modal.getByRole('button', { name: 'Pair this terminal' })).toHaveCount(0)
        await modal.getByRole('button', { name: 'Done' }).click()
        await expect(modal).toHaveCount(0)
      }
    }
    await isolated.close()
  }
})

test('same-version repair can enroll the Mac without pairing or enabling control automatically', async ({
  page,
}) => {
  const dialog = await preflight(page, 'repair')
  await expect(dialog.getByRole('button', { name: 'Upgrade Bridge' })).toHaveCount(0)
  const repair = dialog.getByRole('button', { name: 'Repair Bridge' })
  await repair.click()
  const enrollment = dialog.getByRole('checkbox', { name: 'Enable on-site controls from this Mac' })
  await expect(enrollment).not.toBeChecked()
  await enrollment.check()
  await expect(repair).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /I am on site/ }).check()
  const password = dialog.getByLabel('sudo password on the duck')
  await expect(password).toHaveValue('')
  await password.fill('temporary-repair')
  await repair.click()
  await expect(dialog.getByRole('status')).toContainText('Healthy')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.locator('input[type=password]')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-maintenance', 'closed')
})

test('one-time sudo is cleared on cancel, suspension, bad password and successful installation', async ({
  page,
}) => {
  const modal = await preflight(page, 'password')
  const install = modal.getByRole('button', { name: 'Install Bridge' })
  const sudo = modal.getByLabel('sudo password on the duck')
  const consent = modal.getByRole('checkbox')
  await expect(modal).toContainText('Verify with sudo')
  await install.click()
  await expect(sudo).toBeDisabled()
  await expect(sudo).toHaveAttribute('placeholder', 'Confirm the operation above first')
  await expect(modal).toContainText('Input source unknown')
  await consent.check()
  await expect(sudo).toHaveAttribute('placeholder', 'Enter the SSH account’s sudo password')
  await sudo.fill('discard')
  await consent.uncheck()
  await expect(sudo).toHaveValue('')
  await consent.check()
  await sudo.fill('discard')
  await page.evaluate(() => window.dispatchEvent(new Event('farm-suspend')))
  await expect(sudo).toHaveValue('')
  await page.evaluate(() => window.dispatchEvent(new Event('farm-resume')))
  await expect(modal).toHaveAccessibleName('Installation check')
  await install.click()
  await consent.check()
  await sudo.fill('wrong')
  await install.click()
  await expect(modal.getByRole('alert')).toContainText('sudo authorization failed')
  await expect(sudo).toHaveValue('')
  await sudo.fill('temporary-install')
  await install.click()
  const pair = modal.getByRole('button', { name: 'Pair this terminal' })
  await pair.click()
  await expect(consent).not.toBeChecked()
  await expect(sudo).toHaveValue('')
  await consent.check()
  await sudo.fill('temporary-bind')
  await pair.click()
  await expect(modal).toHaveAccessibleName('Name this duck')
  await expect(modal.locator('input[type=password]')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
    /temporary-|fixture-ssh/,
  )
})

test('a command-specific sudo prompt requires a fresh entry even after a privileged preflight', async ({
  page,
}) => {
  const modal = await preflight(page, 'prompt')
  const install = modal.getByRole('button', { name: 'Install Bridge' })
  const sudo = modal.getByLabel('sudo password on the duck')
  await install.click()
  await expect(sudo).toHaveCount(0)
  await modal.getByRole('checkbox').check()
  await install.click()
  await expect(modal.getByRole('alert')).toHaveText('This operation requires a sudo password.')
  await expect(sudo).toBeEnabled()
  await expect(sudo).toHaveValue('')
  await sudo.fill('temporary-install')
  await install.click()
  await expect(modal.getByRole('button', { name: 'Pair this terminal' })).toBeVisible()
})

test('missing sudo and active input block installation, privileged access needs no password', async ({
  page,
}) => {
  for (const access of ['denied', 'busy', 'privileged'] as const) {
    const isolated = await page.context().newPage()
    const modal = await preflight(isolated, access)
    const install = modal.getByRole('button', { name: 'Install Bridge' })
    if (access === 'privileged') {
      await install.click()
      await expect(modal.locator('input[type=password]')).toHaveCount(0)
      await modal.getByRole('checkbox').check()
      await install.click()
      await expect(modal.getByRole('button', { name: 'Pair this terminal' })).toBeVisible()
    } else {
      await expect(install).toBeDisabled()
      await expect(modal).toContainText(
        access === 'busy' ? 'Release the active input' : 'sudo is unavailable',
      )
    }
    await isolated.close()
  }
})
