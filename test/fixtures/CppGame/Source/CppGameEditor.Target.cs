using UnrealBuildTool;
using System.Collections.Generic;

public class CppGameEditorTarget : TargetRules
{
	public CppGameEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.V6;
		ExtraModuleNames.AddRange( new string[] { "CppGame" } );
	}
}
