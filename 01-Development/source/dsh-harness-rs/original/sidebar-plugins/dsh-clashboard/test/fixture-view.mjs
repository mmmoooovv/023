/**
 * Loads the captured snapshot and layers on the fields the Host adds at runtime
 * (engine panel, profile list). Those are panel state, not kernel state, so they
 * cannot come from dump-fixture.mjs — but the UI needs them to render.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function loadFixture() {
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixture.json'), 'utf8'));
  const snap = fixture.snapshot;
  snap.source = 'builtin';
  snap.engine.source = 'builtin';
  snap.runDir = 'C:/plugin/run';
  snap.enginePanel = {
    available: true,
    binary: 'C:/plugin/runtime/mihomo.exe',
    source: 'bundled',
    hasBinary: true,
    hasProfile: true,
    running: true,
    pid: 4242,
    version: 'v1.19.32',
    ports: { mixed: 7899, controller: 9099 },
    settings: { logLevel: 'info', ipv6: false },
    uptimeMs: 128000,
    error: '',
    wasRunning: true,
    logTail: [],
  };
  snap.profileList = [
    {
      id: 'fixture-profile',
      name: '测试订阅',
      kind: 'remote',
      url: 'https://example.com/sub.yaml',
      added: Date.now() - 86400000,
      updated: Date.now() - 3600000,
      size: 20480,
      active: true,
      available: true,
    },
  ];
  snap.activeProfile = 'fixture-profile';
  snap.systemProxy = { supported: true, enabled: true, server: '127.0.0.1:7899', ours: true, error: '' };
  return fixture;
}
