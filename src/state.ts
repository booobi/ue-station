// Persistent extension state, kept in global state so it does not depend on the open folder.
import * as path from 'path';
import * as vscode from 'vscode';

export const MAX_RECENT_PROJECTS = 5;
export const MAX_BUILDS_PER_PROJECT = 20;

export interface BuildRecord {
  /** Epoch milliseconds when the build started (or when the binaries changed, for external builds). */
  start: number;
  durationMs?: number;
  /** Process exit code; undefined for builds detected from changed binaries. */
  exitCode?: number;
  target?: string;
  configuration?: string;
  /** `task`: run by UE Station. `external`: detected from changed DLLs (editor, Rider, Visual Studio…). */
  source: 'task' | 'external';
}

const KEYS = {
  selected: 'ueStation.selectedProject',
  recent: 'ueStation.recentProjects',
  overrides: 'ueStation.engineOverrides',
  builds: 'ueStation.buildHistory',
} as const;

export class State implements vscode.Disposable {
  private readonly projectEmitter = new vscode.EventEmitter<string | undefined>();
  private readonly buildsEmitter = new vscode.EventEmitter<string>();
  private readonly overrideEmitter = new vscode.EventEmitter<string>();

  /** Fires with the new .uproject path (undefined when cleared). */
  readonly onDidChangeProject = this.projectEmitter.event;
  /** Fires with the .uproject path whose build history changed. */
  readonly onDidChangeBuilds = this.buildsEmitter.event;
  /** Fires with the .uproject path whose engine override changed. */
  readonly onDidChangeEngineOverride = this.overrideEmitter.event;

  constructor(private readonly memento: vscode.Memento) {}

  get selectedProject(): string | undefined {
    return this.memento.get<string>(KEYS.selected);
  }

  /** Most recent first, at most MAX_RECENT_PROJECTS, including the selected project. */
  get recentProjects(): string[] {
    return this.memento.get<string[]>(KEYS.recent, []);
  }

  async selectProject(uprojectPath: string): Promise<void> {
    const p = path.resolve(uprojectPath);
    const recent = [p, ...this.recentProjects.filter((r) => !samePath(r, p))].slice(0, MAX_RECENT_PROJECTS);
    await this.memento.update(KEYS.recent, recent);
    const changed = !this.selectedProject || !samePath(this.selectedProject, p);
    await this.memento.update(KEYS.selected, p);
    if (changed) this.projectEmitter.fire(p);
  }

  async clearProject(): Promise<void> {
    if (this.selectedProject === undefined) return;
    await this.memento.update(KEYS.selected, undefined);
    this.projectEmitter.fire(undefined);
  }

  async removeRecent(uprojectPath: string): Promise<void> {
    await this.memento.update(
      KEYS.recent,
      this.recentProjects.filter((r) => !samePath(r, uprojectPath)),
    );
  }

  getEngineOverride(uprojectPath: string): string | undefined {
    return this.memento.get<Record<string, string>>(KEYS.overrides, {})[key(uprojectPath)];
  }

  async setEngineOverride(uprojectPath: string, engineRoot: string | undefined): Promise<void> {
    const all = { ...this.memento.get<Record<string, string>>(KEYS.overrides, {}) };
    if (engineRoot) all[key(uprojectPath)] = engineRoot;
    else delete all[key(uprojectPath)];
    await this.memento.update(KEYS.overrides, all);
    this.overrideEmitter.fire(path.resolve(uprojectPath));
  }

  /** Newest first. */
  getBuilds(uprojectPath: string): BuildRecord[] {
    return this.memento.get<Record<string, BuildRecord[]>>(KEYS.builds, {})[key(uprojectPath)] ?? [];
  }

  lastBuild(uprojectPath: string): BuildRecord | undefined {
    return this.getBuilds(uprojectPath)[0];
  }

  async addBuild(uprojectPath: string, record: BuildRecord): Promise<void> {
    const all = { ...this.memento.get<Record<string, BuildRecord[]>>(KEYS.builds, {}) };
    const k = key(uprojectPath);
    all[k] = [record, ...(all[k] ?? [])]
      .sort((a, b) => b.start - a.start)
      .slice(0, MAX_BUILDS_PER_PROJECT);
    await this.memento.update(KEYS.builds, all);
    this.buildsEmitter.fire(path.resolve(uprojectPath));
  }

  dispose(): void {
    this.projectEmitter.dispose();
    this.buildsEmitter.dispose();
    this.overrideEmitter.dispose();
  }
}

/** Storage key for a project path: resolved, and case-folded on Windows. */
function key(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function samePath(a: string, b: string): boolean {
  return key(a) === key(b);
}
