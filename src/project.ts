// .uproject and *.Target.cs parsing. No `vscode` import: keep this unit-testable.
import * as fs from 'fs/promises';
import * as path from 'path';

export interface ProjectModule {
  name: string;
  type?: string;
  loadingPhase?: string;
}

export interface ProjectPlugin {
  name: string;
  enabled: boolean;
}

export interface UProject {
  /** Project name: the .uproject file name without extension. */
  name: string;
  /** Absolute path of the .uproject file. */
  path: string;
  /** Folder containing the .uproject file. */
  dir: string;
  /** Raw `EngineAssociation` value ('' when absent). */
  engineAssociation: string;
  modules: ProjectModule[];
  plugins: ProjectPlugin[];
  description?: string;
}

export class ProjectParseError extends Error {
  constructor(public readonly filePath: string, message: string) {
    super(`${path.basename(filePath)}: ${message}`);
    this.name = 'ProjectParseError';
  }
}

export function parseUProject(text: string, filePath: string): UProject {
  let json: unknown;
  try {
    json = JSON.parse(stripBom(text));
  } catch (err) {
    throw new ProjectParseError(filePath, `not valid JSON (${(err as Error).message})`);
  }
  if (!isRecord(json)) {
    throw new ProjectParseError(filePath, 'expected a JSON object');
  }

  const modules: ProjectModule[] = [];
  if (Array.isArray(json.Modules)) {
    for (const m of json.Modules) {
      if (isRecord(m) && typeof m.Name === 'string' && m.Name) {
        modules.push({ name: m.Name, type: str(m.Type), loadingPhase: str(m.LoadingPhase) });
      }
    }
  }

  const plugins: ProjectPlugin[] = [];
  if (Array.isArray(json.Plugins)) {
    for (const p of json.Plugins) {
      if (isRecord(p) && typeof p.Name === 'string' && p.Name) {
        plugins.push({ name: p.Name, enabled: p.Enabled !== false });
      }
    }
  }

  const abs = path.resolve(filePath);
  return {
    name: path.basename(abs, path.extname(abs)),
    path: abs,
    dir: path.dirname(abs),
    engineAssociation: typeof json.EngineAssociation === 'string' ? json.EngineAssociation.trim() : '',
    modules,
    plugins,
    description: str(json.Description) || undefined,
  };
}

export async function readUProject(filePath: string): Promise<UProject> {
  let text: string;
  try {
    text = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    throw new ProjectParseError(filePath, `cannot read file (${(err as NodeJS.ErrnoException).code ?? err})`);
  }
  return parseUProject(text, filePath);
}

/** A project without C++ modules is Blueprint-only: there is nothing to compile. */
export function isBlueprintOnly(project: UProject): boolean {
  return project.modules.length === 0;
}

export type EngineAssociation =
  | { kind: 'version'; version: string }
  | { kind: 'guid'; id: string }
  | { kind: 'empty' }
  | { kind: 'name'; name: string };

const VERSION_RE = /^\d+\.\d+$/;
const GUID_RE = /^\{?[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\}?$/i;

/**
 * Classify an `EngineAssociation` value:
 * - `5.7` → launcher-installed engine version
 * - `{GUID}` → source build registered in the user's registry
 * - empty → project lives inside an engine tree
 * - anything else → a custom name registered for a source build
 */
export function classifyEngineAssociation(value: string): EngineAssociation {
  const v = value.trim();
  if (!v) return { kind: 'empty' };
  if (VERSION_RE.test(v)) return { kind: 'version', version: v };
  if (GUID_RE.test(v)) return { kind: 'guid', id: normalizeGuid(v) };
  return { kind: 'name', name: v };
}

/** Upper-case GUID without braces, for comparing registry value names with associations. */
export function normalizeGuid(value: string): string {
  return value.trim().replace(/^\{|\}$/g, '').toUpperCase();
}

export type TargetType = 'Game' | 'Editor' | 'Client' | 'Server' | 'Program';

export interface TargetFile {
  /** Target name, i.e. the file name without `.Target.cs`. */
  name: string;
  type?: TargetType;
}

/** Read the `Type = TargetType.X` assignment from a *.Target.cs file. */
export function parseTargetType(content: string): TargetType | undefined {
  const withoutComments = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const m = /\bType\s*=\s*TargetType\.(\w+)/.exec(withoutComments);
  return m ? (m[1] as TargetType) : undefined;
}

/**
 * Pick the editor target from a project's targets: the one with `TargetType.Editor`
 * (preferring `<ProjectName>Editor` if there are several), else `<ProjectName>Editor`.
 */
export function chooseEditorTarget(projectName: string, targets: TargetFile[]): string {
  const fallback = `${projectName}Editor`;
  const editors = targets.filter((t) => t.type === 'Editor');
  if (editors.length === 0) return fallback;
  return (editors.find((t) => t.name.toLowerCase() === fallback.toLowerCase()) ?? editors[0]).name;
}

export async function readTargets(project: UProject): Promise<TargetFile[]> {
  const sourceDir = path.join(project.dir, 'Source');
  let entries: string[];
  try {
    entries = await fs.readdir(sourceDir);
  } catch {
    return [];
  }
  const targets: TargetFile[] = [];
  for (const entry of entries.sort()) {
    if (!entry.toLowerCase().endsWith('.target.cs')) continue;
    const name = entry.slice(0, -'.target.cs'.length);
    try {
      const content = await fs.readFile(path.join(sourceDir, entry), 'utf8');
      targets.push({ name, type: parseTargetType(content) });
    } catch {
      targets.push({ name });
    }
  }
  return targets;
}

/** Editor target name to build, or undefined for a Blueprint-only project. */
export async function resolveEditorTarget(project: UProject): Promise<string | undefined> {
  if (isBlueprintOnly(project)) return undefined;
  return chooseEditorTarget(project.name, await readTargets(project));
}

/** `<project>/Saved/Logs/<Name>.log` if present, else the most recently written log there. */
export async function latestEditorLog(projectDir: string, name: string): Promise<string | undefined> {
  const dir = path.join(projectDir, 'Saved', 'Logs');
  let entries: string[];
  try {
    entries = (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith('.log'));
  } catch {
    return undefined;
  }
  const stats = await Promise.all(
    entries.map(async (f) => {
      const full = path.join(dir, f);
      try {
        return { full, f, mtime: (await fs.stat(full)).mtimeMs };
      } catch {
        return undefined;
      }
    }),
  );
  const logs = stats.filter((s): s is NonNullable<typeof s> => !!s).sort((a, b) => b.mtime - a.mtime);
  // The editor always writes the current session to <Name>.log and rotates older ones to <Name>-backup-*.log.
  return (logs.find((l) => l.f.toLowerCase() === `${name.toLowerCase()}.log`) ?? logs[0])?.full;
}

/** Whether the project's editor module DLLs exist (i.e. it has been compiled at least once). */
export async function hasProjectBinaries(project: UProject): Promise<boolean> {
  try {
    const files = await fs.readdir(path.join(project.dir, 'Binaries', 'Win64'));
    return files.some((f) => /^UnrealEditor-.*\.dll$/i.test(f));
  } catch {
    return false;
  }
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}
