/**
 * Media: sending the transport keys, and jumping to whatever is playing.
 *
 * The SMTC library only observes, so play, pause and skip go out as the
 * system media keys — the same ones a keyboard sends, which every player
 * honours whether or not it has focus.
 */
import { ipcMain } from 'electron'
import { type ChildProcess, execFile, spawn } from 'child_process'

const MEDIA_KEYS = { 'play-pause': 0xb3, next: 0xb0, previous: 0xb1 } as const
type MediaKey = keyof typeof MEDIA_KEYS

export const USER32 = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@
`

/**
 * One PowerShell kept alive for media commands: starting a fresh one costs a
 * third of a second, which is the difference between a button and a lag.
 *
 * It reads one command per line:
 * - `key|<vk>`: taps a media key, which every player honours.
 * - `ctl|<app id>|<play-pause|next|previous|seek>|<seconds>`: controls that
 *   one player through Windows' media sessions (WinRT), so the notch can
 *   drive the player it shows even when another one has the media keys, and
 *   seek. If that player is gone, or WinRT cannot be reached, it falls back
 *   to the media key.
 */
let mediaServer: ChildProcess | null = null

const SERVER = `${USER32}
$mgr = $null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  function Await($op, [Type]$type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if ($task.Wait(4000)) { $task.Result } else { $null } }
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
} catch { $mgr = $null }
function Tap([byte]$vk) { [W]::keybd_event($vk, 0, 0, [UIntPtr]::Zero); [W]::keybd_event($vk, 0, 2, [UIntPtr]::Zero) }
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $p = $line.Split('|')
  if ($p[0] -eq 'key') { Tap ([byte]$p[1]); continue }
  if ($p[0] -ne 'ctl') { continue }
  $done = $false
  try {
    if ($mgr) {
      $s = $mgr.GetSessions() | Where-Object { $_.SourceAppUserModelId -eq $p[1] } | Select-Object -First 1
      if ($s) {
        switch ($p[2]) {
          'play-pause' { $done = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
          'next' { $done = Await ($s.TrySkipNextAsync()) ([bool]) }
          'previous' { $done = Await ($s.TrySkipPreviousAsync()) ([bool]) }
          'seek' { $null = Await ($s.TryChangePlaybackPositionAsync([long]([double]$p[3] * 10000000))) ([bool]); $done = $true }
        }
      }
    }
  } catch { $done = $false }
  if (-not $done) {
    switch ($p[2]) { 'play-pause' { Tap 0xB3 } 'next' { Tap 0xB0 } 'previous' { Tap 0xB1 } }
  }
}`

const command = (line: string) => {
  if (process.platform !== 'win32') return
  if (!mediaServer || mediaServer.exitCode !== null) {
    mediaServer = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SERVER], {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    })
    mediaServer.on('exit', () => {
      mediaServer = null
    })
  }
  mediaServer.stdin?.write(`${line}\n`)
}

const pressKey = (code: number) => command(`key|${code}`)

/** App ids come from Windows' media sessions; only these characters ever appear in them. */
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w.!\-]+$/.test(id) && id.length < 260

/** Brings the first visible window of an exe forward, maximised. Best effort:
 *  Windows may refuse to hand focus to another process, in which case the
 *  window still flashes on the taskbar. */
const raiseExe = (name: string) =>
  new Promise<void>((resolve) => {
    const script = `${USER32}
$p = Get-Process -Name "${name}" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) { [W]::ShowWindow($p.MainWindowHandle, 3) | Out-Null; [W]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }
`
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, () => resolve())
  })

export function registerMediaIpc() {
  ipcMain.handle('media:key', (_event, key: MediaKey) => {
    if (key in MEDIA_KEYS) pressKey(MEDIA_KEYS[key])
  })

  // The player the notch shows, by its app id: falls back to the media key in the server.
  ipcMain.handle('media:control', (_event, sourceAppId: unknown, action: unknown, seconds?: unknown) => {
    if (!validId(sourceAppId)) return
    if (action === 'seek') {
      const at = Number(seconds)
      if (Number.isFinite(at) && at >= 0) command(`ctl|${sourceAppId}|seek|${at.toFixed(3)}`)
      return
    }
    if (action === 'play-pause' || action === 'next' || action === 'previous') command(`ctl|${sourceAppId}|${action}|0`)
  })

  ipcMain.handle('media:focus', async (_event, sourceAppId: string) => {
    if (!validId(sourceAppId)) return
    if (sourceAppId.includes('!')) {
      // A Store app (Spotify from the Store, say): the shell activates it by its AUMID.
      spawn('explorer.exe', [`shell:AppsFolder\\${sourceAppId}`], { detached: true, stdio: 'ignore' }).unref()
      return
    }
    await raiseExe(sourceAppId.replace(/\.exe$/i, ''))
  })
}

export function stopMediaIpc() {
  mediaServer?.kill()
  mediaServer = null
}
