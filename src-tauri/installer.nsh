!include "x64.nsh"
Var LinknestCliWasOwned

!macro NSIS_HOOK_PREINSTALL
  StrCpy $LinknestCliWasOwned 0
  ${DisableX64FSRedirection}
  SetRegView 64
  IfFileExists "$SYSDIR\linknest-cli.exe" 0 linknest_preinstall_done
  ReadRegStr $2 HKLM "SOFTWARE\LinkNest\CLI" "InstallDir"
  StrCmp $2 "$INSTDIR" 0 linknest_preinstall_conflict
  IfFileExists "$INSTDIR\linknest-cli.exe" 0 linknest_preinstall_conflict
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_preinstall_backup linknest_preinstall_conflict
linknest_preinstall_backup:
  InitPluginsDir
  ClearErrors
  CopyFiles /SILENT "$INSTDIR\linknest-cli.exe" "$PLUGINSDIR\linknest-cli.previous.exe"
  IfErrors linknest_preinstall_conflict
  StrCpy $LinknestCliWasOwned 1
linknest_preinstall_done:
  SetRegView lastused
  ${EnableX64FSRedirection}
  Goto linknest_preinstall_end
linknest_preinstall_conflict:
  SetRegView lastused
  ${EnableX64FSRedirection}
  MessageBox MB_ICONSTOP|MB_OK "System32 linknest-cli.exe is not owned by this installation. It was left unchanged."
  Abort
linknest_preinstall_end:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  ClearErrors
  CopyFiles /SILENT "$INSTDIR\payload\linknest-cli.bin" "$INSTDIR\linknest-cli.exe"
  IfErrors linknest_install_rollback
  Delete "$INSTDIR\payload\linknest-cli.bin"
  RMDir "$INSTDIR\payload"
  ClearErrors
  CopyFiles /SILENT "$INSTDIR\linknest-cli.exe" "$PLUGINSDIR\linknest-cli.new.exe"
  IfErrors linknest_install_rollback
  ${DisableX64FSRedirection}
  SetRegView 64
  IfFileExists "$SYSDIR\linknest-cli.exe" 0 linknest_publish_new_cli
  StrCmp $LinknestCliWasOwned 1 0 linknest_install_rollback
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$PLUGINSDIR\linknest-cli.previous.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_stage_owned_cli linknest_install_rollback
 linknest_stage_owned_cli:
  ClearErrors
  CopyFiles /SILENT "$PLUGINSDIR\linknest-cli.new.exe" "$SYSDIR\linknest-cli.new.exe"
  IfErrors linknest_install_rollback
  Delete "$SYSDIR\linknest-cli.old.exe"
  ClearErrors
  Rename "$SYSDIR\linknest-cli.exe" "$SYSDIR\linknest-cli.old.exe"
  IfErrors linknest_install_rollback
  ClearErrors
  Rename "$SYSDIR\linknest-cli.new.exe" "$SYSDIR\linknest-cli.exe"
  IfErrors linknest_restore_system_cli
  Goto linknest_register_cli
 linknest_publish_new_cli:
  ClearErrors
  CopyFiles /SILENT "$PLUGINSDIR\linknest-cli.new.exe" "$SYSDIR\linknest-cli.new.exe"
  IfErrors linknest_install_rollback
  ClearErrors
  Rename "$SYSDIR\linknest-cli.new.exe" "$SYSDIR\linknest-cli.exe"
  IfErrors linknest_install_rollback
  Goto linknest_register_cli
 linknest_restore_system_cli:
  IfFileExists "$SYSDIR\linknest-cli.exe" linknest_install_rollback linknest_restore_missing_cli
 linknest_restore_missing_cli:
  Rename "$SYSDIR\linknest-cli.old.exe" "$SYSDIR\linknest-cli.exe"
  Goto linknest_install_rollback
 linknest_register_cli:
  IfErrors linknest_install_rollback
  ClearErrors
  WriteRegStr HKLM "SOFTWARE\LinkNest\CLI" "InstallDir" "$INSTDIR"
  IfErrors linknest_install_rollback
  Delete "$PLUGINSDIR\linknest-cli.old.exe"
  SetRegView lastused
  ${EnableX64FSRedirection}
  Goto linknest_install_done
 linknest_install_rollback:
  IfFileExists "$SYSDIR\linknest-cli.exe" 0 linknest_restore_previous_cli
  IfFileExists "$INSTDIR\linknest-cli.exe" 0 linknest_rollback_finish
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_rollback_system_is_new linknest_rollback_finish
linknest_rollback_system_is_new:
  StrCmp $LinknestCliWasOwned 1 linknest_check_previous_cli linknest_delete_new_cli
linknest_check_previous_cli:
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$PLUGINSDIR\linknest-cli.previous.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_restore_previous_cli linknest_rollback_finish
 linknest_restore_previous_cli:
  IfFileExists "$SYSDIR\linknest-cli.old.exe" 0 linknest_restore_previous_copy
  Rename "$SYSDIR\linknest-cli.old.exe" "$SYSDIR\linknest-cli.exe"
  IfFileExists "$SYSDIR\linknest-cli.exe" linknest_rollback_finish linknest_restore_previous_copy
 linknest_restore_previous_copy:
  CopyFiles /SILENT "$PLUGINSDIR\linknest-cli.previous.exe" "$SYSDIR\linknest-cli.exe"
  Goto linknest_rollback_finish
linknest_delete_new_cli:
  IfFileExists "$SYSDIR\linknest-cli.exe" 0 linknest_rollback_finish
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_delete_verified_new_cli linknest_rollback_finish
linknest_delete_verified_new_cli:
  Delete "$SYSDIR\linknest-cli.exe"
linknest_rollback_finish:
  SetRegView lastused
  ${EnableX64FSRedirection}
  MessageBox MB_ICONSTOP|MB_OK "Could not safely install or register linknest-cli.exe."
  Abort
linknest_install_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${DisableX64FSRedirection}
  SetRegView 64
  ReadRegStr $2 HKLM "SOFTWARE\LinkNest\CLI" "InstallDir"
  StrCmp $2 "$INSTDIR" 0 linknest_uninstall_done
  IfFileExists "$SYSDIR\linknest-cli.exe" 0 linknest_uninstall_owner
  IfFileExists "$INSTDIR\linknest-cli.exe" 0 linknest_uninstall_preserve
  nsExec::ExecToStack '"$SYSDIR\fc.exe" /b "$SYSDIR\linknest-cli.exe" "$INSTDIR\linknest-cli.exe"'
  Pop $0
  Pop $1
  StrCmp $0 0 linknest_uninstall_delete_system linknest_uninstall_preserve
linknest_uninstall_delete_system:
  Delete "$SYSDIR\linknest-cli.exe"
linknest_uninstall_owner:
  DeleteRegKey HKLM "SOFTWARE\LinkNest\CLI"
  Goto linknest_uninstall_done
linknest_uninstall_preserve:
  DeleteRegKey HKLM "SOFTWARE\LinkNest\CLI"
  DetailPrint "System32 linknest-cli.exe changed; preserving it and clearing the stale ownership record."
linknest_uninstall_done:
  SetRegView lastused
  ${EnableX64FSRedirection}
!macroend
