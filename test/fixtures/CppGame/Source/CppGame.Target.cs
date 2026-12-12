using UnrealBuildTool;
using System.Collections.Generic;

public class CppGameTarget : TargetRules
{
	public CppGameTarget(TargetInfo Target) : base(Target)
	{
		// Type = TargetType.Editor;  (commented out: must not count)
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.V6;
		ExtraModuleNames.AddRange( new string[] { "CppGame" } );
	}
}
