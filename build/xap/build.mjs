// Writes dist/clipboard-kit.xap: AppManifest.xaml, then WebClipboardKit.dll.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSEMBLY_NAME, appManifest, buildAssembly } from './app.mjs';
import { utf8 } from './bytes.mjs';
import { zip } from './zip.mjs';

export const XAP_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'clipboard-kit.xap');

export function buildXap() {
    return zip([
        { name: 'AppManifest.xaml', data: utf8(appManifest()) },
        { name: ASSEMBLY_NAME + '.dll', data: buildAssembly() },
    ]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const xap = buildXap();
    mkdirSync(dirname(XAP_PATH), { recursive: true });
    writeFileSync(XAP_PATH, xap);
    console.log(`${XAP_PATH}: ${xap.length} bytes`);
}
