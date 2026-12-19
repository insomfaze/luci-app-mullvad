#!/bin/sh
# Copy the plugin straight onto a router for testing: ./deploy.sh [root@192.168.1.1]
set -e

HOST="${1:-root@192.168.1.1}"
cd "$(dirname "$0")"

ssh "$HOST" 'apk add curl ca-bundle wireguard-tools kmod-wireguard rpcd-mod-ucode ucode-mod-fs ucode-mod-uci >/dev/null'

tar --owner=0 --group=0 --exclude=./etc/config/mullvad -C root -cf - . | ssh "$HOST" 'tar -C / -xf -'
tar --owner=0 --group=0 -C htdocs -cf - . | ssh "$HOST" 'tar -C /www -xf -'
ssh "$HOST" '[ -s /etc/config/mullvad ] || cat > /etc/config/mullvad' < root/etc/config/mullvad

ssh "$HOST" 'rm -f /usr/share/luci/menu.d/luci-app-mullvad.json; chmod 755 /usr/libexec/mullvad-tunnel /etc/init.d/mullvad; /etc/init.d/mullvad enable; rm -f /tmp/luci-indexcache*; rm -rf /tmp/luci-modulecache; /etc/init.d/rpcd restart'

echo "Done: open LuCI -> VPN -> Mullvad VPN"
