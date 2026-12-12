// Sidebar "UE Station": Project (path, engine, modules, plugins), Actions, Recent builds.
// Empty when there is no usable project, so the welcome view (setup) shows instead.
import * as path from 'path';
import * as vscode from 'vscode';
import type { CurrentProject, ProjectInfo } from '../current';
import type { EngineSource } from '../engine';
import { formatAgo, formatDuration } from '../format';
import type { BuildRecord, State } from '../state';
import { describeBuild, type BuildActivity } from './statusBar';

class Node extends vscode.TreeItem {
  children?: Node[];
}

const SOURCE_LABEL: Record<EngineSource, string> = {
  override: 'set by you',
  registry: 'launcher install',
  launcher: 'launcher install',
  sourceBuild: 'source build',
  enclosing: 'engine containing the project',
};

export class SidebarProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [this.emitter];

  constructor(
    private readonly current: CurrentProject,
    private readonly state: State,
    private readonly activity: BuildActivity,
  ) {
    const refresh = () => this.emitter.fire(undefined);
    this.disposables.push(current.onDidChange(refresh), state.onDidChangeBuilds(refresh), activity.onDidChangeBuilding(refresh));
    const timer = setInterval(refresh, 60_000); // keep "12m ago" fresh
    this.disposables.push({ dispose: () => clearInterval(timer) });
  }

  getTreeItem(node: Node): Node {
    return node;
  }

  getChildren(node?: Node): Node[] {
    if (node) return node.children ?? [];
    const info = this.current.info;
    if (!info?.project || !info.engine?.found) return [];
    return [this.projectSection(info), this.actionsSection(info), this.buildsSection(info)];
  }

  private projectSection(info: ProjectInfo): Node {
    const project = info.project!;
    const engine = info.engine!.found ? info.engine!.engine : undefined;
    const children: Node[] = [];

    const file = leaf(path.dirname(info.path), 'file-directory', 'Location');
    file.tooltip = info.path;
    file.command = { command: 'revealFileInOS', title: 'Reveal in File Explorer', arguments: [vscode.Uri.file(info.path)] };
    children.push(file);

    if (engine) {
      const label = `UE ${engine.version ?? project.engineAssociation}`;
      const e = leaf(label, 'server-environment', SOURCE_LABEL[engine.source]);
      e.tooltip = `${engine.root}\nEngineAssociation: ${project.engineAssociation || '(none)'}\nClick to change the engine`;
      e.command = { command: 'ueStation.locateEngine', title: 'Locate Engine…' };
      children.push(e);
    }

    if (info.blueprintOnly) {
      children.push(leaf('No C++ modules', 'symbol-namespace', 'Blueprint-only'));
    } else {
      children.push(
        group(
          'Modules',
          'symbol-namespace',
          project.modules.map((m) => leaf(m.name, 'symbol-module', [m.type, m.loadingPhase].filter(Boolean).join(' · '))),
        ),
      );
      if (info.editorTarget) children.push(leaf(info.editorTarget, 'target', 'editor target'));
    }

    if (project.plugins.length > 0) {
      const sorted = [...project.plugins].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
      children.push(
        group(
          'Plugins',
          'extensions',
          sorted.map((p) => leaf(p.name, p.enabled ? 'plug' : 'circle-slash', p.enabled ? undefined : 'disabled')),
        ),
      );
    }

    const n = group(info.name, 'project', children, vscode.TreeItemCollapsibleState.Expanded, false);
    n.id = `ueStation.project:${info.path}`;
    n.description = project.description;
    n.tooltip = info.path;
    return n;
  }

  private actionsSection(info: ProjectInfo): Node {
    const actions: Node[] = [action('Open in Unreal Editor', 'rocket', 'ueStation.openEditor')];
    if (!info.blueprintOnly) {
      if (this.activity.isBuilding) {
        actions.push(action('Building…', 'sync~spin', 'ueStation.showBuild'));
      } else {
        const config = vscode.workspace.getConfiguration('ueStation').get<string>('buildConfiguration') || 'Development';
        const b = action(`Build ${info.editorTarget}`, 'tools', 'ueStation.build');
        b.description = config;
        actions.push(b);
      }
      actions.push(action('Regenerate Project Files', 'refresh', 'ueStation.regenerateProjectFiles'));
    }
    actions.push(
      action('Open Latest Editor Log', 'output', 'ueStation.openLog'),
      action('Switch Project…', 'arrow-swap', 'ueStation.switchProject'),
    );
    return group('Actions', 'zap', actions, vscode.TreeItemCollapsibleState.Expanded);
  }

  private buildsSection(info: ProjectInfo): Node {
    const builds = this.state.getBuilds(info.path).slice(0, 10);
    const children = builds.length > 0 ? builds.map(buildNode) : [leaf(info.blueprintOnly ? 'Blueprint-only: nothing to build' : 'No builds yet', 'info')];
    return group('Recent Builds', 'history', children, vscode.TreeItemCollapsibleState.Expanded);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

function buildNode(b: BuildRecord): Node {
  let label: string;
  let icon: vscode.ThemeIcon;
  if (b.source === 'external') {
    label = 'Built elsewhere';
    icon = new vscode.ThemeIcon('package');
  } else if (b.exitCode === 0) {
    label = 'Succeeded';
    icon = new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'));
  } else if (b.exitCode === undefined) {
    label = 'Cancelled';
    icon = new vscode.ThemeIcon('circle-slash');
  } else {
    label = `Failed (exit ${b.exitCode})`;
    icon = new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed'));
  }
  const n = new Node(label, vscode.TreeItemCollapsibleState.None);
  n.iconPath = icon;
  n.description = [formatAgo(b.start + (b.durationMs ?? 0)), b.durationMs !== undefined ? formatDuration(b.durationMs) : undefined, b.configuration]
    .filter(Boolean)
    .join(' · ');
  n.tooltip = describeBuild(b);
  return n;
}

function leaf(label: string, icon: string, description?: string): Node {
  const n = new Node(label, vscode.TreeItemCollapsibleState.None);
  n.iconPath = new vscode.ThemeIcon(icon);
  n.description = description;
  return n;
}

function group(
  label: string,
  icon: string,
  children: Node[],
  state = vscode.TreeItemCollapsibleState.Collapsed,
  showCount = true,
): Node {
  const n = new Node(label, children.length > 0 ? state : vscode.TreeItemCollapsibleState.None);
  n.iconPath = new vscode.ThemeIcon(icon);
  if (showCount) n.description = String(children.length);
  n.children = children;
  // Stable ids keep expansion state across refreshes.
  n.id = `ueStation.${label}`;
  return n;
}

function action(label: string, icon: string, command: string): Node {
  const n = leaf(label, icon);
  n.command = { command, title: label };
  return n;
}

export function registerSidebar(
  current: CurrentProject,
  state: State,
  activity: BuildActivity,
): { provider: SidebarProvider; disposables: vscode.Disposable[] } {
  const provider = new SidebarProvider(current, state, activity);
  const view = vscode.window.createTreeView('ueStation.sidebar', { treeDataProvider: provider });
  const updateMessage = () => {
    const info = current.info;
    view.message = info?.error ?? (info?.engine && !info.engine.found ? info.engine.reason : undefined);
  };
  updateMessage();
  return { provider, disposables: [provider, view, current.onDidChange(updateMessage)] };
}
