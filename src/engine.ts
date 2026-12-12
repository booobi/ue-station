// Engine discovery from a project's EngineAssociation. No `vscode` import; registry and file access go
// through an injectable EngineHost so this is unit-testable on any machine.
import * as fs from 'fs/promises';
import * as path from 'path';
import { classifyEngineAssociation } from './project';
import { readRegistryValues, type RegistryValues } from './platform/windowsRegistry';

export interface EngineHost {
  platform: NodeJS.Platform;
  /** Values under a registry key; empty when missing or not on Windows. */
  registryValues(key: string): Promise<RegistryValues>;
  /** File contents, or undefined when it cannot be read. */
  readFile(filePath: string): Promise<string | undefined>;
  fileExists(filePath: string): Promise<boolean>;
}

export const REGISTRY_INSTALLED_KEY = 'HKLM\\SOFTWARE\\EpicGames\\Unreal Engine';
export const REGISTRY_BUILDS_KEY = 'HKCU\\Software\\Epic Games\\Unreal Engine\\Builds';
export const LAUNCHER_INSTALLED_DAT = 'C:\\ProgramData\\Epic\\UnrealEngineLauncher\\LauncherInstalled.dat';

export interface EnginePaths {
  /** Engine root: the folder that contains `Engine`. */
  root: string;
  editorExe: string;
  buildBat: string;
  buildVersionFile: string;
}

export type EngineSource = 'override' | 'registry' | 'launcher' | 'sourceBuild' | 'enclosing';

export interface EngineInstall extends EnginePaths {
  source: EngineSource;
  /** Full version from Engine/Build/Build.version, e.g. `5.7.4`. */
  version?: string;
}

/** One place discovery looked, for showing the user why an engine was or was not found. */
export interface EngineSearchStep {
  source: EngineSource;
  detail: string;
}

export type EngineLookup =
  | { found: true; engine: EngineInstall; tried: EngineSearchStep[] }
  | { found: false; reason: string; tried: EngineSearchStep[] };

export interface ProjectRef {
  /** Absolute .uproject path. */
  path: string;
  engineAssociation: string;
}

export function enginePaths(root: string): EnginePaths {
  const engine = path.join(root, 'Engine');
  return {
    root,
    editorExe: path.join(engine, 'Binaries', 'Win64', 'UnrealEditor.exe'),
    buildBat: path.join(engine, 'Build', 'BatchFiles', 'Build.bat'),
    buildVersionFile: path.join(engine, 'Build', 'Build.version'),
  };
}

/** Accept either the engine root or its `Engine` subfolder. */
export function normalizeEngineRoot(p: string): string {
  const resolved = path.resolve(p.trim());
  return path.basename(resolved).toLowerCase() === 'engine' ? path.dirname(resolved) : resolved;
}

/**
 * Find the override for a project in a map keyed by .uproject path or by EngineAssociation value.
 * A path key wins over an association key.
 */
export function pickEngineOverride(
  overrides: Record<string, string> | undefined,
  project: ProjectRef,
): string | undefined {
  if (!overrides) return undefined;
  const target = samePathKey(project.path);
  const assoc = project.engineAssociation.trim();
  let byAssociation: string | undefined;
  for (const [key, value] of Object.entries(overrides)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (key.toLowerCase().endsWith('.uproject')) {
      if (samePathKey(key) === target) return value;
    } else if (assoc && associationsEqual(key, assoc)) {
      byAssociation = value;
    }
  }
  return byAssociation;
}

export interface LauncherInstallation {
  appName: string;
  installLocation: string;
}

export function parseLauncherInstalled(text: string): LauncherInstallation[] {
  try {
    const json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    const list = Array.isArray(json?.InstallationList) ? json.InstallationList : [];
    return list
      .filter((e: any) => typeof e?.AppName === 'string' && typeof e?.InstallLocation === 'string')
      .map((e: any) => ({ appName: e.AppName, installLocation: e.InstallLocation }));
  } catch {
    return [];
  }
}

/** `5.7.4` from Engine/Build/Build.version, or undefined. */
export function parseBuildVersion(text: string): string | undefined {
  try {
    const json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    const parts = [json.MajorVersion, json.MinorVersion, json.PatchVersion];
    if (typeof parts[0] !== 'number' || typeof parts[1] !== 'number') return undefined;
    return parts.filter((n) => typeof n === 'number').join('.');
  } catch {
    return undefined;
  }
}

