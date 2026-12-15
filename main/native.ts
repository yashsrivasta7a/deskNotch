/**
 * A few Win32 calls made straight from the main process (koffi, an FFI with
 * prebuilt binaries), so the hot paths need no PowerShell running beside the
 * app: the foreground-window check (every 300 ms), the battery, and the
 * clipboard's change counter.
 *
 * Everything here is optional. If koffi cannot load (an unexpected Windows
 * build, a packaging problem), `win32()` returns null and each caller falls
 * back to the PowerShell path it had before.
 */

export interface Foreground {
  /** Window class, for the shell and the transient overlays. */
  cls: string
  title: string
  /** Process name without ".exe", like C#'s Process.ProcessName. */
  exe: string
  rect: { left: number; top: number; right: number; bottom: number } | null
  monitor: { left: number; top: number; right: number; bottom: number } | null
  zoomed: boolean
}

export interface Power {
  /** False on a desktop: no system battery. */
  hasBattery: boolean
  charging: boolean
  /** 0–1, or null when Windows does not know. */
  level: number | null
}

export interface Win32 {
  foreground(): Foreground | null
  power(): Power | null
  clipboardSequence(): number
  /** True when the clipboard holds a format that asks history tools to look away (password managers set these). */
  clipboardIsPrivate(): boolean
}

let api: Win32 | null = null
let tried = false

export const win32 = () => api

/** Loads koffi and binds the calls once. Safe to call more than once. */
export async function loadNative(): Promise<Win32 | null> {
  if (tried) return api
  tried = true
  if (process.platform !== 'win32') return null
  try {
    const koffi = (await import('koffi')).default
    const user32 = koffi.load('user32.dll')
    const kernel32 = koffi.load('kernel32.dll')

    const HANDLE = koffi.pointer('HANDLE', koffi.opaque())
    koffi.alias('HWND', HANDLE)
    koffi.alias('HMONITOR', HANDLE)
    koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' })
    const MONITORINFO = koffi.struct('MONITORINFO', { cbSize: 'uint32_t', rcMonitor: 'RECT', rcWork: 'RECT', dwFlags: 'uint32_t' })
    koffi.struct('SYSTEM_POWER_STATUS', {
      ACLineStatus: 'uint8_t',
      BatteryFlag: 'uint8_t',
      BatteryLifePercent: 'uint8_t',
      SystemStatusFlag: 'uint8_t',
      BatteryLifeTime: 'uint32_t',
      BatteryFullLifeTime: 'uint32_t',
    })

    const GetForegroundWindow = user32.func('HWND __stdcall GetForegroundWindow()')
    const GetClassNameW = user32.func('int __stdcall GetClassNameW(HWND hWnd, _Out_ uint16_t *buf, int max)')
    const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(HWND hWnd, _Out_ uint16_t *buf, int max)')
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(HWND hWnd, _Out_ RECT *rect)')
    const IsZoomed = user32.func('bool __stdcall IsZoomed(HWND hWnd)')
    const MonitorFromWindow = user32.func('HMONITOR __stdcall MonitorFromWindow(HWND hWnd, uint32_t flags)')
    const GetMonitorInfoW = user32.func('bool __stdcall GetMonitorInfoW(HMONITOR hMonitor, _Inout_ MONITORINFO *info)')
    const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(HWND hWnd, _Out_ uint32_t *pid)')
    const GetClipboardSequenceNumber = user32.func('uint32_t __stdcall GetClipboardSequenceNumber()')
    const RegisterClipboardFormatW = user32.func('uint32_t __stdcall RegisterClipboardFormatW(const char16_t *name)')
    const IsClipboardFormatAvailable = user32.func('bool __stdcall IsClipboardFormatAvailable(uint32_t format)')

    const OpenProcess = kernel32.func('HANDLE __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)')
    const QueryFullProcessImageNameW = kernel32.func(
      'bool __stdcall QueryFullProcessImageNameW(HANDLE process, uint32_t flags, _Out_ uint16_t *buf, _Inout_ uint32_t *size)',
    )
    const CloseHandle = kernel32.func('bool __stdcall CloseHandle(HANDLE h)')
    const GetSystemPowerStatus = kernel32.func('bool __stdcall GetSystemPowerStatus(_Out_ SYSTEM_POWER_STATUS *status)')

    const text = Buffer.alloc(512)
    const read = (fn: (h: unknown, b: Buffer, n: number) => number, hwnd: unknown) => {
      const n = fn(hwnd, text, 256)
      return n > 0 ? text.toString('utf16le', 0, n * 2) : ''
    }

    /** Process names by pid: a window's process rarely changes, and opening it every 300 ms is waste. */
    const names = new Map<number, string>()
    const exeOf = (pid: number) => {
      const known = names.get(pid)
      if (known !== undefined) return known
      let name = ''
      const handle = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid)
      if (handle) {
        try {
          const buf = Buffer.alloc(1040)
          const size = [520]
          if (QueryFullProcessImageNameW(handle, 0, buf, size)) {
            const full = buf.toString('utf16le', 0, size[0] * 2)
            name = (full.split('\\').pop() ?? '').replace(/\.exe$/i, '')
          }
        } finally {
          CloseHandle(handle)
        }
      }
      if (names.size > 200) names.clear()
      names.set(pid, name)
      return name
    }

    const privateFormats = ['ExcludeClipboardContentFromMonitorProcessing', 'Clipboard Viewer Ignore'].map((name) =>
      RegisterClipboardFormatW(name),
    )

    api = {
      foreground() {
        const hwnd = GetForegroundWindow()
        if (!hwnd) return null
        const cls = read(GetClassNameW, hwnd)
        const title = read(GetWindowTextW, hwnd)
        const info = { cbSize: koffi.sizeof(MONITORINFO), rcMonitor: {}, rcWork: {}, dwFlags: 0 } as unknown as {
          cbSize: number
          rcMonitor: Foreground['monitor']
        }
        const monitor = GetMonitorInfoW(MonitorFromWindow(hwnd, 2 /* MONITOR_DEFAULTTONEAREST */), info) ? info.rcMonitor : null
        const rect = {} as NonNullable<Foreground['rect']>
        const hasRect = GetWindowRect(hwnd, rect)
        const pid = [0]
        GetWindowThreadProcessId(hwnd, pid)
        return { cls, title, exe: pid[0] ? exeOf(pid[0]) : '', rect: hasRect ? rect : null, monitor, zoomed: IsZoomed(hwnd) }
      },
      power() {
        const status = {} as { ACLineStatus: number; BatteryFlag: number; BatteryLifePercent: number }
        if (!GetSystemPowerStatus(status)) return null
        // 128: no system battery; 255: unknown status.
        const hasBattery = status.BatteryFlag !== 128 && status.BatteryFlag !== 255
        return {
          hasBattery,
          charging: status.ACLineStatus === 1,
          level: status.BatteryLifePercent <= 100 ? status.BatteryLifePercent / 100 : null,
        }
      },
      clipboardSequence: () => GetClipboardSequenceNumber(),
      clipboardIsPrivate: () => privateFormats.some((format) => format && IsClipboardFormatAvailable(format)),
    }
    return api
  } catch (error) {
    console.error('[native] koffi unavailable, using the PowerShell fallbacks:', error)
    api = null
    return null
  }
}
