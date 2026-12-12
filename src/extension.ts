// Wiring only: create shared services and hand them to the UI and command modules.
import * as vscode from 'vscode';
import { BuildService } from './build';
import { registerCommands } from './commands';
import { CurrentProject } from './current';
import { State } from './state';
import { registerContextKeys } from './views/setup';
import { registerSidebar, type SidebarProvider } from './views/sidebar';
import { StatusBar } from './views/statusBar';

/** Returned from activate(); used by the integration tests. */
export interface UeStationApi {
  state: State;
  current: CurrentProject;
  builds: BuildService;
  sidebar: SidebarProvider;
}

export function activate(context: vscode.ExtensionContext): UeStationApi {
  const state = new State(context.globalState);
  const current = new CurrentProject(state);
  const builds = new BuildService(state, current);
  const sidebar = registerSidebar(current, state, builds);

  context.subscriptions.push(
    state,
    current,
    builds,
    registerContextKeys(current),
    new StatusBar(current, state, builds),
    ...sidebar.disposables,
    ...registerCommands({ state, current, builds }),
  );

  void current.refresh();
  return { state, current, builds, sidebar: sidebar.provider };
}

export function deactivate(): void {}
