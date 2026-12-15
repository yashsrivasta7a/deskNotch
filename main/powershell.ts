/**
 * Put in front of every PowerShell script whose output the app reads.
 * Windows PowerShell 5.1 writes to a pipe in the OEM code page (720 on Arabic
 * Windows, 866 on Russian…), while Node reads UTF-8: without this, a Wi-Fi
 * network, a Bluetooth device, an audio device or an app path with letters
 * outside English came back garbled, and a garbled path could not be opened.
 */
export const UTF8 = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; '
