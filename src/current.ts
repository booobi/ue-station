// The selected project, resolved: parsed .uproject, engine lookup and editor target. One place the UI reads from.
import * as path from 'path';
import * as vscode from 'vscode';
import { defaultEngineHost, findEngine, pickEngineOverride, type EngineHost, type EngineLookup } from './engine';
import { isBlueprintOnly, readUProject, resolveEditorTarget, type UProject } from './project';
import type { State } from './state';

export interface ProjectInfo {
  /** Absolute .uproject path. */
  path: string;
  /** Project name (from the file name, available even if the file cannot be read). */
  name: string;
  /** Parsed project; undefined when the file could not be read. */
  project?: UProject;
  /** Why the project could not be read. */
  error?: string;
  /** Undefined when the project could not be read. */
  engine?: EngineLookup;
  /** Editor target to build; undefined for Blueprint-only (or unreadable) projects. */
  editorTarget?: string;
  blueprintOnly: boolean;
}

export class CurrentProject implements vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<ProjectInfo | undefined>();
  private readonly disposables: vscode.Disposable[] = [];
  private current: ProjectInfo | undefined;
  private generation = 0;

  readonly onDidChange = this.emitter.event;

  constructor(
    private readonly state: State,
    private readonly host: EngineHost = defaultEngineHost(),
  ) {
    this.disposables.push(
      this.emitter,
      state.onDidChangeProject(() => this.refresh()),
      state.onDidChangeEngineOverride(() => this.refresh()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('ueStation.enginePathOverrides')) void this.refresh();
      }),
    );
  }

  get info(): ProjectInfo | undefined {
    return this.current;
  }

  /** Engine install when the project is readable and its engine was found. */
  get engine() {
    const e = this.current?.engine;
    return e?.found ? e.engine : undefined;
  }

  async refresh(): Promise<ProjectInfo | undefined> {
    const gen = ++this.generation;
    const selected = this.state.selectedProject;
    const info = selected ? await resolveProject(selected, this.state, this.host) : undefined;
    if (gen !== this.generation) return this.current; // a newer refresh superseded this one
    this.current = info;
    this.emitter.fire(info);
    return info;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

export async function resolveProject(uprojectPath: string, state: State, host: EngineHost): Promise<ProjectInfo> {
  const name = path.basename(uprojectPath, path.extname(uprojectPath));
  let project: UProject;
  try {
    project = await readUProject(uprojectPath);
  } catch (err) {
    return { path: uprojectPath, name, error: (err as Error).message, blueprintOnly: false };
  }
  const override =
    state.getEngineOverride(project.path) ??
    pickEngineOverride(
      vscode.workspace.getConfiguration('ueStation').get<Record<string, string>>('enginePathOverrides'),
      project,
    );
  const [engine, editorTarget] = await Promise.all([
    findEngine(project, { override }, host),
    resolveEditorTarget(project),
  ]);
  return { path: project.path, name, project, engine, editorTarget, blueprintOnly: isBlueprintOnly(project) };
}
