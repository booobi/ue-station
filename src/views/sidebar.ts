// Sidebar "UE Station". Empty (so the welcome view shows) when there is no usable project.
import * as vscode from 'vscode';
import type { CurrentProject } from '../current';

type Node = vscode.TreeItem;

export class SidebarProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [this.emitter];

  constructor(current: CurrentProject) {
    this.disposables.push(current.onDidChange(() => this.emitter.fire(undefined)));
  }

  getTreeItem(node: Node): Node {
    return node;
  }

  getChildren(): Node[] {
    return [];
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

export function registerSidebar(current: CurrentProject): vscode.Disposable[] {
  const provider = new SidebarProvider(current);
  const view = vscode.window.createTreeView('ueStation.sidebar', { treeDataProvider: provider });
  const updateMessage = () => {
    const info = current.info;
    view.message = info?.error ?? (info?.engine && !info.engine.found ? info.engine.reason : undefined);
  };
  updateMessage();
  return [provider, view, current.onDidChange(updateMessage)];
}
