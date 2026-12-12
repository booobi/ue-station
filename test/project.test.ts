import { strict as assert } from 'assert';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { describe, it } from 'node:test';
import {
  chooseEditorTarget,
  classifyEngineAssociation,
  isBlueprintOnly,
  latestEditorLog,
  parseTargetType,
  parseUProject,
  ProjectParseError,
  readTargets,
  readUProject,
  resolveEditorTarget,
} from '../src/project';

// Compiled to out/test, fixtures stay in test/fixtures.
const fixtures = path.join(__dirname, '..', '..', 'test', 'fixtures');
const fixture = (...p: string[]) => path.join(fixtures, ...p);

describe('readUProject', () => {
  it('parses a C++ project', async () => {
    const p = await readUProject(fixture('CppGame', 'CppGame.uproject'));
    assert.equal(p.name, 'CppGame');
    assert.equal(p.dir, fixture('CppGame'));
    assert.equal(p.engineAssociation, '5.7');
    assert.equal(p.description, 'C++ test project');
    assert.deepEqual(
      p.modules.map((m) => [m.name, m.type]),
      [
        ['CppGame', 'Runtime'],
        ['CppGameEditorTools', 'Editor'],
      ],
    );
    assert.deepEqual(p.plugins, [
      { name: 'ModelingToolsEditorMode', enabled: true },
      { name: 'PythonScriptPlugin', enabled: true },
      { name: 'OldPlugin', enabled: false },
    ]);
    assert.equal(isBlueprintOnly(p), false);
  });

  it('parses a Blueprint-only project with a BOM', async () => {
    const p = await readUProject(fixture('BlueprintGame', 'BlueprintGame.uproject'));
    assert.equal(p.engineAssociation, '5.5');
    assert.deepEqual(p.modules, []);
    assert.equal(isBlueprintOnly(p), true);
    assert.equal(p.description, undefined);
  });

  it('keeps a GUID association as written', async () => {
    const p = await readUProject(fixture('SourceBuildGame', 'SourceBuildGame.uproject'));
    assert.equal(p.engineAssociation, '{A1B2C3D4-1111-2222-3333-444455556666}');
  });

  it('rejects malformed JSON with a ProjectParseError naming the file', async () => {
    await assert.rejects(readUProject(fixture('Malformed', 'Malformed.uproject')), (err: unknown) => {
      assert.ok(err instanceof ProjectParseError);
      assert.match(err.message, /^Malformed\.uproject: not valid JSON/);
      return true;
    });
  });

  it('rejects a missing file', async () => {
    await assert.rejects(readUProject(fixture('Nope', 'Nope.uproject')), /cannot read file \(ENOENT\)/);
  });

  it('rejects JSON that is not an object', () => {
    assert.throws(() => parseUProject('[1,2]', 'x.uproject'), /expected a JSON object/);
  });

  it('tolerates missing and odd fields', () => {
    const p = parseUProject(
      '{"Modules": [{"Type": "Runtime"}, "x", {"Name": "Ok"}], "Plugins": {"Name": "x"}, "EngineAssociation": 5}',
      'Odd.uproject',
    );
    assert.deepEqual(p.modules.map((m) => m.name), ['Ok']);
    assert.deepEqual(p.plugins, []);
    assert.equal(p.engineAssociation, '');
  });
});

describe('latestEditorLog', () => {
  it('prefers <Name>.log, else the newest log, else undefined', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ue-station-'));
    try {
      assert.equal(await latestEditorLog(dir, 'Game'), undefined);
      const logs = path.join(dir, 'Saved', 'Logs');
      await fsp.mkdir(logs, { recursive: true });
      const write = async (f: string, ageS: number) => {
        await fsp.writeFile(path.join(logs, f), 'x');
        const t = new Date(Date.now() - ageS * 1000);
        await fsp.utimes(path.join(logs, f), t, t);
      };
      await write('Game-backup-2026.01.01.log', 100);
      await write('Other.log', 50);
      await write('notes.txt', 1);
      assert.equal(await latestEditorLog(dir, 'Game'), path.join(logs, 'Other.log'));
      await write('Game.log', 200);
      assert.equal(await latestEditorLog(dir, 'game'), path.join(logs, 'Game.log'));
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('classifyEngineAssociation', () => {
  it('recognises versions, GUIDs, names and empty values', () => {
    assert.deepEqual(classifyEngineAssociation('5.7'), { kind: 'version', version: '5.7' });
    assert.deepEqual(classifyEngineAssociation(' 4.27 '), { kind: 'version', version: '4.27' });
    assert.deepEqual(classifyEngineAssociation('{a1b2c3d4-1111-2222-3333-444455556666}'), {
      kind: 'guid',
      id: 'A1B2C3D4-1111-2222-3333-444455556666',
    });
    assert.deepEqual(classifyEngineAssociation('A1B2C3D4111122223333444455556666'), {
      kind: 'guid',
      id: 'A1B2C3D4111122223333444455556666',
    });
    assert.deepEqual(classifyEngineAssociation(''), { kind: 'empty' });
    assert.deepEqual(classifyEngineAssociation('MyStudioEngine'), { kind: 'name', name: 'MyStudioEngine' });
    assert.deepEqual(classifyEngineAssociation('5.7.1'), { kind: 'name', name: '5.7.1' });
  });
});

describe('Target.cs parsing', () => {
  it('reads the target type and ignores comments', () => {
    assert.equal(parseTargetType('Type = TargetType.Editor;'), 'Editor');
    assert.equal(parseTargetType('// Type = TargetType.Editor;\nType=TargetType.Game;'), 'Game');
    assert.equal(parseTargetType('/* Type = TargetType.Editor; */ Type = TargetType.Server;'), 'Server');
    assert.equal(parseTargetType('LinkType = TargetLinkType.Monolithic;'), undefined);
  });

  it('reads all targets of a project', async () => {
    const p = await readUProject(fixture('CppGame', 'CppGame.uproject'));
    assert.deepEqual(await readTargets(p), [
      { name: 'CppGame', type: 'Game' },
      { name: 'CppGameEditor', type: 'Editor' },
    ]);
  });

  it('chooses the editor target', () => {
    assert.equal(chooseEditorTarget('Game', [{ name: 'Game', type: 'Game' }, { name: 'Tools', type: 'Editor' }]), 'Tools');
    assert.equal(
      chooseEditorTarget('Game', [
        { name: 'AEditor', type: 'Editor' },
        { name: 'GameEditor', type: 'Editor' },
      ]),
      'GameEditor',
    );
    assert.equal(chooseEditorTarget('Game', [{ name: 'Game', type: 'Game' }]), 'GameEditor');
    assert.equal(chooseEditorTarget('Game', []), 'GameEditor');
  });

  it('resolves the editor target, or none for Blueprint-only projects', async () => {
    assert.equal(await resolveEditorTarget(await readUProject(fixture('CppGame', 'CppGame.uproject'))), 'CppGameEditor');
    assert.equal(
      await resolveEditorTarget(await readUProject(fixture('SourceBuildGame', 'SourceBuildGame.uproject'))),
      'SourceBuildGameEditor',
    );
    assert.equal(
      await resolveEditorTarget(await readUProject(fixture('BlueprintGame', 'BlueprintGame.uproject'))),
      undefined,
    );
  });
});
