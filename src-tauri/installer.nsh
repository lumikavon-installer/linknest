!include "x64.nsh"
!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_LANGDLL_ALLLANGUAGES
!define LINKNEST_LANGUAGE_FILE "install-language.txt"
!define LINKNEST_CHINESE_LANGID 2052
!define LINKNEST_CLI_SOURCE "${__FILEDIR__}\resources\linknest-cli.bin"
!define LINKNEST_CLI_KEY "SOFTWARE\LinkNest\CLI"
Var LinknestCliWasOwned
Var LinkNestPreviousCliOwner
Var LinkNestSystemStage
Var LinkNestAppStage
Var LinkNestShortcutName
Var LinkNestOtherShortcutName
Var LinkNestShortcutTarget

!macro LinkNestLocalizeShortcut folder
  !insertmacro IsShortcutTarget "${folder}\$LinkNestOtherShortcutName.lnk" "$LinkNestShortcutTarget"
  Pop $0
  ${If} $0 = 1
    ${IfNot} ${FileExists} "${folder}\$LinkNestShortcutName.lnk"
      Rename "${folder}\$LinkNestOtherShortcutName.lnk" "${folder}\$LinkNestShortcutName.lnk"
    ${Else}
      !insertmacro IsShortcutTarget "${folder}\$LinkNestShortcutName.lnk" "$LinkNestShortcutTarget"
      Pop $0
      ${If} $0 = 1
        Delete "${folder}\$LinkNestOtherShortcutName.lnk"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

Function .onGUIEnd
  ; The interactive finish page creates its optional desktop shortcut after POSTINSTALL.
  ${If} $LinkNestShortcutTarget != ""
    !insertmacro LinkNestLocalizeShortcut "$DESKTOP"
  ${EndIf}
FunctionEnd

!macro LinkNestLockInstaller
  System::Call 'kernel32::CreateMutexW(p 0, i 1, w "Global\LinkNestInstaller") p.r0 ?e'
  Pop $1
  ${If} $0 P= 0
  ${OrIf} $1 = 183 ; ERROR_ALREADY_EXISTS
    MessageBox MB_ICONSTOP|MB_OK "Another LinkNest installation is in progress." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  ; Keep the handle until the installer or uninstaller exits.
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro LinkNestLockInstaller
  StrCpy $LinknestCliWasOwned 0
  ${DisableX64FSRedirection}
  SetRegView 64
  ReadRegStr $LinkNestPreviousCliOwner HKLM "${LINKNEST_CLI_KEY}" "InstallDir"
  IfFileExists "$SYSDIR\linknest-cli.exe" 0 linknest_preinstall_done
  StrCmp $LinkNestPreviousCliOwner "$INSTDIR" 0 linknest_preinstall_conflict
  IfFileExists "$INSTDIR\linknest-cli.exe" 0 linknest_preinstall_recover
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_preinstall_owned
 linknest_preinstall_recover:
  IfFileExists "$INSTDIR\linknest-cli.previous.exe" 0 linknest_preinstall_conflict
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.previous.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 0 linknest_preinstall_conflict
  System::Call 'kernel32::MoveFileExW(w "$INSTDIR\linknest-cli.previous.exe", w "$INSTDIR\linknest-cli.exe", i 9) i.r0'
  StrCmp $0 0 linknest_preinstall_conflict
 linknest_preinstall_owned:
  Delete "$INSTDIR\linknest-cli.previous.exe"
  StrCpy $LinknestCliWasOwned 1
linknest_preinstall_done:
  SetRegView lastused
  ${EnableX64FSRedirection}
  Goto linknest_preinstall_end
linknest_preinstall_conflict:
  SetRegView lastused
  ${EnableX64FSRedirection}
  MessageBox MB_ICONSTOP|MB_OK "System32 linknest-cli.exe is already in use by a different installation." /SD IDOK
  SetErrorLevel 1
  Abort
