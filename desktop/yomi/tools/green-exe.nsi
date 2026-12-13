; Omnibus-W 绿色单 exe 自解压器
; 目标：用户只拿到一个 .exe，双击即用。不安装、不写注册表、不碰 %APPDATA%。
; 做法：本 exe 内嵌应用压缩包。首次运行解压到同级目录 Omnibus-W\，然后启动它；
;       之后再运行同一个 exe 时检测到已解压，直接启动，不重复解压（秒开）。
; 数据：与应用目录同级，放在 Omnibus-W\UserData\，整个文件夹可整体搬走。

!define APP_NAME    "Omnibus-W"
!define APP_DIR     "Omnibus-W"
!define APP_EXE     "Omnibus-W.exe"
!define DATA_DIR    "UserData"
!define STAMP_NAME  ".extracted"
!define STAMP_VALUE "1"

!include "LogicLib.nsh"

Name "${APP_NAME}"
OutFile "Omnibus-W-Green-0.5.0-x64.exe"
RequestExecutionLevel user
SetCompressor /SOLID lzma
CRCCheck off
ShowInstDetails hide
ShowUninstDetails hide
SetOverwrite on

Var AppRoot
Var AppExe

Function .onInit
  ; 以本 exe 所在目录为根
  StrCpy $AppRoot "$EXEDIR\${APP_DIR}"
  StrCpy $AppExe "$AppRoot\${APP_EXE}"
FunctionEnd

Section "Run"
  ; 已解压过 -> 直接启动，不重复解包
  IfFileExists "$AppRoot\${STAMP_NAME}" 0 do_extract
  ; stamp 在，说明已解包；再确认主程序存在
  IfFileExists "$AppExe" 0 do_extract
  Goto launch

  do_extract:
  ; 清掉旧目录再解，保证干净
  RMDir /r "$AppRoot"
  SetOutPath "$AppRoot"
  ; ---- 内嵌的应用文件由构建脚本注入到这里 ----
  ; ---- 注入结束 ----
  ; 写标记文件，表示已解包
  FileOpen $0 "$AppRoot\${STAMP_NAME}" w
  FileWrite $0 "${STAMP_VALUE}"
  FileClose $0

  launch:
  ; --user-data-dir 指到同级数据目录，不碰 %APPDATA%
  ExecWait '"$AppExe" --user-data-dir="$AppRoot\${DATA_DIR}"' $0
SectionEnd
