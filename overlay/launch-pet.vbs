Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
electron = here & "\node_modules\electron\dist\electron.exe"
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = here
sh.Run """" & electron & """ """ & here & """", 0, False
