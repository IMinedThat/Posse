#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
mkdir -p build
x86_64-w64-mingw32-gcc -Os -s -Wall -Werror -municode -mwindows deploy/windows/companion.c -o 'build/Personal AI Companion.exe' -lwinhttp -lshell32
zip -j 'build/Personal AI Windows x64.zip' 'build/Personal AI Companion.exe' deploy/windows/check.ps1