/**
 * Discovery order:
 * 1. explicit override (a broken override is reported, never silently skipped);
 * 2. version (`5.7`): HKLM registry, then LauncherInstalled.dat;
 * 3. GUID or custom name: HKCU source-build registrations (also tried for versions as a last resort);
 * 4. empty association: an engine folder enclosing the project.
 * Each candidate must contain Engine/Build/BatchFiles/Build.bat; uninstalled leftovers are skipped.
 */
export async function findEngine(
  project: ProjectRef,
  options: { override?: string },
  host: EngineHost,
): Promise<EngineLookup> {
  const tried: EngineSearchStep[] = [];

  const accept = async (root: string, source: EngineSource): Promise<EngineInstall | undefined> => {
    const paths = enginePaths(normalizeEngineRoot(root));
    if (!(await host.fileExists(paths.buildBat))) {
      tried.push({ source, detail: `${paths.root} (incomplete: Build.bat missing)` });
      return undefined;
    }
    tried.push({ source, detail: paths.root });
    const versionText = await host.readFile(paths.buildVersionFile);
    return { ...paths, source, version: versionText ? parseBuildVersion(versionText) : undefined };
  };
  const found = (engine: EngineInstall): EngineLookup => ({ found: true, engine, tried });

  if (options.override?.trim()) {
    const engine = await accept(options.override, 'override');
    if (engine) return found(engine);
    return {
      found: false,
      reason: `The engine folder set for this project is not a valid Unreal Engine install: ${normalizeEngineRoot(options.override)}`,
      tried,
    };
  }

  const assoc = classifyEngineAssociation(project.engineAssociation);

  if (assoc.kind === 'empty') {
    for (let dir = path.dirname(path.resolve(project.path)); ; ) {
      if (await host.fileExists(enginePaths(dir).buildBat)) {
        const engine = await accept(dir, 'enclosing');
        if (engine) return found(engine);
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    tried.push({ source: 'enclosing', detail: 'no engine folder above the project' });
    return { found: false, reason: 'The project has no EngineAssociation and is not inside an engine folder.', tried };
  }

  if (host.platform !== 'win32') {
    return {
      found: false,
      reason: `Automatic engine discovery is not supported on ${host.platform} yet. Use "Locate engine…".`,
      tried,
    };
  }

  if (assoc.kind === 'version') {
    const key = `${REGISTRY_INSTALLED_KEY}\\${assoc.version}`;
    const dir = (await host.registryValues(key)).InstalledDirectory;
    if (dir) {
      const engine = await accept(dir, 'registry');
      if (engine) return found(engine);
    } else {
      tried.push({ source: 'registry', detail: `${key} (not found)` });
    }

    const dat = await host.readFile(LAUNCHER_INSTALLED_DAT);
    const appName = `UE_${assoc.version}`;
    const entry = dat ? parseLauncherInstalled(dat).find((e) => e.appName === appName) : undefined;
    if (entry) {
      const engine = await accept(entry.installLocation, 'launcher');
      if (engine) return found(engine);
    } else {
      tried.push({ source: 'launcher', detail: `${appName} in LauncherInstalled.dat (${dat ? 'not listed' : 'file not found'})` });
    }
  }

  const builds = await host.registryValues(REGISTRY_BUILDS_KEY);
  const wanted = project.engineAssociation.trim();
  const match = Object.entries(builds).find(([name]) => associationsEqual(name, wanted));
  if (match) {
    const engine = await accept(match[1], 'sourceBuild');
    if (engine) return found(engine);
  } else {
    tried.push({ source: 'sourceBuild', detail: `${wanted} under ${REGISTRY_BUILDS_KEY} (not registered)` });
  }

  const what = assoc.kind === 'version' ? `Unreal Engine ${assoc.version}` : `the engine build "${wanted}"`;
  return { found: false, reason: `Could not find ${what} on this machine.`, tried };
}

export function defaultEngineHost(): EngineHost {
  return {
    platform: process.platform,
    registryValues: (key) => (process.platform === 'win32' ? readRegistryValues(key) : Promise.resolve({})),
    readFile: async (p) => {
      try {
        return await fs.readFile(p, 'utf8');
      } catch {
        return undefined;
      }
    },
    fileExists: async (p) => {
      try {
        return (await fs.stat(p)).isFile();
      } catch {
        return false;
      }
    },
  };
}

function associationsEqual(a: string, b: string): boolean {
  const ca = classifyEngineAssociation(a);
  const cb = classifyEngineAssociation(b);
  if (ca.kind === 'guid' && cb.kind === 'guid') return ca.id === cb.id;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function samePathKey(p: string): string {
  const resolved = path.resolve(p.trim());
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
