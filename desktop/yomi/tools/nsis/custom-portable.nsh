; Omnibus-W 安装器自定义逻辑
; 1) 默认安装目录：D 盘存在时用 D:\Omnibus，否则当前用户 Programs 下；目录不存在也能直接点「安装」（SetOutPath 会自动创建）
; 2) 预置「上次安装位置」注册表值，避免「仅为我安装」模式把 $INSTDIR 覆盖为畸形/空路径导致按钮置灰
; 只用 NSIS 内置指令（StrCpy / IfFileExists / StrCmp / WriteRegStr），不依赖 LogicLib / FileFunc。

!define DEFAULT_ROOT "D:\Omnibus"

!macro customInit
  IfFileExists "D:\*.*" 0 no_d_drive
    StrCpy $INSTDIR "${DEFAULT_ROOT}"
    WriteRegStr HKCU "Software\${APP_GUID}" "InstallLocation" "${DEFAULT_ROOT}"
    Goto instdir_ok
  no_d_drive:
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Omnibus-W"
  instdir_ok:
  StrCmp $INSTDIR "" 0 instdir_done
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Omnibus-W"
  instdir_done:
!macroend