linknest_preinstall_end:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=linknest-cli.exe "${LINKNEST_CLI_SOURCE}"
  SetOutPath "$INSTDIR"
  ${DisableX64FSRedirection}
  SetRegView 64
  GetTempFileName $LinkNestSystemStage "$SYSDIR"
  GetTempFileName $LinkNestAppStage "$INSTDIR"
  ${If} $LinkNestSystemStage == ""
  ${OrIf} $LinkNestAppStage == ""
    Goto linknest_cli_error
  ${EndIf}
  System::Call 'kernel32::CopyFileW(w "$PLUGINSDIR\linknest-cli.exe", w "$LinkNestSystemStage", i 0) i.r0'
  StrCmp $0 0 linknest_cli_error
  System::Call 'kernel32::CopyFileW(w "$PLUGINSDIR\linknest-cli.exe", w "$LinkNestAppStage", i 0) i.r0'
  StrCmp $0 0 linknest_cli_error
  ${If} ${FileExists} "$INSTDIR\linknest-cli.exe"
    ClearErrors
    Rename "$INSTDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.previous.exe"
    IfErrors linknest_cli_error
  ${EndIf}
  ClearErrors
  Rename "$LinkNestAppStage" "$INSTDIR\linknest-cli.exe"
  IfErrors linknest_restore_app_cli
  ClearErrors
  WriteRegStr HKLM "${LINKNEST_CLI_KEY}" "InstallDir" "$INSTDIR"
  IfErrors linknest_remove_app_cli
  ; MOVEFILE_WRITE_THROUGH, with replacement only for a verified existing copy.
  IntOp $1 8 | $LinknestCliWasOwned
  System::Call 'kernel32::MoveFileExW(w "$LinkNestSystemStage", w "$SYSDIR\linknest-cli.exe", i r1) i.r0'
  StrCmp $0 0 linknest_restore_cli_owner
  Delete "$INSTDIR\linknest-cli.previous.exe"
  SetRegView lastused
  ${EnableX64FSRedirection}
  Goto linknest_install_done
 linknest_restore_cli_owner:
  ${If} $LinkNestPreviousCliOwner == ""
    DeleteRegKey HKLM "${LINKNEST_CLI_KEY}"
  ${Else}
    WriteRegStr HKLM "${LINKNEST_CLI_KEY}" "InstallDir" "$LinkNestPreviousCliOwner"
  ${EndIf}
 linknest_remove_app_cli:
  Delete "$INSTDIR\linknest-cli.exe"
 linknest_restore_app_cli:
  Rename "$INSTDIR\linknest-cli.previous.exe" "$INSTDIR\linknest-cli.exe"
 linknest_cli_error:
  ${If} $LinkNestAppStage != ""
    Delete "$LinkNestAppStage"
  ${EndIf}
  ${If} $LinkNestSystemStage != ""
    Delete "$LinkNestSystemStage"
  ${EndIf}
  SetRegView lastused
  ${EnableX64FSRedirection}
  MessageBox MB_ICONSTOP|MB_OK "Could not install linknest-cli.exe. Close any running CLI commands and retry." /SD IDOK
  SetErrorLevel 1
  Abort
 linknest_install_done:
  StrCpy $0 "en"
  ${If} $LANGUAGE = ${LINKNEST_CHINESE_LANGID}
    StrCpy $0 "zh-CN"
  ${EndIf}
  ${If} ${Silent}
    ClearErrors
    FileOpen $1 "$INSTDIR\${LINKNEST_LANGUAGE_FILE}" r
    ${IfNot} ${Errors}
      FileRead $1 $2
      FileClose $1
      ${If} $2 == "zh-CN"
      ${OrIf} $2 == "en"
        StrCpy $0 $2
      ${EndIf}
    ${EndIf}
  ${EndIf}
  StrCpy $LinkNestShortcutName "LinkNest"
  StrCpy $LinkNestOtherShortcutName "我的导航"
  ${If} $0 == "zh-CN"
    StrCpy $LinkNestShortcutName "我的导航"
    StrCpy $LinkNestOtherShortcutName "LinkNest"
  ${EndIf}
  ClearErrors
  FileOpen $1 "$INSTDIR\${LINKNEST_LANGUAGE_FILE}" w
  IfErrors linknest_language_error
  FileWrite $1 $0
  FileClose $1
  IfErrors linknest_language_error
  ${IfNot} ${Silent}
    !insertmacro MUI_LANGDLL_SAVELANGUAGE
  ${EndIf}

  SetOutPath "$INSTDIR"
  StrCpy $LinkNestShortcutTarget "$INSTDIR\${MAINBINARYNAME}.exe"
  !if "${STARTMENUFOLDER}" != ""
    !insertmacro LinkNestLocalizeShortcut "$SMPROGRAMS\$AppStartMenuFolder"
  !endif
  !insertmacro LinkNestLocalizeShortcut "$SMPROGRAMS"
  !insertmacro LinkNestLocalizeShortcut "$DESKTOP"
  Goto linknest_language_done
 linknest_language_error:
  DetailPrint "Could not save the LinkNest installation language."
  SetErrorLevel 1
  Abort
 linknest_language_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro LinkNestLockInstaller
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ${DisableX64FSRedirection}
  SetRegView 64
  ReadRegStr $2 HKLM "${LINKNEST_CLI_KEY}" "InstallDir"
  StrCmp $2 "$INSTDIR" 0 linknest_uninstall_done
  IfFileExists "$SYSDIR\linknest-cli.exe" 0 linknest_uninstall_owner
  IfFileExists "$INSTDIR\linknest-cli.exe" 0 linknest_uninstall_preserve
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_uninstall_delete_system linknest_uninstall_preserve
linknest_uninstall_delete_system:
  ClearErrors
  Delete "$SYSDIR\linknest-cli.exe"
  IfErrors linknest_uninstall_error
linknest_uninstall_owner:
  DeleteRegKey HKLM "${LINKNEST_CLI_KEY}"
  Goto linknest_uninstall_done
linknest_uninstall_preserve:
  DeleteRegKey HKLM "${LINKNEST_CLI_KEY}"
  DetailPrint "System32 linknest-cli.exe changed; preserving it and clearing the stale ownership record."
linknest_uninstall_done:
  SetRegView lastused
  ${EnableX64FSRedirection}
  Goto linknest_uninstall_cli_done
 linknest_uninstall_error:
  SetRegView lastused
  ${EnableX64FSRedirection}
  MessageBox MB_ICONSTOP|MB_OK "Could not remove linknest-cli.exe. Close any running CLI commands and retry." /SD IDOK
  SetErrorLevel 1
  Abort
 linknest_uninstall_cli_done:
!macroend

!macro LinkNestRemoveChineseShortcut folder
  !insertmacro IsShortcutTarget "${folder}\我的导航.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "${folder}\我的导航.lnk"
    Delete "${folder}\我的导航.lnk"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\linknest-cli.exe"
  ${If} $UpdateMode <> 1
    ; Tauri can switch to the current user's shell context when removing application data.
    !insertmacro SetContext
    !if "${STARTMENUFOLDER}" != ""
      !insertmacro LinkNestRemoveChineseShortcut "$SMPROGRAMS\$AppStartMenuFolder"
      RMDir "$SMPROGRAMS\$AppStartMenuFolder"
    !endif
    !insertmacro LinkNestRemoveChineseShortcut "$SMPROGRAMS"
    !insertmacro LinkNestRemoveChineseShortcut "$DESKTOP"
    Delete "$INSTDIR\${LINKNEST_LANGUAGE_FILE}"
  ${EndIf}
  RMDir "$INSTDIR"
!macroend
