import { strict as assert } from 'assert';
import { describe, it } from 'node:test';
import { commandLineOpensProject } from '../src/editorProcess';
import { parseProcessJson } from '../src/platform/windowsProcesses';
import { quote, commandLine } from '../src/commandLine';

describe('editor process matching', () => {
  const uproject = 'C:\\work\\Unreal Projects\\MyGame\\MyGame.uproject';

  it('matches quoted, unquoted and forward-slash command lines, any case', () => {
    assert.ok(commandLineOpensProject(`"D:\\UE_5.7\\Engine\\Binaries\\Win64\\UnrealEditor.exe" "${uproject}"`, uproject));
    assert.ok(commandLineOpensProject('UnrealEditor.exe c:/WORK/unreal projects/mygame/MyGame.uproject -skipcompile', uproject));
  });

  it('does not match other projects or a bare editor', () => {
    assert.ok(!commandLineOpensProject('UnrealEditor.exe "C:\\work\\Unreal Projects\\Other\\Other.uproject"', uproject));
    assert.ok(!commandLineOpensProject('"D:\\UE_5.7\\Engine\\Binaries\\Win64\\UnrealEditor.exe"', uproject));
  });

  it('parses PowerShell process JSON (single object, array, empty)', () => {
    assert.deepEqual(parseProcessJson(''), []);
    assert.deepEqual(parseProcessJson('{"ProcessId":12,"CommandLine":"a b"}'), [{ pid: 12, commandLine: 'a b' }]);
    assert.deepEqual(parseProcessJson('[{"ProcessId":1,"CommandLine":null},{"ProcessId":2,"CommandLine":"x"}]'), [
      { pid: 1, commandLine: '' },
      { pid: 2, commandLine: 'x' },
    ]);
    assert.deepEqual(parseProcessJson('garbage'), []);
  });
});

describe('command line quoting', () => {
  it('quotes paths with spaces once', () => {
    assert.equal(quote('D:\\Epic Games\\UE_5.7\\Build.bat'), '"D:\\Epic Games\\UE_5.7\\Build.bat"');
    assert.equal(quote('C:\\UE\\Build.bat'), 'C:\\UE\\Build.bat');
    assert.equal(quote('"already quoted"'), '"already quoted"');
    assert.equal(
      commandLine('D:\\Epic Games\\Build.bat', ['Game', `-Project=${quote('C:\\My Projects\\G.uproject')}`]),
      '"D:\\Epic Games\\Build.bat" Game -Project="C:\\My Projects\\G.uproject"',
    );
  });
});
