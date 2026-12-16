; Prism Agent —— NSIS 卸载自定义脚本（electron-builder build.nsis.include 引用）。
;
; 配合 desktop/package.json 的 deleteAppDataOnUninstall: false（卸载保留 userData）：
;   · customUnWelcomePage：卸载欢迎页说明「凭据会清除、用户数据保留在哪、如何彻底删除」；
;   · customUnInstall：卸载时只删除凭据密文文件（model-key.enc / git-tokens.enc），
;     不动工作区文件、数据库（data/agent.db）与历史记录；更新（覆盖安装）时不删。
;
; 生效时机：electron-builder 的卸载器是上一次安装写到磁盘的 Uninstall *.exe，
; 所以本脚本在「带本脚本的版本装过之后」的卸载才生效。
; 本文件必须是 UTF-8 with BOM（NSIS 3 Unicode 按 BOM 识别编码；无 BOM 会按系统 ANSI 页解码，中文会乱码）。

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "卸载 Prism Agent"
  !define MUI_WELCOMEPAGE_TEXT "卸载会移除 Prism Agent，并清除本机保存的 API Key 与代码托管令牌。$\r$\n$\r$\n你的工作区文件、数据库与历史记录不会被卸载删除：默认位于 %APPDATA%\prism-agent-desktop（旧工坊的数据位于 %APPDATA%\agent-workbench；如设置过 PRISM_LEGACY_USER_DATA，则位于该变量指向的目录）。$\r$\n$\r$\n如需彻底删除这些数据，请在卸载完成后手动删除上述目录。"
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

!macro customUnInstall
  ; 更新（覆盖安装）时旧卸载器也会执行本宏，不能删用户凭据。
  ${ifNot} ${isUpdated}
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}
    ; Electron 的 userData 默认取 package.json 的 name → %APPDATA%\prism-agent-desktop；
    ; 旧工坊（name: agent-workbench）的用户数据目录一并清凭据（key 文件名同名）。
    ; 只删两个 safeStorage 密文文件；model-config.enc 不含 Key，随用户数据保留。
    Delete "$APPDATA\${APP_PACKAGE_NAME}\model-key.enc"
    Delete "$APPDATA\${APP_PACKAGE_NAME}\git-tokens.enc"
    Delete "$APPDATA\agent-workbench\model-key.enc"
    Delete "$APPDATA\agent-workbench\git-tokens.enc"
    DetailPrint "Prism Agent: 已清除凭据文件（用户工作区与数据库保留）。"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  ${endIf}
!macroend
