/**
 * The apps used most, for the desk: what Windows itself counts. Explorer keeps
 * a tally per app under UserAssist (the Start menu's "most used" comes from
 * it): launches and time in focus. The top few by focus time, with the name
 * and icon Windows shows for each, from one PowerShell pass, cached a while.
 */
import { ipcMain, shell } from 'electron'
import { execFile, spawn } from 'child_process'
import { UTF8 } from '../powershell'
import fs from 'fs'

export interface TopApp {
  id: string
  name: string
  icon: string | null
}

const USER_ASSIST = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\UserAssist\\{CEBFF5CD-ACE2-4F4F-9178-9926F41749EA}\\Count'

/** Not apps anyone would open from here: the shell, the lock screen, ourselves,
 *  and ids still behind a folder id we do not map (shortcuts). */
const SKIP = /^(UEME_|\{)|com\.devezio\.desknotch|Microsoft\.LockApp|Microsoft\.Windows\.(Explorer|Shell|StartMenu)|DevToolsApp|explorer\.exe$/i

/**
 * Windows writes an exe under a known folder with that folder's id in front:
 * "{6D809377-…}\\Zoom\\bin\\Zoom.exe" is in Program Files. These are the
 * folders apps live in; the others (Start menu and taskbar shortcuts) are left
 * out, since the same app also shows under its exe.
 */
const KNOWN_FOLDERS: Record<string, string | undefined> = {
  '{6D809377-6AF0-444B-8957-A3773F02200E}': process.env.ProgramW6432 ?? process.env.ProgramFiles,
  '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}': process.env['ProgramFiles(x86)'],
  '{905E63B6-C1BF-494E-B29C-65B732D3D21A}': process.env.ProgramFiles,
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}': process.env.SystemRoot && `${process.env.SystemRoot}\\System32`,
  '{F38BF404-1D43-42F2-9305-67DE0B28FC23}': process.env.SystemRoot,
}

/** The id with a known folder's id swapped for its path. */
const resolveFolder = (id: string) => {
  const match = id.match(/^(\{[0-9A-F-]{36}\})(\\.*)$/i)
  const folder = match && KNOWN_FOLDERS[match[1].toUpperCase()]
  return folder ? folder + match[2] : id
}

const rot13 = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(((c <= 'Z' ? 65 : 97) + ((c.charCodeAt(0) - (c <= 'Z' ? 65 : 97) + 13) % 26))))

/** Every app in the tally, by time in focus, most first. */
const usage = () =>
  new Promise<string[]>((resolve) => {
    execFile('reg', ['query', USER_ASSIST], { windowsHide: true, maxBuffer: 8 << 20 }, (error, stdout) => {
      if (error) return resolve([])
      const rows: { id: string; focus: number }[] = []
      for (const line of stdout.split(/\r?\n/)) {
        const match = line.match(/^\s{4}(.+?)\s{4}REG_BINARY\s{4}([0-9A-F]+)$/)
        if (!match) continue
        const data = Buffer.from(match[2], 'hex')
        if (data.length < 16) continue
        const id = resolveFolder(rot13(match[1]))
        const focus = data.readUInt32LE(12)
        if (focus > 60_000 && !SKIP.test(id)) rows.push({ id, focus })
      }
      resolve(rows.sort((a, b) => b.focus - a.focus).map((row) => row.id))
    })
  })

