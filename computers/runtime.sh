#!/bin/sh
set -eu
install -m 644 screen.py start.html browser.cjs /opt/personal-ai/
cp -R playwright-core /opt/personal-ai/
chown -R root:root /opt/personal-ai/playwright-core
