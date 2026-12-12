// Command handlers.
import { spawn } from 'child_process';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import type { CurrentProject, ProjectInfo } from './current';
import { findEditorProcesses } from './editorProcess';
import { defaultEngineHost, findEngine, normalizeEngineRoot, type EngineInstall } from './engine';
import { quote, revealTaskTerminal, runCommandTask } from './processTask';
import { hasProjectBinaries, latestEditorLog, type UProject } from './project';
import { samePath, type State } from './state';
import { pickProject, selectProject, warnIfEngineMissing } from './views/setup';

export interface CommandDeps {
  state: State;
  current: CurrentProject;
}

export function registerCommands(deps: CommandDeps): vscode.Disposable[] {
  const { state, current } = deps;
  const reg = (id: string, fn: (...args: any[]) => unknown) => vscode.commands.registerCommand(id, fn);

  return [
    reg('ueStation.pickProject', async () => {
      if (await pickProject(state)) warnIfEngineMissing(await current.refresh());
    }),
    reg('ueStation.switchProject', () => switchProject(deps)),
    reg('ueStation.clearProject', () => state.clearProject()),
    reg('ueStation.locateEngine', () => locateEngine(deps)),
    reg('ueStation.refresh', () => current.refresh()),
    reg('ueStation.openEditor', () => openEditor(deps)),
    reg('ueStation.regenerateProjectFiles', () => regenerateProjectFiles(deps)),
    reg('ueStation.openLog', () => openLatestLog(deps)),
  ];
}

/** The resolved project and engine, or undefined after telling the user what is missing. */
export function requireProject(current: CurrentProject): { info: ProjectInfo; project: UProject; engine: EngineInstall } | undefined {
  const info = current.info;
  if (!info) {
    void vscode.window
      .showInformationMessage('UE Station: no Unreal project picked.', 'Pick Project…')
      .then((c) => c && vscode.commands.executeCommand('ueStation.pickProject'));
    return undefined;
  }
  if (!info.project) {
    void vscode.window.showErrorMessage(`UE Station: ${info.error}`);
    return undefined;
  }
  if (!info.engine?.found) {
    warnIfEngineMissing(info);
    return undefined;
  }
  return { info, project: info.project, engine: info.engine.engine };
}

async function openEditor({ current }: CommandDeps): Promise<void> {
  const ctx = requireProject(current);
  if (!ctx) return;
  const { info, project, engine } = ctx;
  if (!(await exists(engine.editorExe))) {
    void vscode.window.showErrorMessage(
      `UE Station: UnrealEditor.exe not found at ${engine.editorExe}. Source builds need the engine built first.`,
    );
    return;
  }
  const running = await findEditorProcesses(project.path);
  if (running.length > 0) {
    const choice = await vscode.window.showInformationMessage(
      `Unreal Editor already has ${info.name} open.`,
      'Open Another Instance',
    );
    if (!choice) return;
  } else if (!info.blueprintOnly && !(await hasProjectBinaries(project))) {
    const choice = await vscode.window.showInformationMessage(
      `${info.name} has not been built yet. The editor will offer to compile it, but building here shows errors in VS Code.`,
      'Build, Then Open',
      'Open Anyway',
    );
    if (!choice) return;
    if (choice === 'Build, Then Open') {
      const ok = await vscode.commands.executeCommand<boolean>('ueStation.build');
      if (!ok) return;
    }
  }
  const child = spawn(engine.editorExe, [project.path], { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => void vscode.window.showErrorMessage(`UE Station: could not start the editor: ${err.message}`));
  child.unref();
  vscode.window.setStatusBarMessage(`$(rocket) Opening ${info.name} in Unreal Editor…`, 8000);
}

async function regenerateProjectFiles({ current }: CommandDeps): Promise<void> {
  const ctx = requireProject(current);
  if (!ctx) return;
  const { info, project, engine } = ctx;
  if (info.blueprintOnly) {
    void vscode.window.showInformationMessage(
      `UE Station: ${info.name} is Blueprint-only; there are no C++ project files to generate.`,
    );
    return;
  }
  const result = await runCommandTask({
    name: `Regenerate Project Files: ${info.name}`,
    action: 'projectfiles',
    command: engine.buildBat,
    args: ['-projectfiles', `-project=${quote(project.path)}`, '-game', '-engine', '-vscode'],
    cwd: project.dir,
    reveal: vscode.TaskRevealKind.Silent,
  });
  if (result.exitCode === undefined) return;
  if (result.exitCode !== 0) {
    void vscode.window
      .showErrorMessage(`UE Station: generating project files failed (exit code ${result.exitCode}).`, 'Show Output')
      .then((c) => c && revealTaskTerminal(`Regenerate Project Files: ${info.name}`));
    return;
  }
  const workspaceFile = path.join(project.dir, `${project.name}.code-workspace`);
  const actions = (await exists(workspaceFile)) ? ['Open Workspace'] : [];
  const choice = await vscode.window.showInformationMessage(`UE Station: project files regenerated for ${info.name}.`, ...actions);
  if (choice === 'Open Workspace') {
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(workspaceFile), { forceNewWindow: false });
  }
}

