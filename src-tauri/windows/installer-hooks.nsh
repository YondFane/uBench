!macro UBenchRefreshIcon path
  !define /ifndef SHCNE_UPDATEITEM 0x2000
  !define /ifndef SHCNF_PATHW_FLUSHNOWAIT 0x3005
  ${If} ${FileExists} "${path}"
    Push $0
    StrCpy $0 "${path}"
    System::Call 'shell32::SHChangeNotify(i ${SHCNE_UPDATEITEM}, i ${SHCNF_PATHW_FLUSHNOWAIT}, w r0, p 0)'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !ifmacrodef UBenchUpgrade
    !insertmacro UBenchUpgrade
  !endif

  ; Refresh existing pins without unpinning or creating a new taskbar item.
  ; 刷新已有固定项，不取消固定或创建新固定项。
  !insertmacro UBenchRefreshIcon "$INSTDIR\${MAINBINARYNAME}.exe"
  !insertmacro UBenchRefreshIcon "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${PRODUCTNAME}.lnk"
!macroend
