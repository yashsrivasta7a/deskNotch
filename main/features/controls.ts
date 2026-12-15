/**
 * Feature: quick controls in the notch: volume, mute, which speakers or
 * headphones play, microphone mute, and screen brightness.
 *
 * Windows' Core Audio (the same COM interfaces its own volume flyout uses)
 * and the monitor's WMI brightness, driven by one PowerShell that starts
 * when the Controls view opens and stops a minute after it was last used.
 * Each line in is a command; each line out is the state after it, as JSON.
 *
 * Switching the default output uses IPolicyConfig, which Windows does not
 * document but every audio switcher (EarTrumpet, SoundSwitch) relies on.
 * Brightness works on built-in laptop screens; external monitors don't
 * offer it through Windows, so the slider hides there.
 */
import { ipcMain } from 'electron'
import { type ChildProcess, spawn } from 'child_process'

export interface Controls {
  /** 0–1 */
  volume: number | null
  muted: boolean | null
  /** null: no microphone. */
  micMuted: boolean | null
  outputId: string | null
  outputs: { id: string; name: string }[]
  /** 0–100, or null where the screen does not offer it. */
  brightness: number | null
}

const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
# Names (devices) in any language: PowerShell writes the OEM code page otherwise.
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float level, Guid context);
  int j();
  int GetMasterVolumeLevelScalar(out float level);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid context);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid id, int clsCtx, IntPtr activationParams, out IAudioEndpointVolume volume);
  int OpenPropertyStore(int access, out IntPtr store);
  int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  int GetState(out int state);
}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int f();
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }

[Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig {
  int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j();
  int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int role);
}
[ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class CPolicyConfigClient { }

public static class DnAudio {
  static IMMDevice Device(int flow) {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
    IMMDevice device;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(flow, 1, out device));
    return device;
  }
  static IAudioEndpointVolume Volume(int flow) {
    var id = typeof(IAudioEndpointVolume).GUID;
    IAudioEndpointVolume volume;
    Marshal.ThrowExceptionForHR(Device(flow).Activate(ref id, 23, IntPtr.Zero, out volume));
    return volume;
  }
  public static float GetVolume() { float v; Marshal.ThrowExceptionForHR(Volume(0).GetMasterVolumeLevelScalar(out v)); return v; }
  public static void SetVolume(float v) { Marshal.ThrowExceptionForHR(Volume(0).SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, v)), Guid.Empty)); }
  public static bool GetMute(int flow) { bool m; Marshal.ThrowExceptionForHR(Volume(flow).GetMute(out m)); return m; }
  public static void SetMute(int flow, bool m) { Marshal.ThrowExceptionForHR(Volume(flow).SetMute(m, Guid.Empty)); }
  public static string DefaultId(int flow) { string id; Marshal.ThrowExceptionForHR(Device(flow).GetId(out id)); return id; }
  public static void SetDefault(string id) {
    var policy = (IPolicyConfig)(new CPolicyConfigClient());
    for (int role = 0; role < 3; role++) Marshal.ThrowExceptionForHR(policy.SetDefaultEndpoint(id, role));
  }
}
'@

