; WLED Panel Windows installer. Built by packaging/build.sh with makensis.
Unicode true
!include MUI2.nsh
!include LogicLib.nsh
!include Sections.nsh

!define APPNAME "WLED Panel"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\WLEDPanel"

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\${APPNAME}"
InstallDirRegKey HKLM "${UNINSTKEY}" "InstallLocation"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "${APPNAME} ${VERSION}"
VIProductVersion "${VERSION4}"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileDescription" "${APPNAME} installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "MIT License"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This installs ${APPNAME} ${VERSION}, one control panel for all your WLED lights.$\r$\n$\r$\nThe panel runs quietly in the background on this computer. You use it in your web browser here, or from any phone or tablet on the same network.$\r$\n$\r$\nIt includes everything it needs. You do not have to install anything else."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Open ${APPNAME} now"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenNow
!define MUI_FINISHPAGE_TEXT "${APPNAME} is installed.$\r$\n$\r$\nOpen it any time from the Start menu or the desktop icon. It opens in your web browser at http://localhost:8790.$\r$\n$\r$\nTo use it from your phone, open http://<this computer's IP>:8790. The panel lists that address on its Remote access tab (Backups button)."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function StopRunning
  ; Ask a running panel to stop so its files can be replaced.
  ${If} ${FileExists} "$INSTDIR\node.exe"
    nsExec::Exec '"$INSTDIR\node.exe" "$INSTDIR\app\packaging\launcher.js" --stop'
    Sleep 1500
  ${EndIf}
FunctionEnd

Function OpenNow
  ; Start through Explorer so the panel runs as the signed-in user, not as administrator.
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\WLED Panel.exe"'
FunctionEnd

Section "WLED Panel (required)" SecMain
  SectionIn RO
  Call StopRunning
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\app"
  File /r "${STAGE}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  SetShellVarContext all
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\WLED Panel.exe" "" "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Stop ${APPNAME}.lnk" "$INSTDIR\WLED Panel.exe" "--stop" "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Uninstall ${APPNAME}.lnk" "$INSTDIR\Uninstall.exe"

  ; Let phones and tablets on the home network reach the panel, and let it hear WLED controllers (private networks only).
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${APPNAME}"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="${APPNAME}" dir=in action=allow program="$INSTDIR\node.exe" enable=yes profile=private,domain'

  WriteRegStr HKLM "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTKEY}" "Publisher" "WLED Panel"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKLM "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoRepair" 1
  WriteRegDWORD HKLM "${UNINSTKEY}" "EstimatedSize" ${SIZEKB}
SectionEnd

Section "Desktop icon" SecDesktop
  SetShellVarContext all
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\WLED Panel.exe" "" "$INSTDIR\icon.ico"
SectionEnd

Section "Start the panel when I sign in (keeps schedules running)" SecStartup
  SetShellVarContext all
  CreateShortcut "$SMSTARTUP\${APPNAME}.lnk" "$INSTDIR\WLED Panel.exe" "--no-open" "$INSTDIR\icon.ico"
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "The panel and the parts it needs to run."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "Put a WLED Panel icon on the desktop."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartup} "Start the panel in the background when you sign in to Windows, so schedules and sunrise/sunset timers keep working. It does not open a browser window."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

;  In-app updates run this installer silently (/S). Then keep the choices made at the first install:
; no desktop icon or sign-in start comes back if it was left out or removed.
Function .onInit
  ${If} ${Silent}
  ${AndIf} ${FileExists} "$INSTDIR\node.exe"
    SetShellVarContext all
    ${IfNot} ${FileExists} "$DESKTOP\${APPNAME}.lnk"
      !insertmacro UnselectSection ${SecDesktop}
    ${EndIf}
    ${IfNot} ${FileExists} "$SMSTARTUP\${APPNAME}.lnk"
      !insertmacro UnselectSection ${SecStartup}
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "Uninstall"
  nsExec::Exec '"$INSTDIR\node.exe" "$INSTDIR\app\packaging\launcher.js" --stop'
  Sleep 1500
  SetShellVarContext all
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMSTARTUP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${APPNAME}"'
  RMDir /r "$INSTDIR\app"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\WLED Panel.exe"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\LICENSE-node.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTKEY}"

  SetShellVarContext current
  ${If} ${FileExists} "$APPDATA\${APPNAME}\config.json"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your WLED Panel settings, layout and backups?$\r$\n$\r$\nChoose No to keep them for a later install. They are in $APPDATA\${APPNAME}." IDNO keep
    RMDir /r "$APPDATA\${APPNAME}"
    keep:
  ${EndIf}
SectionEnd
