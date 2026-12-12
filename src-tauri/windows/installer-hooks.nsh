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

; Tauri derives the NSIS install path and uninstall key from the product name.
; Tauri 根据产品名生成 NSIS 安装路径和卸载注册表项。
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "uBench"

  ; In-place upgrades keep both paths, so notify Explorer without rewriting the user's pin.
  ; 原路径升级会保留这两个路径，因此只通知资源管理器，不改写用户的任务栏固定项。
  !insertmacro UBenchRefreshIcon "$INSTDIR\${MAINBINARYNAME}.exe"
  !insertmacro UBenchRefreshIcon "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${PRODUCTNAME}.lnk"
!macroend