function Outputs {
  @(Get-PnpDevice -Class AudioEndpoint -PresentOnly | Where-Object { $_.Status -eq 'OK' } | ForEach-Object {
    $id = $_.InstanceId.Substring($_.InstanceId.LastIndexOf([char]92) + 1)
    if ($id.StartsWith('{0.0.0.')) { @{ id = $id.ToLower(); name = $_.FriendlyName } }
  })
}
$script:outputs = $null
$script:brightness = $null
function Brightness {
  $script:brightness = $null
  try { $b = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1; if ($b) { $script:brightness = [int]$b.CurrentBrightness } } catch {}
}
function State {
  $s = @{ volume = $null; muted = $null; micMuted = $null; outputId = $null; brightness = $script:brightness }
  try { $s.volume = [math]::Round([DnAudio]::GetVolume(), 3); $s.muted = [DnAudio]::GetMute(0) } catch {}
  try { $s.micMuted = [DnAudio]::GetMute(1) } catch {}
  try { $s.outputId = ([DnAudio]::DefaultId(0)).ToLower() } catch {}
  if ($null -eq $script:outputs) { $script:outputs = Outputs }
  $s.outputs = $script:outputs
  [Console]::Out.WriteLine(($s | ConvertTo-Json -Compress -Depth 4)); [Console]::Out.Flush()
}
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $p = $line.Split('|')
  try {
    switch ($p[0]) {
      'volume' { [DnAudio]::SetVolume([float]::Parse($p[1], [Globalization.CultureInfo]::InvariantCulture)) }
      'mute' { [DnAudio]::SetMute(0, $p[1] -eq '1') }
      'micmute' { [DnAudio]::SetMute(1, $p[1] -eq '1') }
      'output' { [DnAudio]::SetDefault($p[1]) }
      'brightness' {
        $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
        if ($m) { Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]0; Brightness = [byte][int]$p[1] } | Out-Null; $script:brightness = [int]$p[1] }
      }
      # The screen's brightness is a slow WMI query: read only when the view opens,
      # not after every volume step (that made the volume slider lag).
      'state' { Brightness }
      'devices' { $script:outputs = Outputs }
    }
  } catch {}
  State
}
`

let server: ChildProcess | null = null
let idle: ReturnType<typeof setTimeout> | undefined
const waiting: ((state: Controls | null) => void)[] = []
let last: Controls | null = null

const stop = () => {
  server?.kill()
  server = null
  for (const resolve of waiting.splice(0)) resolve(null)
}

const ensure = () => {
  if (server && server.exitCode === null) return server
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  server = child
  let buffer = ''
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim().startsWith('{')) continue
      try {
        const raw = JSON.parse(line)
        last = {
          volume: typeof raw.volume === 'number' ? raw.volume : null,
          muted: typeof raw.muted === 'boolean' ? raw.muted : null,
          micMuted: typeof raw.micMuted === 'boolean' ? raw.micMuted : null,
          outputId: typeof raw.outputId === 'string' ? raw.outputId : null,
          // One device comes out of ConvertTo-Json as an object, not a list.
          outputs: (Array.isArray(raw.outputs) ? raw.outputs : raw.outputs ? [raw.outputs] : []).filter(
            (o: { id?: unknown; name?: unknown }) => typeof o?.id === 'string' && typeof o?.name === 'string',
          ),
          brightness: typeof raw.brightness === 'number' ? raw.brightness : null,
        }
      } catch {
        continue
      }
      waiting.shift()?.(last)
    }
  })
  child.on('exit', () => {
    if (server === child) server = null
    for (const resolve of waiting.splice(0)) resolve(last)
  })
  return child
}

/** Sends one command and waits for the state after it. */
const run = (line: string): Promise<Controls | null> => {
  if (process.platform !== 'win32') return Promise.resolve(null)
  clearTimeout(idle)
  idle = setTimeout(stop, 60_000)
  const child = ensure()
  return new Promise((resolve) => {
    waiting.push(resolve)
    child.stdin?.write(`${line}\n`)
  })
}

const OUTPUT_ID = /^\{[0-9a-f.]+\}\.\{[0-9a-f-]+\}$/i

export function registerControlsIpc() {
  ipcMain.handle('controls:get', () => run('state'))
  ipcMain.handle('controls:devices', () => run('devices'))
  ipcMain.handle('controls:set', (_event, what: unknown, value: unknown) => {
    switch (what) {
      case 'volume': {
        const v = Number(value)
        return Number.isFinite(v) ? run(`volume|${Math.min(1, Math.max(0, v)).toFixed(3)}`) : last
      }
      case 'mute':
        return run(`mute|${value ? 1 : 0}`)
      case 'micMuted':
        return run(`micmute|${value ? 1 : 0}`)
      case 'output':
        return typeof value === 'string' && OUTPUT_ID.test(value) ? run(`output|${value}`) : last
      case 'brightness': {
        const b = Math.round(Number(value))
        return Number.isFinite(b) ? run(`brightness|${Math.min(100, Math.max(0, b))}`) : last
      }
      default:
        return last
    }
  })
}

export function stopControls() {
  clearTimeout(idle)
  stop()
}
