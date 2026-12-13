/**
 * Save a generated file for the user.
 * - Standalone app / dev server: ordinary browser download.
 * - Hosted in Claude (sandboxed frame): uses the platform `downloads`
 *   capability. It does not accept .wav, so audio is wrapped in a .zip
 *   (uncompressed — audio is unchanged byte for byte).
 */
import { createZip } from './core/zip';

interface ClaudeDownloads {
  save(req: { filename: string; data: Blob | ArrayBuffer | string | Uint8Array }): Promise<{ status: string }>;
}
interface ClaudeHost {
  use(name: 'downloads'): Promise<ClaudeDownloads | null>;
}

const host = (): ClaudeHost | undefined => (window as unknown as { claude?: ClaudeHost }).claude;

/** True when running inside the Claude artifact frame. */
export const hosted = () => typeof host()?.use === 'function';

const HOST_OK = /\.(json|zip|txt|csv|mp3|png|jpg)$/i;

export interface SaveFile {
  name: string;
  data: Uint8Array;
}

/**
 * Save one or more files. Several files, or a type the host refuses, are
 * bundled as `${bundleName}.zip`. Returns a human-readable description.
 */
export async function saveFiles(files: SaveFile[], bundleName: string): Promise<string> {
  const h = host();
  const needZip = files.length > 1 || (h && !HOST_OK.test(files[0].name));
  const out = needZip ? { name: `${bundleName}.zip`, data: createZip(files.map((f) => ({ name: f.name, data: f.data }))) } : files[0];
  if (h) {
    const d = await h.use('downloads');
    if (!d) throw new Error('Downloads are not available in this view. Open the app in a browser tab to export.');
    try {
      await d.save({ filename: out.name, data: out.data.slice() });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'declined') throw new Error('Download cancelled.');
      throw new Error((e as { message?: string }).message || `Download failed (${code ?? 'unknown'})`);
    }
  } else {
    const url = URL.createObjectURL(new Blob([out.data.slice()]));
    const a = document.createElement('a');
    a.href = url;
    a.download = out.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return needZip ? `${out.name} (${files.length} file${files.length > 1 ? 's' : ''} inside)` : out.name;
}
