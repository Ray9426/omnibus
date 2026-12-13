; Omnibus-W 安装器自定义逻辑
;
; 目标
;   1) 默认安装目录改成 D:\Omnibus
;   2) 目录不存在时也能直接点「安装」（装的时候自动建）
;
; 背景
;   · electron-builder 默认给的是 %LOCALAPPDATA%\Programs\Omnibus-W
;   · NSIS 的目录页会从 HKCU\Software\{APP_GUID}\InstallLocation 读「上次装到哪」，
;     读不到才用默认值。这个键就是 multiUser.nsh 里的 INSTALL_REGISTRY_KEY。
;   · 用户在「安装模式」页选「仅为我安装」时，setInstallModePerUser 会用注册表里的值
;     覆盖 $INSTDIR —— 所以光在 customInit 里设 $INSTDIR 不够，注册表也得预置好。
;
; 关于「目录不存在就点不了安装」
;   NSIS 不是因为目录不存在才禁用按钮，而是当 $INSTDIR 为空或畸形时
;   （比如之前测试留下的 "D:OmniTest"，反斜杠都丢了）判定路径无效才禁用。
;   路径合法时目录不存在照样能点，安装时 SetOutPath 会自动创建。
;   这里对 $INSTDIR 做兜底，保证它始终是合法绝对路径。
;
; 注意：这里只用 NSIS 内置指令（StrCpy / IfFileExists / StrCmp），
;       不依赖 LogicLib / FileFunc —— 避免宏展开顺序带来的不确定性。

!define DEFAULT_ROOT "D:\Omnibus"

!macro customInit
  ; ---- 默认安装根目录：D 盘存在就用 D:\Omnibus ----
  StrCpy $INSTDIR "${DEFAULT_ROOT}"
  IfFileExists "D:\*.*" 0 no_d_drive
    Goto dir_ready
  no_d_drive:
    ; 没有 D 盘 —— 回退到当前用户的 Programs 目录
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs"
  dir_ready:

  ; ---- 兜底：$INSTDIR 为空时给个合法值，避免「安装」按钮被禁用 ----
  StrCmp $INSTDIR "" 0 instdir_ok
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs"
  instdir_ok:

  ; ---- 预置「上次安装位置」：用户在安装模式页选「仅为我安装」时，
  ;      setInstallModePerUser 读到的就是 D:\Omnibus，而不是 LocalAppData\Programs\Omnibus-W。
  ;      安装完成后安装器会自己把实际路径写回这个键。 ----
  IfFileExists "D:\*.*" 0 no_reg_write
    WriteRegStr HKCU "Software\${APP_GUID}" "InstallLocation" "${DEFAULT_ROOT}"
  no_reg_write:
!macroend
