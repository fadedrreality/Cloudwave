; Cloudwave setup: a short branded wizard (Welcome -> Folder -> Install -> Finish).
; Updates from the app run this same installer silently (/S --updated), which skips every page,
; so the auto-updater works exactly as before.

!macro customHeader
  !define MUI_FINISHPAGE_TITLE "Cloudwave is ready"
  !define MUI_FINISHPAGE_TEXT "Cloudwave is installed. It keeps itself up to date: new versions download in the background and install when you close it.$\r$\n$\r$\nSign in to SoundCloud inside the app, then make it yours with themes and extensions from the Marketplace."
  !define MUI_FINISHPAGE_RUN_TEXT "Start Cloudwave"
  !define MUI_UNWELCOMEPAGE_TITLE "Uninstall Cloudwave"
  !define MUI_UNWELCOMEPAGE_TEXT "This removes Cloudwave from this PC.$\r$\n$\r$\nYour settings, themes and extensions are kept in case you install it again."
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Cloudwave"
  !define MUI_WELCOMEPAGE_TEXT "A desktop SoundCloud client with themes, extensions, a marketplace and Discord Rich Presence.$\r$\n$\r$\nCloudwave installs just for you, no admin needed. Click Next to choose where."
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Always install for the current user (no "all users" page, no admin prompt), like before.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
