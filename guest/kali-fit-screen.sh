#!/bin/sh
# Run once inside the Kali machine, in a terminal on its desktop, as your user (no sudo).
# Kali ships xautoresize but starts it only on VirtualBox and VMware. This starts it here too, now and at each sign-in.
# It replaces Kali's own autostart entry for this user; delete the file to undo.
set -eu
command -v xautoresize > /dev/null || { echo 'xautoresize is missing: sudo apt install xautoresize' >&2; exit 1; }
dir="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
mkdir -p "$dir"
cat > "$dir/xautoresize.desktop" <<'END'
[Desktop Entry]
Type=Application
Name=Xautoresize
Comment=Fit the screen to the browser window
Exec=sh -c "xrandr -s 0; exec xautoresize"
END
pkill -u "$(id -u)" -x xautoresize || true
xrandr -s 0
setsid xautoresize > /dev/null 2>&1 < /dev/null &
echo 'Done: the screen now follows the browser window.'
