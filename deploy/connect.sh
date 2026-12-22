#!/bin/sh
set -eu
case "${1:-}" in ''|-*|*[!a-zA-Z0-9@._-]*) echo 'Supply a trusted SSH host alias or user@host' >&2; exit 2;; esac
exec ssh -NT -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:4319:127.0.0.1:4319 "$1"
