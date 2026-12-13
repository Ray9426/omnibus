; Omnibus-W 绿色单 exe 自解压器（v3）
; 目标：用户只拿到一个 .exe，双击即用。不安装、不写注册表、不碰 %APPDATA%。
;
; 行为：
;   首次运行  提示一次（要解压约 290 MB）-> 解压到同级 Omnibus-W\ -> 启动
;   之后运行  检测到标记 -> 直接启动，不重复解包（秒开），无任何打扰
;   数据      放在同级 Omnibus-W-Data\（与应用目录平级、互不影响）
;             整个文件夹可整体搬走；重装/升级应用不会动数据
;
; 构建：node tools/build-green-exe.js（注入应用文件 + 图标）

!define APP_NAME    "Omnibus-W"
!define APP_DIR     "Omnibus-W"
!define APP_EXE     "Omnibus-W.exe"
!define DATA_DIR    "Omnibus-W-Data"
!define STAMP_NAME  ".extracted"
!define STAMP_VALUE "1"
!define APP_VER     "0.5.0"

!include "LogicLib.nsh"

Name "${APP_NAME}"
; NSIS 默认给 Name 追加 " Setup"，Caption 单独指定窗口标题
Caption "${APP_NAME} 绿色版"
OutFile "Omnibus-W-Green-0.5.0-x64.exe"
RequestExecutionLevel user
SetCompressor /SOLID lzma
CRCCheck off
ShowInstDetails hide
ShowUninstDetails hide
SetOverwrite on

; ---- 图标（由构建脚本注入）----
!ifdef ICON_FILE
  Icon "${ICON_FILE}"
!endif

; ---- 版本信息（资源管理器右键属性里能看到）----
VIProductVersion "${APP_VER}.0"
VIAddVersionKey "ProductName"     "${APP_NAME}"
VIAddVersionKey "FileDescription" "Omnibus-W portable build"
VIAddVersionKey "FileVersion"     "${APP_VER}"
VIAddVersionKey "ProductVersion"  "${APP_VER}"
VIAddVersionKey "CompanyName"     "Omnibus"
VIAddVersionKey "LegalCopyright"  "Omnibus-W"

Var AppRoot
Var AppExe
Var DataRoot

Function .onInit
  ; 以本 exe 所在目录为根
  StrCpy $AppRoot "$EXEDIR\${APP_DIR}"
  StrCpy $AppExe "$AppRoot\${APP_EXE}"
  ; 数据与应用目录平级：重装/升级应用时不会动到它
  StrCpy $DataRoot "$EXEDIR\${DATA_DIR}"
FunctionEnd

Section "Run"
  ; 已解压过 -> 直接启动，不重复解包
  IfFileExists "$AppRoot\${STAMP_NAME}" 0 do_extract
  ; stamp 在，说明已解包；再确认主程序存在
  IfFileExists "$AppExe" 0 do_extract
  Goto launch

  do_extract:
  ; 首次运行要解压约 290 MB，先说一声，别让人以为程序没反应
  ; NSIS 里换行用反引号 n（不是 \n，否则报 unknown variable/constant "n"）
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION \
    "${APP_NAME} 绿色版`n`n首次运行需要解压程序文件（约 290 MB），请稍候。`n`n数据会保存在同级目录：${DATA_DIR}`n`n继续吗？" \
    /SD IDOK IDOK keep_going
  Abort
  keep_going:
  ; 只删应用目录，不碰数据（数据在平级的 ${DATA_DIR} 里）
  RMDir /r "$AppRoot"
  SetOutPath "$AppRoot"
  ; ---- 内嵌的应用文件由构建脚本注入到这里 ----
  ; ---- 注入结束 ----
  ; 写标记文件，表示已解包
  FileOpen $0 "$AppRoot\${STAMP_NAME}" w
  FileWrite $0 "${STAMP_VALUE}"
  FileClose $0
  ; 确保数据目录存在
  CreateDirectory "$DataRoot"

  launch:
  ; --user-data-dir 指到同级数据目录，不碰 %APPDATA%
  ExecWait '"$AppExe" --user-data-dir="$DataRoot"' $0
SectionEnd
