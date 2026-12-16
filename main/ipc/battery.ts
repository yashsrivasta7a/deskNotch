/**
 * The battery, for the status card and the "battery low" moments.
 *
 * Chromium restricts navigator.getBattery() in non-HTTPS Electron apps, so
 * the main process reads it: GetSystemPowerStatus through koffi when it
 * loaded (free to call), else a Win32_Battery PowerShell query. The level is
 * polled once a minute while on battery, so the low-battery warnings at 20%
 * and 10% fire as the charge falls, not only when the charger is pulled.
 */
import { BrowserWindow, ipcMain, powerMonitor } from 'electron'
import { execFile } from 'child_process'
import { win32 } from '../native'

export interface BatteryState {
  level: number
  charging: boolean
  supported: boolean
}

let cachedState: BatteryState = { level: 1, charging: true, supported: false }
let poll: ReturnType<typeof setInterval> | null = null

/** Every minute on battery; every five on the charger (only the percentage moves). */
const ON_BATTERY_MS = 60_000
const ON_AC_MS = 5 * 60_000

const viaPowerShell = (): Promise<BatteryState> =>
  new Promise((resolve) => {
    const charging = !powerMonitor.isOnBatteryPower()
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object { "$($_.EstimatedChargeRemaining) $($_.BatteryStatus)" })',
      ],
      { windowsHide: true },
      (_err, stdout) => {
        const line = (stdout ?? '').trim()
        if (!line) return resolve({ level: 1, charging: true, supported: false })
        const [levelStr, statusStr] = line.split(' ')
        const rawLevel = Number(levelStr)
        // BatteryStatus: 2 = on AC (charging or full).
        resolve({
          level: Number.isFinite(rawLevel) ? Math.min(1, Math.max(0, rawLevel / 100)) : 1,
          charging: statusStr === '2' || charging,
          supported: true,
        })
      },
    )
  })

const queryBattery = async (): Promise<BatteryState> => {
  const native = win32()
  if (native) {
    try {
      const power = native.power()
      if (power) {
        cachedState = power.hasBattery
          ? { level: power.level ?? cachedState.level, charging: power.charging, supported: true }
          : { level: 1, charging: true, supported: false }
        return cachedState
      }
    } catch {}
  }
  if (process.platform !== 'win32') return cachedState
  cachedState = await viaPowerShell()
  return cachedState
}

const same = (a: BatteryState, b: BatteryState) =>
  a.supported === b.supported && a.charging === b.charging && Math.round(a.level * 100) === Math.round(b.level * 100)

const broadcastState = async (force = false) => {
  const before = cachedState
  const state = await queryBattery()
  if (!force && same(before, state)) return
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('battery:state', state)
}

/** One poll at a time, at the pace the power source calls for. A desktop is never polled. */
const schedule = () => {
  if (poll) clearInterval(poll)
  poll = null
  if (!cachedState.supported) return
  poll = setInterval(() => void broadcastState(), cachedState.charging ? ON_AC_MS : ON_BATTERY_MS)
}

export function registerBatteryIpc() {
  void queryBattery().then(schedule)

  ipcMain.handle('battery:get', () => queryBattery())

  const changed = () => void broadcastState(true).then(schedule)
  powerMonitor.on('on-battery', changed)
  powerMonitor.on('on-ac', changed)
  // Waking from sleep: the charge may have moved a long way.
  powerMonitor.on('resume', changed)
}

export function stopBatteryIpc() {
  if (poll) clearInterval(poll)
  poll = null
}
