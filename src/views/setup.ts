// Setup: picking a .uproject and keeping the context keys that drive the sidebar welcome view.
import * as path from 'path';
import * as vscode from 'vscode';
import type { CurrentProject, ProjectInfo } from '../current';
import type { EngineInstall } from '../engine';
import { readUProject, type UProject } from '../project';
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
