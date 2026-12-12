// Status bar: `$(project) Name · UE 5.7 · Built 12m ago ✓` plus a separate build button.
import * as vscode from 'vscode';
import type { CurrentProject, ProjectInfo } from '../current';
import { formatAgo, formatDuration, shortEngineVersion } from '../format';
import type { BuildRecord, State } from '../state';
import { canBuild } from './setup';

export interface BuildActivity {
  readonly isBuilding: boolean;
  readonly onDidChangeBuilding: vscode.Event<boolean>;
}

export class StatusBar implements vscode.Disposable {
  private readonly project = vscode.window.createStatusBarItem('ueStation.project', vscode.StatusBarAlignment.Left, 50);
  private readonly build = vscode.window.createStatusBarItem('ueStation.build', vscode.StatusBarAlignment.Left, 49);
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly current: CurrentProject,
    private readonly state: State,
    private readonly activity?: BuildActivity,
  ) {
    this.project.name = 'UE Station: Project';
    this.build.name = 'UE Station: Build';
    this.disposables.push(
      this.project,
      this.build,
      current.onDidChange(() => this.update()),
      state.onDidChangeBuilds(() => this.update()),
    );
    if (activity) this.disposables.push(activity.onDidChangeBuilding(() => this.update()));
    // Keep "12m ago" fresh.
    const timer = setInterval(() => this.update(), 30_000);
    this.disposables.push({ dispose: () => clearInterval(timer) });
    this.update();
  }

  update(): void {
    const info = this.current.info;
    if (!this.state.selectedProject) {
      this.project.text = '$(project) No Unreal project';
      this.project.tooltip = 'Pick an Unreal project';
      this.project.command = 'ueStation.pickProject';
      this.project.backgroundColor = undefined;
      this.project.show();
      this.build.hide();
      return;
    }
    this.project.command = 'ueStation.switchProject';
    if (!info) {
      // Still resolving.
      this.project.text = `$(loading~spin) ${projectName(this.state.selectedProject)}`;
      this.project.tooltip = undefined;
      this.project.show();
      this.build.hide();
      return;
    }

    const parts = [`$(project) ${info.name}`];
    let warning = false;
    if (info.error) {
      parts.push('unreadable');
      warning = true;
    } else {
      const ver = shortEngineVersion(info.project!.engineAssociation, this.current.engine?.version);
      const ue = ver ? `UE ${ver}` : 'UE (custom)';
      if (info.engine?.found) {
        parts.push(ue);
      } else {
        parts.push(`${ue} missing`);
        warning = true;
      }
      if (!info.blueprintOnly) parts.push(this.activity?.isBuilding ? 'Building…' : buildSummary(this.state.lastBuild(info.path)));
    }
    this.project.text = parts.join(' · ');
    this.project.tooltip = this.tooltip(info);
    this.project.backgroundColor = warning ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.project.show();

    if (canBuild(info)) {
      const building = !!this.activity?.isBuilding;
      this.build.text = building ? '$(sync~spin)' : '$(tools)';
      this.build.tooltip = building ? 'Building… (click to show)' : `Build ${info.editorTarget}`;
      this.build.command = building ? 'ueStation.showBuild' : 'ueStation.build';
      this.build.show();
    } else {
      this.build.hide();
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private tooltip(info: ProjectInfo): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`**${info.name}**\n\n`);
    md.appendText(info.path);
    md.appendMarkdown('\n\n');
    if (info.error) {
      md.appendText(info.error);
    } else if (info.engine?.found) {
      const e = info.engine.engine;
      md.appendText(`Engine ${e.version ?? info.project!.engineAssociation} — ${e.root}`);
    } else if (info.engine) {
      md.appendText(info.engine.reason);
    }
    const last = this.state.lastBuild(info.path);
    if (last && !info.blueprintOnly) {
      md.appendMarkdown('\n\n');
      md.appendText(describeBuild(last));
    }
    if (info.blueprintOnly) md.appendMarkdown('\n\nBlueprint-only project (nothing to build)');
    md.appendMarkdown('\n\n_Click to switch project_');
    return md;
  }
}

export function buildSummary(last: BuildRecord | undefined): string {
  if (!last) return 'Not built';
  if (last.source === 'task' && last.exitCode === undefined) return `Build cancelled ${formatAgo(last.start)}`;
  const end = last.start + (last.durationMs ?? 0);
  const mark = last.exitCode === undefined ? '' : last.exitCode === 0 ? ' ✓' : ' ✗';
  return `Built ${formatAgo(end)}${mark}`;
}

export function describeBuild(b: BuildRecord): string {
  const when = new Date(b.start).toLocaleString();
  if (b.source === 'external') return `Binaries updated ${when} (built outside UE Station)`;
  const result = b.exitCode === 0 ? 'succeeded' : b.exitCode === undefined ? 'was cancelled' : `failed (exit code ${b.exitCode})`;
  const dur = b.durationMs !== undefined ? ` in ${formatDuration(b.durationMs)}` : '';
  return `${b.target ?? 'Build'} ${b.configuration ?? ''} ${result}${dur} — ${when}`.replace(/\s+/g, ' ');
}

function projectName(p: string): string {
  return p.replace(/^.*[\\/]/, '').replace(/\.uproject$/i, '');
}
