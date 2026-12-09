; "WLED Panel.exe": a tiny starter with the panel's icon. It runs the bundled Node with no console window.
; Any arguments are passed on to launcher.js (for example --stop or --no-open).
!include FileFunc.nsh
Unicode true
Name "WLED Panel"
OutFile "${OUTFILE}"
Icon "${ICON}"
SilentInstall silent
RequestExecutionLevel user
VIProductVersion "${VERSION4}"
VIAddVersionKey "ProductName" "WLED Panel"
VIAddVersionKey "FileDescription" "WLED Panel"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "MIT License"

Section
  ${GetParameters} $0
  ExecShell "" "$EXEDIR\node.exe" '"$EXEDIR\app\packaging\launcher.js" $0' SW_HIDE
SectionEnd
