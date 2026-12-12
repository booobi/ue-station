// Find and close Unreal Editor processes that have a given .uproject open. No `vscode` import.
import * as path from 'path';
import { killProcesses, listProcesses, type ProcessInfo } from './platform/windowsProcesses';

export type EditorProcess = ProcessInfo;

/** Editor processes whose command line opens `uprojectPath`. Empty on unsupported platforms. */
export async function findEditorProcesses(uprojectPath: string): Promise<EditorProcess[]> {
  if (process.platform !== 'win32') return [];
  const all = await listProcesses('UnrealEditor.exe');
  return all.filter((p) => commandLineOpensProject(p.commandLine, uprojectPath));
}

/** True if the command line mentions the .uproject (any slash direction or case, quoted or not). */
export function commandLineOpensProject(commandLine: string, uprojectPath: string): boolean {
  const norm = (s: string) => s.replace(/\//g, '\\').toLowerCase();
  return norm(commandLine).includes(norm(path.win32.resolve(uprojectPath)));
}

/** Politely ask the editors to close (they may prompt to save), or force them. */
export function closeEditors(processes: EditorProcess[], force = false): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve();
  return killProcesses(processes.map((p) => p.pid), force);
}

/** Wait until none of the processes are running. Resolves false on timeout or cancellation. */
export async function waitForExit(
  uprojectPath: string,
  timeoutMs: number,
  isCancelled: () => boolean = () => false,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !isCancelled()) {
    if ((await findEditorProcesses(uprojectPath)).length === 0) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}
