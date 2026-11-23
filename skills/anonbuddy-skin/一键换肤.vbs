' AnonBuddy Skin - silent entry point.
'
' Double-click this file instead of the .bat when you would rather not see a
' console window. It does the same thing: start WorkBuddy with the CDP port open,
' wait for the renderer, inject the skin, then wire the desktop icon, Start Menu
' entry and autostart value to this same flow.
'
' The .bat file is still shipped on purpose: it prints the full explanation and
' pauses at the end, which is what you want the first time around, or when
' something goes wrong.
'
' Keep this file ASCII-only.

Option Explicit

Dim shell, fso, here, target, cmd

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

here = fso.GetParentFolderName(WScript.ScriptFullName)
target = fso.BuildPath(here, "scripts\autoskin-launch.vbs")

If Not fso.FileExists(target) Then
  MsgBox "scripts\autoskin-launch.vbs is missing next to this launcher:" & vbCrLf & target, _
         16, "AnonBuddy Skin"
  WScript.Quit 1
End If

cmd = """" & target & """ --prefer cn --port 9334 --theme last --timeout 300 --setup"

' 0 = hidden window, False = do not wait for it to finish.
shell.Run cmd, 0, False
