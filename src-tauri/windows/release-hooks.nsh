; Only stable installers can discover the former per-user installation.
; 只有正式安装包可以查找原来的用户级安装。
!include "${__FILEDIR__}\installer-hooks.nsh"
!define LegacyInstall "Software\uterm\uTerm"
!define LegacyUninstall "Software\Microsoft\Windows\CurrentVersion\Uninstall\uTerm"
InstallDirRegKey HKCU "${LegacyInstall}" ""
Var LegacyUpgrade

!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $0 HKCU "${LegacyUninstall}" "InstallLocation"
  ReadRegStr $1 HKCU "${LegacyUninstall}" "MainBinaryName"
  ReadRegStr $2 HKCU "${LegacyUninstall}" "UninstallString"
  ${If} $0 == '"$INSTDIR"'
  ${AndIf} $1 == "uterm.exe"
  ${AndIf} $2 == '"$INSTDIR\uninstall.exe"'
  ${AndIf} ${FileExists} "$INSTDIR\uterm.exe"
    !insertmacro CheckIfAppIsRunning "uterm.exe" "${PRODUCTNAME}"
    StrCpy $LegacyUpgrade 1
  ${EndIf}
!macroend

!macro UBenchMoveShortcut folder
  !insertmacro IsShortcutTarget "${folder}\uTerm.lnk" "$INSTDIR\uterm.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro SetShortcutTarget "${folder}\uTerm.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    ${IfNot} ${FileExists} "${folder}\uBench.lnk"
      Rename "${folder}\uTerm.lnk" "${folder}\uBench.lnk"
    ${Else}
      !insertmacro IsShortcutTarget "${folder}\uBench.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      Pop $0
      ${If} $0 = 1
        Delete "${folder}\uTerm.lnk"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro UBenchUpgrade
  ${If} $LegacyUpgrade = 1
    !insertmacro UBenchMoveShortcut "$SMPROGRAMS"
    !insertmacro UBenchMoveShortcut "$DESKTOP"
    !define LegacyPin "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\uTerm.lnk"
    !insertmacro IsShortcutTarget "${LegacyPin}" "$INSTDIR\uterm.exe"
    Pop $0
    ${If} $0 = 1
      !insertmacro SetShortcutTarget "${LegacyPin}" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro UBenchRefreshIcon "${LegacyPin}"
    ${EndIf}

    ; Keep the user's startup approval state when changing the Run value name.
    ; 更改启动项名称时保留用户设置的启用状态。
    !define LoginKey "Software\Microsoft\Windows\CurrentVersion\Run"
    !define StartupKey "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
    ReadRegStr $0 HKCU "${LoginKey}" "uTerm"
    ${If} $0 == "$INSTDIR\uterm.exe --autostart"
    ${OrIf} $0 == '"$INSTDIR\uterm.exe" --autostart'
      System::Alloc 256
      Pop $2
      StrCpy $3 256
      System::Call 'advapi32::RegGetValueW(p 0x80000001,w "${StartupKey}",w "uTerm",i 8,p 0,p r2,*i r3 r3)i.r1'
      ${If} $1 = 0
        System::Call 'advapi32::RegSetKeyValueW(p 0x80000001,w "${StartupKey}",w "uBench",i 3,p r2,i r3)i.r1'
      ${ElseIf} $1 = 2
        StrCpy $1 0
      ${EndIf}
      System::Free $2
      ${If} $1 = 0
        ClearErrors
        WriteRegStr HKCU "${LoginKey}" "uBench" '"$INSTDIR\${MAINBINARYNAME}.exe" --autostart'
        ${IfNot} ${Errors}
          DeleteRegValue HKCU "${LoginKey}" "uTerm"
          DeleteRegValue HKCU "${StartupKey}" "uTerm"
        ${EndIf}
      ${Else}
        WriteRegStr HKCU "${LoginKey}" "uTerm" '"$INSTDIR\${MAINBINARYNAME}.exe" --autostart'
      ${EndIf}
    ${EndIf}

    ; Retire the old record only after the replacement uninstaller is registered.
    ; 确认新卸载程序已注册后再清理原记录。
    ReadRegStr $0 HKCU "${UNINSTKEY}" "UninstallString"
    ${If} $0 == '"$INSTDIR\uninstall.exe"'
      DeleteRegKey HKCU "${LegacyUninstall}"
      DeleteRegValue HKCU "${LegacyInstall}" ""
      DeleteRegKey /ifempty HKCU "${LegacyInstall}"
      Delete "$INSTDIR\uterm.exe"
      Delete "$INSTDIR\licenses\uTerm-LICENSE.txt"
      Delete "$INSTDIR\licenses\uTerm-NOTICE.txt"
    ${EndIf}
  ${EndIf}
!macroend
