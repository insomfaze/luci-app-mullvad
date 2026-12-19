include $(TOPDIR)/rules.mk

LUCI_TITLE:=Mullvad VPN client for LuCI
LUCI_DESCRIPTION:=Log in with a Mullvad account number, pick a location and connect. Keys, WireGuard interface, firewall and DNS are managed automatically.
LUCI_DEPENDS:=+luci-base +rpcd-mod-ucode +ucode-mod-fs +ucode-mod-uci +wireguard-tools +kmod-wireguard +curl +ca-bundle
LUCI_PKGARCH:=all

PKG_VERSION:=0.1.0
PKG_RELEASE:=1
PKG_LICENSE:=Apache-2.0

define Package/luci-app-mullvad/conffiles
/etc/config/mullvad
endef

include ../../luci.mk

# call BuildPackage - OpenWrt buildroot signature
