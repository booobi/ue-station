// Setup: picking a .uproject and keeping the context keys that drive the sidebar welcome view.
import * as path from 'path';
import * as vscode from 'vscode';
import type { CurrentProject, ProjectInfo } from '../current';
import { readUProject } from '../project';
import type { State } from '../state';

export function registerContextKeys(current: CurrentProject): vscode.Disposable {
  const apply = (info: ProjectInfo | undefined) => {
    void vscode.commands.executeCommand('setContext', 'ueStation.hasProject', !!info);
    void vscode.commands.executeCommand('setContext', 'ueStation.projectInvalid', !!info?.error);
    void vscode.commands.executeCommand(
      'setContext',
      'ueStation.engineMissing',
      !!info && !info.error && !info.engine?.found,
    );
    void vscode.commands.executeCommand('setContext', 'ueStation.canBuild', canBuild(info));
  };
  apply(current.info);
  return current.onDidChange(apply);
}

export function canBuild(info: ProjectInfo | undefined): boolean {
  return !!info && !info.error && !!info.engine?.found && !info.blueprintOnly;
}

/** Show a file dialog for a .uproject, validate it and make it the selected project. */
export async function pickProject(state: State): Promise<boolean> {
  const near = state.selectedProject ?? state.recentProjects[0];
  const picked = await vscode.window.showOpenDialog({
    title: 'Pick an Unreal project',
    openLabel: 'Use Project',
    canSelectMany: false,
    filters: { 'Unreal Project': ['uproject'] },
    defaultUri: near ? vscode.Uri.file(path.dirname(path.dirname(near))) : undefined,
  });
  if (!picked?.[0]) return false;
  return selectProject(state, picked[0].fsPath);
}

export async function selectProject(state: State, uprojectPath: string): Promise<boolean> {
  try {
    await readUProject(uprojectPath);
  } catch (err) {
    void vscode.window.showErrorMessage(`UE Station: ${(err as Error).message}`);
    return false;
  }
  await state.selectProject(uprojectPath);
  return true;
}

/** After a project is selected, tell the user if its engine could not be found. */
export function warnIfEngineMissing(info: ProjectInfo | undefined): void {
  if (!info || info.error || !info.engine || info.engine.found) return;
  const reason = info.engine.reason;
  void vscode.window
    .showWarningMessage(`UE Station: ${reason}`, 'Locate Engine…')
    .then((choice) => choice && vscode.commands.executeCommand('ueStation.locateEngine'));
}
