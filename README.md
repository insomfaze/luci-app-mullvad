# luci-app-mullvad

Mullvad on the router, set up from LuCI. Enter your account number, pick where you want to exit, hit Connect. Everything on the network goes through it, no apps on the devices.

No WireGuard configs to copy around: the router registers itself on your account, makes its own keys, and handles the firewall and DNS.

![Dark theme](docs/screenshot-dark.png)

![Light theme](docs/screenshot-light.png)

## What it does

- Login by account number. If all device slots are taken, you can kick an old device right there.
- Country / city / server picker with search. Servers show who hosts them and the port speed.
- Switch server stays in the same location. It tries Mullvad's own boxes first (fastest first), then rented ones, and won't bring you back to one you already used until it has gone through all of them.
- Click the status card to see the server IP, tunnel address, handshake and traffic.
- Small notifications on connect and switch, e.g. `de-fra-wg-011 → pl-waw-wg-003 • 38 → 21 ms`.
- Kill switch, Mullvad DNS filters (ads, trackers, malware, gambling, adult, social), IPv6 on/off, port 51820 / 53 / 123 / 443.
- Check IP via am.i.mullvad.net.
- Russian and English, follows the LuCI language.

## Logs

There aren't any. Nothing VPN-related ends up in `logread`:

- The tunnel is brought up with `ip` and `wg` directly instead of through netifd, so no interface up/down or firewall reload spam.
- dnsmasq is set to log to stderr, which procd throws away. Heads up: that hides all dnsmasq output, DHCP too.
- Which servers you've switched through lives in `/var/run/mullvad` (RAM) and is gone after a reboot.

## Requirements

- OpenWrt with ucode LuCI. I run it on 25.12, Xiaomi AX3000T.
- `luci-base rpcd-mod-ucode ucode-mod-fs ucode-mod-uci wireguard-tools kmod-wireguard curl ca-bundle`
- Made for [luci-theme-outline](https://github.com/tickcount/luci-theme-outline). Other themes should work but I haven't tried.

## Install

Build it as a normal LuCI app:

```sh
cp -r luci-app-mullvad <openwrt>/feeds/luci/applications/
cd <openwrt>
./scripts/feeds update -i luci && ./scripts/feeds install luci-app-mullvad
make package/luci-app-mullvad/compile
```

Or just push the files onto the router over SSH:

```sh
./deploy.sh root@192.168.1.1
```

Then click **VPN** in the top bar.

## Where things are

| | |
| --- | --- |
| UI | `htdocs/luci-static/resources/view/mullvad/main.js` |
| Backend (ubus `luci.mullvad`) | `root/usr/share/rpcd/ucode/mullvad.uc` |
| Tunnel up/down | `root/usr/libexec/mullvad-tunnel` |
| Boot | `root/etc/init.d/mullvad` |
| Endpoint route after WAN reconnect | `root/etc/hotplug.d/iface/90-mullvad` |
| Config | `/etc/config/mullvad` |
| Private key | `/etc/mullvad/wg.key` (only the public key goes to Mullvad) |

The server list is cached for 6 hours. DNS settings are saved before connecting and put back on disconnect.

**VPN** in the top bar opens the page directly because the menu entry has no title. If you add another VPN app, the drop-down comes back.

## Uninstall

Log out in the plugin first, so the device gets removed from your account and the firewall/DNS go back to how they were. Then remove the package.

## Thanks

- [Aemeath](https://github.com/tickcount) (@tickcount) for [luci-theme-outline](https://github.com/tickcount/luci-theme-outline), which this is built around.
- [circle-flags](https://github.com/HatScripts/circle-flags) by HatScripts for the flags (MIT).

Not affiliated with Mullvad VPN AB.

## License

[Apache-2.0](LICENSE)
