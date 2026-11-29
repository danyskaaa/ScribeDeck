@echo off
rem build-apk.cmd - build a debug APK of ScribeDeck (Windows shortcut). Usage: build-apk.cmd [--clean]
node "%~dp0scripts\android.mjs" apk %*
