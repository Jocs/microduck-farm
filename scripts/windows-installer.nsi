Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "x64.nsh"
!define MUI_ICON "..\src-tauri\icons\icon.ico"
!define MUI_UNICON "..\src-tauri\icons\icon.ico"
!define MUI_ABORTWARNING
!define PRODUCT "MicroDuck Farm"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MicroDuckFarmLocal"
Name "MicroDuck Farm · Simulated preview"
OutFile "..\artifacts\windows\MicroDuck-Farm-x64-setup.exe"
InstallDir "$LOCALAPPDATA\Programs\MicroDuck Farm"
VIProductVersion "0.1.0.0"
VIAddVersionKey "ProductName" "MicroDuck Farm"
VIAddVersionKey "FileDescription" "MicroDuck Farm local community preview"
VIAddVersionKey "FileVersion" "0.1.0"
VIAddVersionKey "LegalCopyright" "MicroDuck Farm contributors"
!define MUI_WELCOMEPAGE_TEXT "This local preview installs for your Windows user. It requires the Microsoft Edge WebView2 Runtime. It does not download or install the runtime. Close any open copy of MicroDuck Farm before continuing.$\r$\n$\r$\nHardware movement is disabled. Use the simulator to explore the controls."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "This build requires 64-bit Windows."
    Abort
  ${EndIf}
  IfFileExists "$INSTDIR\FarmLocal.uninstall.exe" owned
  IfFileExists "$INSTDIR\*.*" conflict owned
  conflict:
    MessageBox MB_ICONSTOP "The installation folder is already in use. No files were changed."
    Abort
  owned:
FunctionEnd

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "..\artifacts\windows\portable\microduck-farm.exe"
  File "..\artifacts\windows\portable\WebView2Loader.dll"
  File "..\artifacts\windows\portable\README.txt"
  File "..\artifacts\windows\portable\THIRD-PARTY.txt"
  WriteUninstaller "$INSTDIR\FarmLocal.uninstall.exe"
  CreateShortcut "$SMPROGRAMS\MicroDuck Farm.lnk" "$INSTDIR\microduck-farm.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${PRODUCT} (local preview)"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "0.1.0"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\microduck-farm.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\FarmLocal.uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\MicroDuck Farm.lnk"
  Delete "$INSTDIR\microduck-farm.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\THIRD-PARTY.txt"
  Delete "$INSTDIR\FarmLocal.uninstall.exe"
  DeleteRegKey HKCU "${KEY}"
  RMDir "$INSTDIR"
SectionEnd
