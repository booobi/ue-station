// Building the editor target, build history, external-build detection and the editor-running warning.
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import type { CurrentProject, ProjectInfo } from './current';
import { closeEditors, findEditorProcesses, waitForExit, type EditorProcess } from './editorProcess';
import { quote, revealTaskTerminal, runCommandTask } from './processTask';
import { samePath, type State } from './state';
import { requireProject } from './views/setup';
import type { BuildActivity } from './views/statusBar';

/** Binaries newer than the last recorded build by more than this count as an external build. */
const EXTERNAL_BUILD_SLACK_MS = 15_000;

export class BuildService implements BuildActivity, vscode.Disposable {
  private readonly buildingEmitter = new vscode.EventEmitter<boolean>();
  readonly onDidChangeBuilding = this.buildingEmitter.event;
  private readonly disposables: vscode.Disposable[] = [this.buildingEmitter];
  private building: { uproject: string; taskName: string } | undefined;
  private watcher: vscode.FileSystemWatcher | undefined;
  private syncTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly state: State,
    private readonly current: CurrentProject,
  ) {
    this.disposables.push(
      current.onDidChange((info) => this.watch(info)),
      // Builds from Rider / Visual Studio / the editor show up when coming back to VS Code.
      vscode.window.onDidChangeWindowState((s) => s.focused && this.scheduleSync()),
      { dispose: () => this.watcher?.dispose() },
      { dispose: () => clearTimeout(this.syncTimer) },
    );
    this.watch(current.info);
  }

  get isBuilding(): boolean {
    return !!this.building;
  }

  showBuild(): void {
    if (this.building) revealTaskTerminal(this.building.taskName);
  }

  /** Build the current project's editor target. Resolves true on success. */
  async build(): Promise<boolean> {
    if (this.building) {
      this.showBuild();
      void vscode.window.showInformationMessage('UE Station: a build is already running.');
      return false;
    }
    const ctx = requireProject(this.current);
    if (!ctx) return false;
    const { info, project, engine } = ctx;
    if (info.blueprintOnly || !info.editorTarget) {
      void vscode.window.showInformationMessage(`UE Station: ${info.name} is Blueprint-only; there is nothing to build.`);
      return false;
    }
    if (!(await this.confirmEditorClosed(info))) return false;
    await vscode.workspace.saveAll(false);

    const configuration = vscode.workspace.getConfiguration('ueStation').get<string>('buildConfiguration') || 'Development';
    const target = info.editorTarget;
    const taskName = `Build ${target} (${configuration})`;
    this.setBuilding({ uproject: project.path, taskName });
    try {
      const result = await runCommandTask({
        name: taskName,
        action: 'build',
        command: engine.buildBat,
        args: [target, 'Win64', configuration, `-Project=${quote(project.path)}`, '-WaitMutex'],
        cwd: project.dir,
        problemMatchers: ['$msCompile'],
        reveal: vscode.TaskRevealKind.Always,
      });
      await this.state.addBuild(project.path, {
        start: result.start,
        durationMs: result.durationMs,
        exitCode: result.exitCode,
        target,
        configuration,
        source: 'task',
      });
      this.report(info.name, taskName, result.exitCode);
      return result.exitCode === 0;
    } catch (err) {
      void vscode.window.showErrorMessage(`UE Station: could not start the build: ${(err as Error).message}`);
      return false;
    } finally {
      this.setBuilding(undefined);
    }
  }

  private report(name: string, taskName: string, exitCode: number | undefined): void {
    if (exitCode === undefined) {
      vscode.window.setStatusBarMessage(`$(circle-slash) Build of ${name} cancelled`, 5000);
    } else if (exitCode === 0) {
      vscode.window.setStatusBarMessage(`$(check) ${name} built`, 5000);
    } else {
      void vscode.window
        .showErrorMessage(`UE Station: build of ${name} failed (exit code ${exitCode}).`, 'Show Problems', 'Show Output')
        .then((c) => {
          if (c === 'Show Problems') void vscode.commands.executeCommand('workbench.actions.view.problems');
          if (c === 'Show Output') revealTaskTerminal(taskName);
        });
    }
  }

  /** If the editor has the project open, warn and offer to close it. Resolves false to abort. */
  private async confirmEditorClosed(info: ProjectInfo): Promise<boolean> {
    let running = await findEditorProcesses(info.path);
    if (running.length === 0) return true;
    const choice = await vscode.window.showWarningMessage(
      `Unreal Editor has ${info.name} open.`,
      {
        modal: true,
        detail:
          'Live Coding locks the project DLLs while the editor runs, so the build will probably fail. Close the editor first? It may ask you to save changes.',
      },
      'Close Editor and Build',
      'Build Anyway',
    );
    if (choice === 'Build Anyway') return true;
    if (choice !== 'Close Editor and Build') return false;

    if (await this.closeAndWait(info, running, false)) return true;
    running = await findEditorProcesses(info.path);
    if (running.length === 0) return true;
    const force = await vscode.window.showWarningMessage(
      `Unreal Editor is still running ${info.name}.`,
      { modal: true, detail: 'It may be waiting for you to save. Force-closing loses unsaved changes.' },
      'Force Close and Build',
      'Build Anyway',
    );
    if (force === 'Build Anyway') return true;
    if (force !== 'Force Close and Build') return false;
    return this.closeAndWait(info, running, true);
  }

  private closeAndWait(info: ProjectInfo, running: EditorProcess[], force: boolean): Thenable<boolean> {
    return vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: force ? 'Force-closing Unreal Editor…' : `Waiting for Unreal Editor to close ${info.name}…`,
        cancellable: true,
      },
      async (_progress, token) => {
        await closeEditors(running, force);
        return waitForExit(info.path, force ? 15_000 : 90_000, () => token.isCancellationRequested);
      },
    );
  }

  private setBuilding(b: { uproject: string; taskName: string } | undefined): void {
    this.building = b;
    this.buildingEmitter.fire(!!b);
    void vscode.commands.executeCommand('setContext', 'ueStation.building', !!b);
  }

  // External builds: watch Binaries/Win64/*.dll of the current project.

  private watch(info: ProjectInfo | undefined): void {
    this.watcher?.dispose();
    this.watcher = undefined;
    if (!info?.project || info.blueprintOnly) return;
    const binDir = binariesDir(info.path);
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(binDir), '*.dll'));
    watcher.onDidChange(() => this.scheduleSync());
    watcher.onDidCreate(() => this.scheduleSync());
    this.watcher = watcher;
    this.scheduleSync(0);
  }

  private scheduleSync(delayMs = 3000): void {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.syncExternalBuild(), delayMs);
  }

  /** Record an external build when the project's DLLs are newer than the last recorded build. */
  async syncExternalBuild(): Promise<void> {
    const info = this.current.info;
    if (!info?.project || info.blueprintOnly) return;
    if (this.building && samePath(this.building.uproject, info.path)) return;
    const newest = await newestDllTime(binariesDir(info.path));
    if (newest === undefined) return;
    const last = this.state.lastBuild(info.path);
    const lastEnd = last ? last.start + (last.durationMs ?? 0) : 0;
    if (newest > lastEnd + EXTERNAL_BUILD_SLACK_MS) {
      await this.state.addBuild(info.path, { start: newest, source: 'external' });
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

function binariesDir(uprojectPath: string): string {
  return path.join(path.dirname(uprojectPath), 'Binaries', 'Win64');
}

async function newestDllTime(dir: string): Promise<number | undefined> {
  let files: string[];
  try {
    files = (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith('.dll'));
  } catch {
    return undefined;
  }
  let newest: number | undefined;
  for (const f of files) {
    try {
      const t = (await fs.stat(path.join(dir, f))).mtimeMs;
      if (newest === undefined || t > newest) newest = t;
    } catch {
      // deleted meanwhile
    }
  }
  return newest;
}
