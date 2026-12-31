/**
 * dsh-redteam-swarm — host half.
 *
 * Serves the 023 red-team swarm manifest (4 squads / 21 projects + existing assets)
 * and a live clone-status probe over the local loopback webServer:
 *
 *   GET /dsh-redteam-swarm/                 health probe
 *   GET /dsh-redteam-swarm/api/manifest     squads + projects with live clone status
 *   GET /dsh-redteam-swarm/api/overview     per-squad counts (total / cloned)
 *   GET /dsh-redteam-swarm/api/playbooks   task-assignment playbooks (jailbreak / reverse / pentest)
 *
 * Read-only: never touches credentials, keys or the runtime profile.
 *
 * @module dsh-redteam-swarm
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "dsh-redteam-swarm";

export const inject = ["webServer"];

const ROUTE = "/dsh-redteam-swarm";
const HERE = path.dirname(fileURLToPath(import.meta.url));

function findRoot023() {
  if (process.env.DSH_SWARM_ROOT) return process.env.DSH_SWARM_ROOT;
  let dir = HERE;
  for (let i = 0; i < 12; i++) {
    if (
      fs.existsSync(path.join(dir, "01-Development", "source")) &&
      fs.existsSync(path.join(dir, "02-Engineering"))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const pointer = path.join(HERE, "root023.txt");
  if (fs.existsSync(pointer)) {
    const value = fs.readFileSync(pointer, "utf8").trim();
    if (value) return value;
  }
  return path.resolve(HERE, "../../../../..");
}

const ROOT_023 = findRoot023();

function readManifest() {
  const raw = fs.readFileSync(path.join(HERE, "swarm.manifest.json"), "utf8");
  return JSON.parse(raw);
}

function cloneRoot(manifest) {
  return path.join(ROOT_023, manifest.clone_root || "01-Development/source/swarm");
}

function projectDir(manifest, project) {
  return path.join(cloneRoot(manifest), project.id);
}

function probeProject(manifest, project) {
  try {
    return fs.statSync(projectDir(manifest, project)).isDirectory();
  } catch {
    return false;
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function manifestWithStatus(manifest) {
  return {
    ...manifest,
    squads: manifest.squads.map((squad) => ({
      ...squad,
      projects: squad.projects.map((project) => ({
        ...project,
        localPath: path.relative(ROOT_023, projectDir(manifest, project)).split(path.sep).join("/"),
        cloned: probeProject(manifest, project),
      })),
    })),
  };
}

function overviewOf(manifest) {
  return {
    ok: true,
    root: ROOT_023,
    squads: manifest.squads.map((squad) => {
      const cloned = squad.projects.filter((p) => probeProject(manifest, p)).length;
      return {
        id: squad.id,
        label: squad.label,
        tag: squad.tag,
        mission: squad.mission,
        total: squad.projects.length,
        cloned,
      };
    }),
    assets: manifest.assets.map((a) => ({
      id: a.id,
      kind: a.kind,
      label: a.label,
      role: a.role,
      present: fs.existsSync(path.resolve(ROOT_023, a.path)),
    })),
    playbooks: manifest.playbooks.map((p) => ({ id: p.id, title: p.title, steps: p.steps.length })),
  };
}

export function handle(req, res) {
  const rawUrl = String(req.url || "/");
  const qIndex = rawUrl.indexOf("?");
  let pathname = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
  if (pathname.startsWith(ROUTE)) pathname = pathname.slice(ROUTE.length) || "/";

  try {
    if (pathname === "/" || pathname === "/api/health") {
      const manifest = readManifest();
      sendJson(res, 200, {
        ok: true,
        plugin: name,
        version: manifest.version,
        squads: manifest.squads.length,
        projects: manifest.squads.reduce((n, s) => n + s.projects.length, 0),
      });
      return;
    }
    if (pathname === "/api/manifest" && req.method === "GET") {
      sendJson(res, 200, { ok: true, ...manifestWithStatus(readManifest()) });
      return;
    }
    if (pathname === "/api/overview" && req.method === "GET") {
      sendJson(res, 200, overviewOf(readManifest()));
      return;
    }
    if (pathname === "/api/playbooks" && req.method === "GET") {
      sendJson(res, 200, { ok: true, playbooks: readManifest().playbooks });
      return;
    }
    sendJson(res, 404, { ok: false, error: "unknown route", path: pathname });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: String(err?.message || err) });
  }
}

export function apply(ctx) {
  const mount = () => {
    const dispose = ctx.webServer.register({
      kind: "prefix",
      path: ROUTE,
      handler: (req, res) => handle(req, res),
    });
    return () => {
      try {
        dispose();
      } catch {
        /* already disposed */
      }
    };
  };

  if (typeof ctx.effect === "function") ctx.effect(mount);
  else mount();
}
