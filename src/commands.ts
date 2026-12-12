// Command handlers.
import * as path from 'path';
import * as vscode from 'vscode';
import type { CurrentProject } from './current';
import { defaultEngineHost, findEngine, normalizeEngineRoot } from './engine';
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
  ];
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
