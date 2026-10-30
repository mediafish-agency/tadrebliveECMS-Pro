; ECMS Pro installer hooks (tauri.conf.json bundle.windows.nsis.installerHooks).
;
; Records the name this installer was run under, so a copy downloaded from a center's own address ties the app to that
; center (src/tag.rs parses and the app verifies it against /api/boot; nothing here trusts it). Only a name with the
; center prefix is written: an automatic update (the generic file, from a temp folder) keeps the tie it found.
; A real uninstall removes it; the old uninstaller run during an update (/UPDATE) does not. docs: apps/desktop/README.md.

!define ECMS_TIE_KEY "Software\live.tadreb.ecms"

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  StrCpy $0 $EXEFILE 15
  ${If} $0 == "ECMS-Pro-Setup-"
    WriteRegStr HKCU "${ECMS_TIE_KEY}" "InstallerName" $EXEFILE
  ${EndIf}
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "${ECMS_TIE_KEY}" "InstallerName"
    DeleteRegKey /ifempty HKCU "${ECMS_TIE_KEY}"
  ${EndIf}
!macroend
