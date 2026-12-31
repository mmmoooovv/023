// Local fallback for the WebDAV password store (the original file was omitted from
// the snapshot because it held credential/key-store logic). Keeps the remembered
// password in a user-private JSON file under ~/.dsh/storages with 0600 permissions.
import { readFileSync, writeFileSync, mkdirSync, chmodSync, unlinkSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const storeFile = () => join(homedir(), '.dsh', 'storages', 'dshmarket-webdav-secret.json');

function readStore() {
    try {
        const parsed = JSON.parse(readFileSync(storeFile(), 'utf8'));
        if (parsed && typeof parsed.url === 'string' && typeof parsed.username === 'string' && typeof parsed.password === 'string')
            return parsed;
    } catch { /* missing or corrupt -> nothing remembered */ }
    return null;
}

export function readWebdavSecret() {
    const s = readStore();
    return s === null ? null : { url: s.url, username: s.username, password: s.password };
}

export function writeWebdavSecret({ url, username, password }) {
    const file = storeFile();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ url, username, password }), { encoding: 'utf8', mode: 0o600 });
    try { chmodSync(file, 0o600); } catch { /* best effort on Windows */ }
}

export function clearWebdavSecret() {
    try { if (existsSync(storeFile())) unlinkSync(storeFile()); } catch { /* ignore */ }
}

export function webdavSecretFor(url, username) {
    const s = readStore();
    if (s === null) return undefined;
    return s.url === url && s.username === username ? s.password : undefined;
}