async function openLatestLog({ current }: CommandDeps): Promise<void> {
  const info = current.info;
  if (!info) {
    void vscode.commands.executeCommand('ueStation.pickProject');
    return;
  }
  const log = await latestEditorLog(path.dirname(info.path), info.name);
  if (!log) {
    void vscode.window.showInformationMessage(`UE Station: no editor log yet for ${info.name} (Saved/Logs is empty).`);
    return;
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(log));
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  const end = doc.lineAt(doc.lineCount - 1).range.end;
  editor.selection = new vscode.Selection(end, end);
  editor.revealRange(new vscode.Range(end, end));
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

interface ProjectPickItem extends vscode.QuickPickItem {
  action: 'select' | 'pick' | 'clear';
  path?: string;
}

const removeButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('close'),
  tooltip: 'Remove from recent projects',
};

async function switchProject({ state, current }: CommandDeps): Promise<void> {
  const qp = vscode.window.createQuickPick<ProjectPickItem>();
  qp.title = 'UE Station: Switch Project';
  qp.placeholder = 'Pick a recent project, or browse for another .uproject';
  qp.matchOnDescription = true;

  const build = () => {
    const selected = state.selectedProject;
    const items: ProjectPickItem[] = state.recentProjects.map((p) => {
      const isCurrent = !!selected && samePath(p, selected);
      return {
        action: 'select',
        path: p,
        label: `${isCurrent ? '$(check)' : '$(project)'} ${path.basename(p, '.uproject')}`,
        description: path.dirname(p),
        buttons: isCurrent ? [] : [removeButton],
      };
    });
    items.push({ action: 'pick', label: '', kind: vscode.QuickPickItemKind.Separator });
    items.push({ action: 'pick', label: '$(folder-opened) Pick another project…' });
    if (selected) items.push({ action: 'clear', label: '$(close) Clear project' });
    qp.items = items;
  };
  build();

  qp.onDidTriggerItemButton(async (e) => {
    if (e.item.path) await state.removeRecent(e.item.path);
    build();
  });
  const choice = await new Promise<ProjectPickItem | undefined>((resolve) => {
    qp.onDidAccept(() => resolve(qp.selectedItems[0]));
    qp.onDidHide(() => resolve(undefined));
    qp.show();
  });
  qp.dispose();
  if (!choice) return;

  if (choice.action === 'clear') {
    await state.clearProject();
  } else if (choice.action === 'pick') {
    if (await pickProject(state)) warnIfEngineMissing(await current.refresh());
  } else if (choice.path) {
    if (await selectProject(state, choice.path)) warnIfEngineMissing(await current.refresh());
    else {
      const remove = await vscode.window.showWarningMessage(
        `Remove ${path.basename(choice.path)} from recent projects?`,
        'Remove',
      );
      if (remove) await state.removeRecent(choice.path);
    }
  }
}

async function locateEngine({ state, current }: CommandDeps): Promise<void> {
  const info = current.info;
  if (!info?.project) {
    void vscode.window.showInformationMessage('UE Station: pick a project first.');
    return;
  }
  const existing = state.getEngineOverride(info.path);
  if (existing) {
    const choice = await vscode.window.showQuickPick(
      [
        { label: '$(folder-opened) Choose another engine folder…', id: 'choose' },
        { label: '$(discard) Use automatic discovery', description: `currently ${existing}`, id: 'reset' },
      ],
      { title: `Engine for ${info.name}` },
    );
    if (!choice) return;
    if (choice.id === 'reset') {
      await state.setEngineOverride(info.path, undefined);
      warnIfEngineMissing(await current.refresh());
      return;
    }
  }

  const picked = await vscode.window.showOpenDialog({
    title: `Locate the Unreal Engine folder for ${info.name} (${info.project.engineAssociation || 'no association'})`,
    openLabel: 'Use Engine',
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    defaultUri: current.engine ? vscode.Uri.file(current.engine.root) : undefined,
  });
  if (!picked?.[0]) return;
  const root = normalizeEngineRoot(picked[0].fsPath);
  const lookup = await findEngine(info.project, { override: root }, defaultEngineHost());
  if (!lookup.found) {
    void vscode.window.showErrorMessage(
      `UE Station: ${root} is not an Unreal Engine folder (Engine\\Build\\BatchFiles\\Build.bat not found).`,
    );
    return;
  }
  await state.setEngineOverride(info.path, root);
  await current.refresh();
  void vscode.window.showInformationMessage(
    `UE Station: ${info.name} now uses ${lookup.engine.version ? `UE ${lookup.engine.version}` : 'the engine'} at ${root}.`,
  );
}
