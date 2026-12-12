// Wiring only: create shared services and hand them to the UI and command modules.
import * as vscode from 'vscode';
import { registerCommands } from './commands';
import { CurrentProject } from './current';
import { State } from './state';
import { registerContextKeys } from './views/setup';
import { registerSidebar } from './views/sidebar';
import { StatusBar } from './views/statusBar';

export function activate(context: vscode.ExtensionContext): void {
  const state = new State(context.globalState);
  const current = new CurrentProject(state);

  context.subscriptions.push(
    state,
    current,
    registerContextKeys(current),
    new StatusBar(current, state),
    ...registerSidebar(current),
    ...registerCommands({ state, current }),
  );

  void current.refresh();
}

export function deactivate(): void {}
