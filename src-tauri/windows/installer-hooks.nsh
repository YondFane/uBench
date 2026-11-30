; Tauri derives the NSIS install path and uninstall key from the product name.
; Tauri 根据产品名生成 NSIS 安装路径和卸载注册表项。
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "uBench"
!macroend
