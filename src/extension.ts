// Wiring only: create shared services and hand them to the UI and command modules.
import * as vscode from 'vscode';
import { State } from './state';

export function activate(context: vscode.ExtensionContext): void {
  const state = new State(context.globalState);
  context.subscriptions.push(state);
}

export function deactivate(): void {}