/** Names and icons for app ids (AppUserModelIDs or exe paths), as Windows shows them. */
const DESCRIBE = `$ErrorActionPreference = 'SilentlyContinue'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class AppIcon {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx; public int cy; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int c, ref DIBSECTION ds);
  [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public short bmPlanes, bmBitsPixel; public IntPtr bmBits; }
  [StructLayout(LayoutKind.Sequential)] struct DIBSECTION { public BITMAP dsBm; public int biSize, biWidth, biHeight; public short biPlanes, biBitCount; public int biCompression, biSizeImage, biXPelsPerMeter, biYPelsPerMeter, biClrUsed, biClrImportant; public int f0, f1, f2; public IntPtr dshSection; public int dsOffset; }
  public static string Png(string parsing, int size) {
    IShellItemImageFactory f;
    try { SHCreateItemFromParsingName(parsing, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f); } catch { return null; }
    IntPtr h;
    SIZE s; s.cx = size; s.cy = size;
    if (f.GetImage(s, 0x4, out h) != 0) return null;
    try {
      DIBSECTION ds = new DIBSECTION();
      GetObject(h, Marshal.SizeOf(ds), ref ds);
      using (Bitmap bmp = new Bitmap(ds.dsBm.bmWidth, ds.dsBm.bmHeight, ds.dsBm.bmWidthBytes, PixelFormat.Format32bppPArgb, ds.dsBm.bmBits))
      using (Bitmap copy = new Bitmap(bmp)) {
        if (ds.biHeight > 0) copy.RotateFlip(RotateFlipType.RotateNoneFlipY);
        using (MemoryStream ms = new MemoryStream()) { copy.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray()); }
      }
    } finally { DeleteObject(h); }
  }
}
'@
$ids = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__IDS__')) | ConvertFrom-Json
$names = @{}
(New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items() | ForEach-Object { $names[$_.Path] = $_.Name }
$out = foreach ($id in $ids) {
  $isPath = Test-Path -LiteralPath $id
  $name = if ($names.ContainsKey($id)) { $names[$id] } elseif ($isPath) { $d = (Get-Item -LiteralPath $id).VersionInfo.FileDescription; if ($d) { $d } else { [IO.Path]::GetFileNameWithoutExtension($id) } } else { $null }
  $parsing = if ($isPath) { $id } else { "shell:AppsFolder\\$id" }
  [pscustomobject]@{ id = $id; name = $name; icon = [AppIcon]::Png($parsing, 48) }
}
@($out) | ConvertTo-Json -Compress
`

const describe = (ids: string[]) =>
  new Promise<TopApp[]>((resolve) => {
    const script = DESCRIBE.replace('__IDS__', Buffer.from(JSON.stringify(ids)).toString('base64'))
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', UTF8 + script], { windowsHide: true, maxBuffer: 16 << 20 }, (error, stdout) => {
      if (error || !stdout.trim()) return resolve([])
      try {
        const rows = JSON.parse(stdout)
        resolve(
          (Array.isArray(rows) ? rows : [rows])
            .filter((row) => row.name)
            .map((row) => ({ id: row.id, name: row.name, icon: row.icon ? `data:image/png;base64,${row.icon}` : null })),
        )
      } catch {
        resolve([])
      }
    })
  })

/** Apps with a window open right now, by process name, with their real name
 *  and icon: the picker for which apps the notch shrinks over. */
const RUNNING = `Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path } | Select-Object ProcessName, Path -Unique | ConvertTo-Json -Compress`
// Windows' own processes (Explorer, Settings, input hosts) and overlays are not apps to pick.
const HIDDEN = new Set(['electron', 'desknotch', 'nvidia overlay'])
const isWindowsPart = (path: string) => /^[a-z]:\\windows\\/i.test(path)
const runningApps = () =>
  new Promise<{ exe: string; name: string; icon: string | null }[]>((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', UTF8 + RUNNING], { windowsHide: true }, async (error, stdout) => {
      if (error || !stdout.trim()) return resolve([])
      try {
        const rows = [JSON.parse(stdout)].flat() as { ProcessName: string; Path: string }[]
        const apps = rows.filter((row) => !HIDDEN.has(row.ProcessName.toLowerCase()) && !isWindowsPart(row.Path))
        const named = await describeCached(apps.map((row) => row.Path))
        resolve(
          apps
            .map((row) => {
              const found = named.find((app) => app.id === row.Path)
              return { exe: row.ProcessName, name: found?.name ?? row.ProcessName, icon: found?.icon ?? null }
            })
            .sort((a, b) => a.name.localeCompare(b.name)),
        )
      } catch {
        resolve([])
      }
    })
  })

const COUNT = 12
const FRESH = 30 * 60_000
let cache: { at: number; apps: TopApp[] } | null = null

/** Names and icons already looked up, by id: favourites ask again each time the desk opens. */
const known = new Map<string, TopApp>()

const describeCached = async (ids: string[]) => {
  const missing = ids.filter((id) => !known.has(id))
  if (missing.length) for (const app of await describe(missing)) known.set(app.id, app)
  return ids.flatMap((id) => (known.has(id) ? [known.get(id)!] : []))
}

const topApps = async () => {
  if (cache && Date.now() - cache.at < FRESH) return cache.apps
  // A few spare, for ids that no longer resolve (uninstalled, moved).
  const apps = (await describeCached((await usage()).slice(0, COUNT + 5))).slice(0, COUNT)
  cache = { at: Date.now(), apps }
  return apps
}

/** Every app in the Start menu's list, by name: what favourites are picked from. */
const LIST_ALL = `(New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items() |
  ForEach-Object { [pscustomobject]@{ id = $_.Path; name = $_.Name } } | ConvertTo-Json -Compress`

let installed: { at: number; apps: { id: string; name: string }[] } | null = null

const allApps = () =>
  installed && Date.now() - installed.at < FRESH
    ? Promise.resolve(installed.apps)
    : new Promise<{ id: string; name: string }[]>((resolve) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', UTF8 + LIST_ALL], { windowsHide: true, maxBuffer: 8 << 20 }, (error, stdout) => {
          try {
            const rows = error ? [] : JSON.parse(stdout)
            const apps = (Array.isArray(rows) ? rows : [rows])
              // Names that are really uninstallers, help files or web links are not apps to pin.
              .filter((row) => row.id && row.name && !/uninstall|readme|help|website|documentation/i.test(row.name) && !/^https?:/i.test(row.id))
              .sort((a, b) => a.name.localeCompare(b.name))
            installed = { at: Date.now(), apps }
            resolve(apps)
          } catch {
            resolve([])
          }
        })
      })

/**
 * The Start menu's name for an app, given what ConsentStore calls it: a
 * package family ("5319275A.WhatsAppDesktop_cv1g1gvanyjgm", the id before the
 * "!") or an exe path with "#" for "\". A classic app's id is its path when it
 * has no AppUserModelID of its own, and a bare name ("Brave") when it does, so
 * the exe's own name is tried against the list's names too. Null when nothing
 * matches.
 */
export const nameOf = async (key: string) => {
  const apps = await allApps()
  const exe = key.replace(/#/g, '\\').toLowerCase()
  const bare = exe.split('\\').pop()?.replace(/\.exe$/, '') ?? ''
  return (
    apps.find((app) => app.id.startsWith(`${key}!`) || app.id.toLowerCase() === exe)?.name ??
    apps.find((app) => bare && app.name.toLowerCase() === bare)?.name ??
    null
  )
}

/** Fetches the list ahead of the first lookup, so a name is never waited for. */
export const warmNames = () => void allApps()

export function registerAppsIpc() {
  // Pre-warm the app cache in the background, after start-up has settled:
  // two PowerShells (one compiling C#) at launch alongside the others made the
  // first seconds stutter. An earlier ask (the apps bar opened) runs them anyway.
  setTimeout(() => {
    void allApps()
    void topApps()
  }, 8000)

  ipcMain.handle('apps:top', () => topApps())
  ipcMain.handle('apps:all', () => allApps())
  ipcMain.handle('apps:running', () => runningApps())
  ipcMain.handle('apps:describe', (_event, ids: unknown) =>
    describeCached((Array.isArray(ids) ? ids : []).filter((id): id is string => typeof id === 'string').slice(0, 24)),
  )
  // Only apps this side has listed (most used, or installed) can be launched:
  // nothing arbitrary from the page.
  ipcMain.handle('apps:launch', async (_event, id: unknown) => {
    if (typeof id !== 'string') return
    const listed = cache?.apps.some((app) => app.id === id) || (await allApps()).some((app) => app.id === id)
    if (!listed) return
    if (fs.existsSync(id)) void shell.openPath(id)
    else spawn('explorer.exe', [`shell:AppsFolder\\${id}`], { detached: true, stdio: 'ignore' }).unref()
  })
}

