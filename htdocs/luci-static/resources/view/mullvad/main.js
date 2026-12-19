'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require dom';

const OPTS = [ 'lockdown', 'tunnel_ipv6', 'owned_only', 'port', 'block_ads', 'block_trackers', 'block_malware', 'block_adult', 'block_gambling', 'block_social' ];

const callStatus = rpc.declare({ object: 'luci.mullvad', method: 'status' });
const callRelays = rpc.declare({ object: 'luci.mullvad', method: 'relays', params: [ 'force' ] });
const callAccount = rpc.declare({ object: 'luci.mullvad', method: 'account' });
const callLogin = rpc.declare({ object: 'luci.mullvad', method: 'login', params: [ 'account' ] });
const callRemoveDevice = rpc.declare({ object: 'luci.mullvad', method: 'remove_device', params: [ 'account', 'id' ] });
const callLogout = rpc.declare({ object: 'luci.mullvad', method: 'logout' });
const callConnect = rpc.declare({ object: 'luci.mullvad', method: 'connect' });
const callSwitch = rpc.declare({ object: 'luci.mullvad', method: 'switch' });
const callPing = rpc.declare({ object: 'luci.mullvad', method: 'ping', params: [ 'ip' ] });
const callDisconnect = rpc.declare({ object: 'luci.mullvad', method: 'disconnect' });
const callSetLocation = rpc.declare({ object: 'luci.mullvad', method: 'set_location', params: [ 'location' ] });
const callSetOptions = rpc.declare({ object: 'luci.mullvad', method: 'set_options', params: OPTS });
const callCheck = rpc.declare({ object: 'luci.mullvad', method: 'check' });

const LANG = /^ru/i.test(document.documentElement.lang || '') ? 'ru' : 'en';
const LOCALE = LANG == 'ru' ? 'ru-RU' : 'en-GB';

function t(ru, en) {
	return LANG == 'ru' ? ru : en;
}

const SVG = {
	power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
	refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
	chevron: '<path d="m9 18 6-6-6-6"/>',
	check: '<path d="M20 6 9 17l-5-5"/>',
	search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
	globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
	eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
	eyeOff: '<path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="m2 2 20 20"/>',
	alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
	ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'
};

const ERRORS = {
	invalid_account: t('Такого номера аккаунта нет. Проверьте 16 цифр', 'No such account number. Check the 16 digits'),
	network: t('Роутер не достучался до Mullvad. Проверьте интернет на WAN', 'The router could not reach Mullvad. Check the WAN connection'),
	api: t('Mullvad ответил ошибкой. Повторите через минуту', 'Mullvad returned an error. Try again in a minute'),
	not_logged_in: t('Сначала войдите в аккаунт', 'Log in first'),
	relays_unavailable: t('Список серверов не загрузился. Обновите его кнопкой у поиска', 'The server list did not load. Refresh it with the button next to search'),
	only_relay: t('Здесь только один сервер. Выберите другое место, чтобы сменить его', 'This location has only one server. Pick another location to change it'),
	no_relay: t('Здесь нет подходящих серверов. Выберите другое место или выключите «Только серверы Mullvad»', 'No matching servers here. Pick another location or turn off “Mullvad-owned only”'),
	keygen: t('Не получилось создать ключ WireGuard. Проверьте, что установлен wireguard-tools', 'Could not create a WireGuard key. Make sure wireguard-tools is installed'),
	max_devices: t('На аккаунте нет свободных мест для устройств', 'The account has no free device slots'),
	invalid_args: t('Неверные параметры запроса', 'Invalid request parameters'),
	no_wireguard: t('Модуль WireGuard не загружен. Перезагрузите роутер', 'The WireGuard module is not loaded. Restart the router'),
	already_logged_in: t('Вход уже выполнен', 'Already logged in')
};

const STATE = {
	connected: { label: t('Защищено', 'Secured'), note: null },
	connecting: { label: t('Подключение', 'Connecting'), note: null },
	disconnected: { label: t('Не защищено', 'Unsecured'), note: t('Трафик идёт напрямую через провайдера', 'Traffic goes straight through your ISP') },
	blocked: { label: t('Заблокировано', 'Blocked'), note: t('Интернет в сети закрыт, пока VPN выключен', 'The network has no internet while the VPN is off') }
};

const CSS = `
.mv{
	--mv-fg:var(--foreground,currentColor);
	--mv-muted:var(--muted-foreground,#6b6b6b);
	--mv-faint:var(--text-tertiary,#8f8f8f);
	--mv-line:var(--border,rgba(127,127,127,.18));
	--mv-panel:var(--panel-bg,transparent);
	--mv-panel-solid:var(--panel-bg,var(--background,Canvas));
	--mv-panel-line:var(--panel-border,rgba(127,127,127,.2));
	--mv-fill:var(--muted,rgba(127,127,127,.07));
	--mv-hover:var(--hover,rgba(127,127,127,.06));
	--mv-active:var(--soft-hover,rgba(127,127,127,.12));
	--mv-accent:var(--accent,#3a83f7);
	--mv-r:var(--radius-2xl,16px);
	--mv-ok-bg:var(--success-surface,#edfaf2);--mv-ok-fg:var(--success-surface-fg,#008635);--mv-ok:var(--success,#00a240);
	--mv-warn-bg:var(--warning-surface,#fff5f0);--mv-warn-fg:var(--warning-surface-fg,#b9480d);--mv-warn:var(--warning,#e25507);
	--mv-bad-bg:var(--danger-surface,#fff0f0);--mv-bad-fg:var(--danger-surface-fg,#ba2623);--mv-bad:var(--destructive,#e02e2a);
	--mv-flag-font:"Outline Flags","Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif;
	font-variant-numeric:tabular-nums;
}
.mv *,.mv *::before,.mv *::after{box-sizing:border-box}
.mv-body{display:flex;flex-direction:column;gap:32px}
.mv-panel{background:var(--mv-panel);border:1px solid var(--mv-panel-line);border-radius:var(--mv-r);box-shadow:var(--shadow-sm,0 1px 2px -1px rgba(0,0,0,.08));overflow:clip}
.mv h3.mv-h{margin:0 0 12px}
.mv-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(300px,1fr);gap:32px;align-items:stretch}
.mv-col{display:flex;flex-direction:column;min-width:0}
@media (min-width:1025px){.mv-col>.mv-picker{flex:1 1 auto;display:flex;flex-direction:column;min-height:0}.mv-col>.mv-picker>.mv-panes{flex:1 1 360px;height:360px;min-height:360px;grid-template-rows:minmax(0,1fr)}}
@media (max-width:1024px){.mv-grid{grid-template-columns:minmax(0,1fr)}}
.mv-mono{font-family:var(--font-mono,ui-monospace,monospace);font-size:.92em}
.mv-muted{color:var(--mv-muted)}
.mv-ico{display:inline-flex;flex:none}
.mv-ico svg{width:16px;height:16px;display:block}
.mv-flag,.mv-hero-flag{position:relative;flex:none;display:inline-grid;place-items:center;border-radius:50%;font-family:var(--mv-flag-font);line-height:1;user-select:none}
.mv-flag>img,.mv-hero-flag>img{display:block;width:100%;height:100%;border-radius:50%}
.mv-flag.is-img::after,.mv-hero-flag.is-img::after{content:"";position:absolute;inset:0;border-radius:50%;box-shadow:inset 0 0 0 1px var(--mv-line)}
.mv-flag{width:20px;height:20px;font-size:16px}
.mv-spin{display:inline-block;flex:none;width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:mv-rot .7s linear infinite}
@keyframes mv-rot{to{transform:rotate(360deg)}}
.mv-toasts{position:fixed;top:16px;right:16px;z-index:1000;display:flex;flex-direction:column;align-items:flex-end;gap:6px;max-width:calc(100vw - 32px);pointer-events:none}
.mv-toast{position:relative;overflow:hidden;pointer-events:auto;display:flex;align-items:center;gap:8px;height:34px;max-width:420px;padding:0 16px;background:var(--dialog-bg,var(--mv-panel-solid));color:var(--mv-fg);border:1px solid var(--mv-panel-line);border-radius:999px;box-shadow:var(--shadow-lg,0 12px 32px -12px rgba(0,0,0,.3));font-size:var(--text-sm,.8125rem);white-space:nowrap;cursor:default;animation:mv-toast-in .4s cubic-bezier(.19,1,.22,1);transition:opacity .25s ease-out,transform .3s cubic-bezier(.19,1,.22,1)}
.mv-toast.is-out{opacity:0;transform:translateX(24px)}
.mv-toast{--mv-acc:#4f7dff;--mv-warn-c:#e0a43a}
.mv-toast-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--mv-acc)}
.mv-toast.is-ok .mv-toast-dot{background:var(--mv-ok)}
.mv-toast.is-bad .mv-toast-dot{background:var(--mv-bad)}
.mv-toast .mv-spin{width:12px;height:12px;border-width:1.5px;color:var(--mv-warn-c);animation:mv-rot .7s linear infinite}
.mv-toast-g{display:inline-flex;align-items:baseline;gap:5px;flex:none}
.mv-toast-g:last-child{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.mv-toast-sep{flex:none;color:var(--mv-faint);opacity:.7}
.mv-t-mono{font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:.92em;color:var(--mv-fg)}
.mv-t-dim,.mv-t-mono.mv-t-dim{color:var(--mv-faint)}
.mv-t-acc{color:var(--mv-acc)}
.mv-toast.is-swap>:not(.mv-spin){animation:mv-toast-swap .35s cubic-bezier(.19,1,.22,1) both}
@keyframes mv-toast-swap{from{opacity:0;transform:translateY(5px);filter:blur(2px)}}
@keyframes mv-toast-in{from{opacity:0;transform:translateX(32px)}}
@media (max-width:640px){.mv-toasts{top:auto;bottom:16px;right:16px;width:calc(100vw - 32px)}}
@media (prefers-reduced-motion:reduce){.mv-toast{animation:none;transition:opacity .15s}.mv-toast.is-out{transform:none}}

.mv-hero{padding:24px}
.mv-drawer{display:grid;grid-template-rows:0fr;transition:grid-template-rows .45s cubic-bezier(.19,1,.22,1)}
.mv-drawer>div{min-height:0;overflow:hidden}
.mv-drawer .mv-facts{margin-top:20px;opacity:0;transform:translateY(-6px);transition:opacity .25s ease-out,transform .45s cubic-bezier(.19,1,.22,1)}
.mv-hero.has-facts{cursor:pointer}
.mv-hero.has-facts :is(button,a,input){cursor:pointer}
.mv-hero.is-open .mv-drawer{grid-template-rows:1fr}
.mv-hero.is-open .mv-drawer .mv-facts{opacity:1;transform:none;transition-delay:.05s}
@media (prefers-reduced-motion:reduce){.mv-drawer,.mv-drawer .mv-facts{transition:none}}
.mv-hero-top{display:flex;align-items:center;gap:20px;flex-wrap:wrap}
.mv-hero-flag{width:48px;height:48px;font-size:36px}
.mv-hero-flag .mv-ico svg{width:40px;height:40px;stroke-width:1.5;color:var(--mv-fg)}
.mv-hero-text{flex:1;min-width:220px}
.mv h2.mv-loc{margin:0;font-size:var(--text-2xl,1.5rem);line-height:1.2;font-weight:var(--font-weight-semibold,600);letter-spacing:-.02em;text-wrap:balance}
.mv-hero-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin-top:8px;font-size:var(--text-sm,.875rem);color:var(--mv-muted)}
.mv-status{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px;border-radius:999px;font-size:var(--text-xs,.75rem);font-weight:var(--font-weight-medium,500);background:var(--mv-bad-bg);color:var(--mv-bad-fg);transition:background-color .3s cubic-bezier(.19,1,.22,1),color .3s cubic-bezier(.19,1,.22,1)}
.mv-status i{width:6px;height:6px;border-radius:50%;background:currentColor}
.is-connected .mv-status{background:var(--mv-ok-bg);color:var(--mv-ok-fg)}
.is-connecting .mv-status{background:var(--mv-warn-bg);color:var(--mv-warn-fg)}
.is-connecting .mv-status i{animation:mv-blink 1s ease-in-out infinite}
@keyframes mv-blink{50%{opacity:.25}}
.mv-actions{display:flex;gap:8px;flex-wrap:wrap}
.mv .mv-actions .cbi-button{gap:8px}
.mv .mv-cta{height:40px;padding-inline:22px;font-weight:var(--font-weight-medium,500)}
.mv-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:16px 24px;margin:0;padding-top:20px;border-top:1px solid var(--mv-line)}
.mv-facts>div{min-width:0}
.mv-facts dt{font-size:var(--text-xs,.75rem);color:var(--mv-muted);margin:0 0 4px}
.mv-facts dd{margin:0;font-size:var(--text-sm,.875rem);font-weight:var(--font-weight-medium,500);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv-facts dd small{display:block;font-size:var(--text-xs,.75rem);font-weight:400;color:var(--mv-faint);margin-top:2px}

.mv-picker-bar{display:flex;gap:8px;padding:12px;border-bottom:1px solid var(--mv-line)}
.mv-search{position:relative;flex:1}
.mv-search>.mv-ico{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--mv-faint);pointer-events:none;z-index:1}
.mv-search>.mv-ico svg{width:15px;height:15px}
.mv .mv-search input{width:100%;padding-left:32px}
.mv-panes{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);height:460px}
.mv-pane{overflow-y:auto;overscroll-behavior:contain;padding:6px;scrollbar-width:thin;scrollbar-color:var(--mv-line) transparent}
.mv-pane+.mv-pane{border-left:1px solid var(--mv-line)}
@media (max-width:640px){.mv-panes{grid-template-columns:1fr;height:auto}.mv-pane{max-height:300px}.mv-pane+.mv-pane{border-left:0;border-top:1px solid var(--mv-line)}}
.mv-pane-head{display:flex;align-items:center;gap:10px;padding:8px 10px 10px;font-weight:var(--font-weight-semibold,600)}
.mv .mv-item{-webkit-appearance:none;appearance:none;display:flex;align-items:center;gap:10px;width:100%;min-height:38px;margin:0;padding:6px 10px;border:0;border-radius:10px;background:transparent;box-shadow:none;color:var(--mv-fg);font:inherit;font-size:var(--text-sm,.875rem);text-align:left;cursor:pointer;transition:background-color .15s}
.mv .mv-item:hover{background:var(--mv-hover)}
.mv .mv-item:focus-visible{outline:2px solid var(--ring,var(--mv-accent));outline-offset:-2px}
.mv .mv-item.is-browse{background:var(--mv-active)}
.mv-item-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mv-item-meta{color:var(--mv-faint);font-size:var(--text-xs,.75rem);white-space:nowrap}
.mv-item .mv-pick{color:var(--mv-accent)}
.mv-item .mv-pick svg{stroke-width:2.5}
.mv-item .mv-go{color:var(--mv-faint)}
.mv-item .mv-go svg{width:14px;height:14px}
.mv-city{display:flex;align-items:center;border-radius:10px}
.mv-city>.mv-item{flex:1}
.mv .mv-expand{-webkit-appearance:none;appearance:none;flex:none;width:32px;height:32px;margin:0 3px 0 0;padding:0;display:grid;place-items:center;border:0;border-radius:8px;background:transparent;box-shadow:none;color:var(--mv-faint);cursor:pointer;transition:background-color .15s,color .15s}
.mv .mv-city>.mv-item:hover,.mv .mv-expand:hover{background:transparent}
.mv .mv-city:hover .mv-expand{color:var(--mv-fg)}
.mv-expand svg{width:15px;height:15px;transition:transform .2s cubic-bezier(.19,1,.22,1)}
.mv-expand.is-open svg{transform:rotate(90deg)}
.mv-servers{margin:2px 0 6px 18px;padding-left:8px;border-left:1px solid var(--mv-line)}
.mv-servers[hidden]{display:none}
.mv-servers .mv-item{min-height:32px;font-size:var(--text-xs,.75rem)}
.mv-empty{padding:32px 16px;text-align:center;color:var(--mv-muted);font-size:var(--text-sm,.875rem)}
.mv .label.mv-label-ok{background:var(--mv-ok-bg);color:var(--mv-ok-fg)}

.mv-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 16px;margin:0}
.mv-row+.mv-row,.mv-row+.mv-pop-wrap,.mv-pop-wrap+.mv-row{border-top:1px solid var(--mv-line)}
.mv-row-text{display:block;min-width:0}
.mv-row-title{display:block;font-size:var(--text-sm,.875rem);font-weight:var(--font-weight-medium,500);color:var(--mv-fg);cursor:pointer}
.mv-row-desc{display:block;font-size:var(--text-xs,.75rem);line-height:1.45;color:var(--mv-muted);margin-top:2px;max-width:46ch}
.mv-row .cbi-checkbox{flex:none}
.mv-panel-note{padding:12px 16px;border-top:1px solid var(--mv-line);font-size:var(--text-xs,.75rem);line-height:1.5;color:var(--mv-muted)}

.mv-pop-wrap{position:relative}
.mv .mv-row-btn{-webkit-appearance:none;appearance:none;width:100%;height:auto;min-height:0;line-height:inherit;white-space:normal;border:0;border-radius:0;background:transparent;box-shadow:none;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color .15s}
.mv .mv-row-btn{position:relative;isolation:isolate}
.mv .mv-row-btn::before{content:"";position:absolute;inset:4px 6px;z-index:-1;border-radius:10px;background:var(--mv-hover);opacity:0;transition:opacity .15s}
.mv .mv-row-btn:hover .mv-row-chev,.mv .mv-row-btn:hover .mv-row-value{color:var(--mv-fg)}
.mv-row-chev,.mv-row-value{transition:color .15s}
.mv .mv-row-btn:hover{background:transparent}
.mv-row-value{font-size:var(--text-sm,.875rem);color:var(--mv-faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}
.mv-row-value.is-on{color:var(--mv-fg)}
.mv .mv-row-btn:focus-visible{outline:0}
.mv .mv-row-btn:focus-visible::before{opacity:1;box-shadow:0 0 0 2px var(--ring,var(--mv-accent))}
.mv-row-btn .mv-row-text{flex:1}
.mv-row-chev{color:var(--mv-faint);margin-left:-8px}
.mv-row-chev svg{width:15px;height:15px;transform:rotate(90deg);transition:transform .25s cubic-bezier(.19,1,.22,1)}
.mv-pop-wrap.is-open>.mv-row-btn .mv-row-chev svg{transform:rotate(-90deg)}
.mv-pop{display:grid;grid-template-rows:0fr;transition:grid-template-rows .45s cubic-bezier(.19,1,.22,1)}
.mv-pop>div{min-height:0;overflow:hidden}
.mv-pop-body{border-top:1px solid var(--mv-line);opacity:0;transform:translateY(-6px);transition:opacity .25s ease-out,transform .45s cubic-bezier(.19,1,.22,1),visibility 0s .45s;visibility:hidden}
.mv-pop-wrap.is-open>.mv-pop{grid-template-rows:1fr}
.mv-pop-wrap.is-open>.mv-pop>div>.mv-pop-body{opacity:1;transform:none;visibility:visible;transition-delay:.05s,.05s,0s}
.mv-pop .mv-row{padding-block:10px}
.mv-pop .mv-pop .mv-row-title{font-weight:400}
@media (prefers-reduced-motion:reduce){.mv-pop,.mv-pop-body{transition:none}}
@media (prefers-reduced-motion:reduce){.mv-pop,.mv-row-chev svg{transition:none}}

.mv-section{margin-top:32px}
.mv-h-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.mv-h-row h3.mv-h{margin:0}
.mv-h-actions{display:flex;gap:6px}
.mv .mv-btn-sm{height:30px;padding-inline:12px;font-size:var(--text-xs,.75rem);gap:6px}
.mv .mv-btn-sm .mv-ico svg{width:14px;height:14px}
.mv-check:empty{display:none}
.mv-seg{display:inline-flex;flex:none;gap:2px;padding:2px;border-radius:10px;background:var(--mv-fill)}
.mv .mv-seg button{-webkit-appearance:none;appearance:none;height:26px;min-height:0;margin:0;padding:0 9px;border:0;border-radius:var(--radius-lg,8px);background:transparent;box-shadow:none;color:var(--mv-muted);font:inherit;font-size:var(--text-xs,.75rem);font-weight:var(--font-weight-medium,500);cursor:pointer;transition:background-color .15s,color .15s}
.mv .mv-seg button:hover{color:var(--mv-fg)}
.mv .mv-seg button.is-on{background:var(--background,Canvas);color:var(--mv-fg);box-shadow:var(--shadow-sm,0 1px 2px rgba(0,0,0,.12))}

.mv-kv{margin:0;padding-block:10px}
.mv-kv dd{flex:1;margin:0;display:flex;align-items:center;justify-content:flex-end;flex-wrap:nowrap;white-space:nowrap;gap:4px 8px;min-width:0;font-size:var(--text-sm,.875rem);text-align:right}
.mv-kv dd .label{white-space:nowrap}
.mv-kv dt{flex:none;white-space:nowrap;font-size:var(--text-sm,.875rem);color:var(--mv-muted);margin:0}
.mv .mv-icon-btn{-webkit-appearance:none;appearance:none;width:28px;height:28px;margin:0;padding:0;display:grid;place-items:center;border:0;border-radius:8px;background:transparent;box-shadow:none;color:var(--mv-faint);cursor:pointer}
.mv .mv-icon-btn:hover{background:var(--mv-hover);color:var(--mv-fg)}
.mv .mv-icon-btn svg{width:16px;height:16px;display:block}
.mv-picker-bar .mv-icon-btn{width:36px;height:36px;flex:none}

.mv-alert{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:12px;font-size:var(--text-sm,.875rem);line-height:1.45;text-align:left;background:var(--mv-bad-bg);color:var(--mv-bad-fg)}
.mv-alert.is-ok{background:var(--mv-ok-bg);color:var(--mv-ok-fg)}
.mv-alert.is-warn{background:var(--mv-warn-bg);color:var(--mv-warn-fg)}
.mv-alert>.mv-ico{margin-top:2px}
.mv-alert b{display:block;font-weight:var(--font-weight-semibold,600)}
.mv-panel>.mv-alert,.mv-check>.mv-alert{margin:0 16px 14px}

.mv-login{width:100%;max-width:400px;margin:64px auto;padding:28px}
.mv h2.mv-login-title{margin:0 0 6px;font-size:var(--text-xl,1.25rem);font-weight:var(--font-weight-semibold,600);letter-spacing:-.01em}
.mv-login p{margin:0 0 20px;font-size:var(--text-sm,.875rem);color:var(--mv-muted);line-height:1.5}
.mv .mv-login input{width:100%;height:44px;font-family:var(--font-mono,ui-monospace,monospace);font-size:16px;letter-spacing:.08em;text-align:center}
.mv .mv-login .cbi-button{width:100%;height:40px;margin-top:12px}
.mv-login .mv-alert{margin-top:14px}
.mv-dev{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--mv-line)}
.mv-dev:first-child{border-top:0}
.mv-dev-name{font-size:var(--text-sm,.875rem);font-weight:var(--font-weight-medium,500)}
.mv-dev-name::first-letter{text-transform:uppercase}
.mv-dev small{display:block;font-size:var(--text-xs,.75rem);color:var(--mv-muted)}
.mv-devices{margin-top:12px;text-align:left}
`;

const CITY_RU = {
	'Adelaide': 'Аделаида', 'Amsterdam': 'Амстердам', 'Ashburn': 'Эшберн', 'Athens': 'Афины', 'Atlanta': 'Атланта',
	'Auckland': 'Окленд', 'Bangkok': 'Бангкок', 'Barcelona': 'Барселона', 'Belgrade': 'Белград', 'Berlin': 'Берлин',
	'Bogota': 'Богота', 'Bordeaux': 'Бордо', 'Boston': 'Бостон', 'Bratislava': 'Братислава', 'Brisbane': 'Брисбен',
	'Brussels': 'Брюссель', 'Bucharest': 'Бухарест', 'Budapest': 'Будапешт', 'Buenos Aires': 'Буэнос-Айрес', 'Calgary': 'Калгари',
	'Chicago': 'Чикаго', 'Copenhagen': 'Копенгаген', 'Dallas': 'Даллас', 'Denver': 'Денвер', 'Detroit': 'Детройт',
	'Dublin': 'Дублин', 'Dusseldorf': 'Дюссельдорф', 'Fortaleza': 'Форталеза', 'Frankfurt': 'Франкфурт', 'Glasgow': 'Глазго',
	'Gothenburg': 'Гётеборг', 'Helsinki': 'Хельсинки', 'Hong Kong': 'Гонконг', 'Houston': 'Хьюстон', 'Istanbul': 'Стамбул',
	'Jakarta': 'Джакарта', 'Johannesburg': 'Йоханнесбург', 'Kansas City': 'Канзас-Сити', 'Kuala Lumpur': 'Куала-Лумпур', 'Kyiv': 'Киев',
	'Lagos': 'Лагос', 'Lima': 'Лима', 'Lisbon': 'Лиссабон', 'Ljubljana': 'Любляна', 'London': 'Лондон',
	'Los Angeles': 'Лос-Анджелес', 'Madrid': 'Мадрид', 'Malmö': 'Мальмё', 'Manchester': 'Манчестер', 'Manila': 'Манила',
	'Marseille': 'Марсель', 'McAllen': 'Мак-Аллен', 'Melbourne': 'Мельбурн', 'Miami': 'Майами', 'Milan': 'Милан',
	'Montreal': 'Монреаль', 'New York': 'Нью-Йорк', 'Nicosia': 'Никосия', 'Oklahoma City': 'Оклахома-Сити', 'Osaka': 'Осака',
	'Oslo': 'Осло', 'Palermo': 'Палермо', 'Paris': 'Париж', 'Perth': 'Перт', 'Phoenix': 'Финикс',
	'Portland': 'Портленд', 'Prague': 'Прага', 'Queretaro': 'Керетаро', 'Raleigh': 'Роли', 'Salt Lake City': 'Солт-Лейк-Сити',
	'San Francisco': 'Сан-Франциско', 'San Jose': 'Сан-Хосе', 'Santiago': 'Сантьяго', 'Sao Paulo': 'Сан-Паулу', 'Seattle': 'Сиэтл',
	'Secaucus': 'Сикокас', 'Singapore': 'Сингапур', 'Sofia': 'София', 'Stavanger': 'Ставангер', 'Stockholm': 'Стокгольм',
	'Sydney': 'Сидней', 'Tallinn': 'Таллин', 'Tel Aviv': 'Тель-Авив', 'Tirana': 'Тирана', 'Tokyo': 'Токио',
	'Toronto': 'Торонто', 'Valencia': 'Валенсия', 'Vancouver': 'Ванкувер', 'Vienna': 'Вена', 'Warsaw': 'Варшава',
	'Washington DC': 'Вашингтон', 'Zagreb': 'Загреб', 'Zurich': 'Цюрих'
};

function cityName(name) {
	if (!name)
		return '';
	const m = /^(.*?)(, ([A-Z]{2}))?$/.exec(name);
	const ru = LANG == 'ru' ? CITY_RU[m[1]] : null;
	return ru ? ru + (m[3] ? ', ' + m[3] : '') : name;
}

let regionNames = null;
try {
	regionNames = new Intl.DisplayNames([ LANG, 'en' ], { type: 'region' });
} catch (e) {}

function txt(s) {
	return document.createTextNode(s == null ? '' : String(s));
}

function svg(name) {
	return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + SVG[name] + '</svg>';
}

function icon(name, cls) {
	return E('span', { class: 'mv-ico' + (cls ? ' ' + cls : '') }, svg(name));
}

function flagOf(cc) {
	if (!/^[a-z]{2}$/i.test(cc || ''))
		return '';
	return String.fromCodePoint.apply(null, cc.toUpperCase().split('').map(function(c) { return 0x1F1A5 + c.charCodeAt(0); }));
}

// Round flags from circle-flags (MIT, HatScripts), bundled for the countries Mullvad serves
const FLAGS = 'al ar at au be bg br ca ch cl co cy cz de dk ee es fi fr gb gr hk hr hu id ie il it jp mx my ng nl no nz pe ph pl pt ro rs se sg si sk th tr ua us za'.split(' ');

function flag(cc, cls) {
	cc = String(cc || '').toLowerCase();
	const el = E('span', { class: (cls || 'mv-flag') + ' is-img', 'aria-hidden': 'true' });

	if (FLAGS.indexOf(cc) >= 0) {
		el.appendChild(E('img', { src: L.resource('mullvad/flags/' + cc + '.svg'), alt: '', draggable: 'false', decoding: 'async' }));
	}
	else {
		el.classList.remove('is-img');
		el.appendChild(txt(flagOf(cc)));
	}
	return el;
}

function countryName(cc, fallback) {
	try {
		return (cc && regionNames && regionNames.of(cc.toUpperCase())) || fallback || cc;
	} catch (e) {
		return fallback || cc;
	}
}

function plural(n, one, few, many, enOne, enMany) {
	if (LANG != 'ru')
		return n + ' ' + (n == 1 ? enOne : enMany);
	const m10 = n % 10, m100 = n % 100;
	const w = (m10 == 1 && m100 != 11) ? one : (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) ? few : many;
	return n + ' ' + w;
}

function fmtBytes(b) {
	const u = LANG == 'ru' ? [ 'Б', 'КБ', 'МБ', 'ГБ', 'ТБ' ] : [ 'B', 'KB', 'MB', 'GB', 'TB' ];
	let i = 0;
	b = +b || 0;
	while (b >= 1024 && i < u.length - 1) {
		b /= 1024;
		i++;
	}
	return (i ? b.toFixed(b < 10 ? 1 : 0) : Math.round(b)) + ' ' + u[i];
}

function fmtAgo(sec) {
	if (sec == null || sec < 0)
		return t('ещё не было', 'not yet');
	if (sec < 60)
		return sec + t(' с назад', ' s ago');
	if (sec < 3600)
		return Math.floor(sec / 60) + t(' мин назад', ' min ago');
	return Math.floor(sec / 3600) + t(' ч назад', ' h ago');
}

function errText(r) {
	if (r && ERRORS[r.error])
		return ERRORS[r.error];
	return r && r.error ? t('Ошибка: ', 'Error: ') + r.error : t('Что-то пошло не так. Повторите попытку', 'Something went wrong. Try again');
}

// Hit-log style notifications in the top right; ttl 0 keeps one up until it is updated
function toastLine(groups) {
	if (!Array.isArray(groups))
		groups = [ [ groups ] ];

	return groups.filter(function(g) { return g && g.length; }).reduce(function(out, g, i) {
		if (i)
			out.push(E('span', { class: 'mv-toast-sep', 'aria-hidden': 'true' }, [ txt('•') ]));
		out.push(E('span', { class: 'mv-toast-g' }, g.filter(function(x) { return x != null && x !== ''; }).map(function(x) {
			return (Array.isArray(x) && x[1]) ? E('span', { class: x[1].split(' ').map(function(k) { return 'mv-t-' + k; }).join(' ') }, [ txt(String(x[0])) ]) : txt(String(Array.isArray(x) ? x[0] : x));
		})));
		return out;
	}, []);
}

function toast(tone, groups, ttl) {
	let box = document.querySelector('.mv-toasts');
	if (!box) {
		box = E('div', { class: 'mv mv-toasts', role: 'status', 'aria-live': 'polite' });
		document.body.appendChild(box);
	}

	const el = E('div', { class: 'mv-toast' });
	let timer = null, left = 0, started = 0;
	const arm = function(ms) {
		window.clearTimeout(timer);
		timer = null;
		left = ms;
		if (ms > 0) {
			started = Date.now();
			timer = window.setTimeout(close, ms);
		}
	};
	el.addEventListener('mouseenter', function() {
		if (timer) {
			window.clearTimeout(timer);
			timer = null;
			left = Math.max(1200, left - (Date.now() - started));
		}
	});
	el.addEventListener('mouseleave', function() { if (left > 0 && !timer) arm(left); });
	const close = function() {
		if (el.classList.contains('is-out'))
			return;
		el.classList.add('is-out');
		window.setTimeout(function() { el.remove(); }, 300);
	};
	el.addEventListener('click', close);

	const set = function(tone, groups, ttl) {
		const swap = el.isConnected && el.firstChild;
		const from = swap ? el.getBoundingClientRect().width : 0;
		el.className = 'mv-toast is-' + tone;
		dom.content(el, [
			tone == 'wait' ? E('span', { class: 'mv-spin' }) : E('span', { class: 'mv-toast-dot' }),
			...toastLine(groups)
		]);
		el.title = el.textContent;
		arm(ttl);

		// changing text: fade the new line in and ease the pill to its new width
		if (swap && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
			el.classList.add('is-swap');
			el.style.width = '';
			const to = el.getBoundingClientRect().width;
			el.style.transition = 'none';
			el.style.width = from + 'px';
			void el.offsetWidth;
			el.style.transition = '';
			el.style.transitionProperty = 'width,opacity,transform';
			el.style.transitionDuration = '.45s,.25s,.3s';
			el.style.transitionTimingFunction = 'cubic-bezier(.19,1,.22,1)';
			el.style.width = to + 'px';
			window.setTimeout(function() { el.style.width = ''; el.style.transitionProperty = el.style.transitionDuration = el.style.transitionTimingFunction = ''; }, 500);
		}
	};

	set(tone, groups, ttl == null ? 4500 : ttl);
	box.insertBefore(el, box.firstChild);
	while (box.children.length > 5)
		box.lastChild.remove();

	return { update: function(tone, groups, ttl) { set(tone, groups, ttl == null ? 4500 : ttl); }, close: close };
}

function alertBox(text, tone, title) {
	return E('div', { class: 'mv-alert is-' + (tone || 'bad'), role: tone == 'ok' ? 'status' : 'alert' }, [
		icon(tone == 'ok' ? 'ok' : 'alert'),
		E('div', {}, [ title ? E('b', {}, [ txt(title) ]) : '', txt(text) ])
	]);
}

function button(label, cls, fn, opts) {
	opts = opts || {};
	const b = E('button', { type: 'button', class: 'cbi-button ' + (cls || '') }, [
		opts.busy ? E('span', { class: 'mv-spin' }) : (opts.icon ? icon(opts.icon) : ''),
		txt(label)
	]);
	if (fn)
		b.addEventListener('click', fn);
	b.disabled = !!opts.busy || !!opts.disabled;
	return b;
}

function iconButton(name, title, fn) {
	const b = E('button', { type: 'button', class: 'mv-icon-btn', title: title, 'aria-label': title }, svg(name));
	b.addEventListener('click', fn);
	return b;
}

function setBusy(b, busy, label) {
	b.disabled = busy;
	dom.content(b, busy ? [ E('span', { class: 'mv-spin' }), txt(label) ] : txt(label));
}

let uid = 0;

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		return Promise.all([
			L.resolveDefault(callStatus(), {}),
			L.resolveDefault(callRelays(false), {})
		]);
	},

	render: function(data) {
		// the menu entry has no title (so "VPN" in the top bar links straight here), so name the tab ourselves
		document.title = document.title.replace(/( \| .*)?$/, ' | Mullvad VPN');

		this.st = data[0] || {};
		this.relays = (data[1] && data[1].relays) || [];
		this.opts = Object.assign({}, this.st.options || {});
		this.openCities = {};
		this.query = '';
		this.busy = false;
		this.prev = null;
		this.rate = null;
		this.browse = this.initialBrowse();

		this.body = E('div', { class: 'mv-body' });
		this.draw();

		poll.add(L.bind(this.tick, this), 3);

		return E('div', { class: 'mv' }, [ E('style', {}, CSS), this.body ]);
	},

	initialBrowse: function() {
		const loc = this.st.location || '';
		if (/^[a-z]{2}(-|$)/.test(loc))
			return loc.slice(0, 2);
		return (this.st.relay && this.st.relay.cc) || '';
	},

	draw: function() {
		if (!this.st.logged_in) {
			this.heroEl = null;
			this.listEls = null;
			return dom.content(this.body, this.renderLogin());
		}

		this.heroEl = E('section', { class: 'mv-panel mv-hero', 'aria-live': 'polite' });
		this.heroEl.addEventListener('click', L.bind(function(ev) {
			// buttons inside the card keep their own job; selecting text should not toggle it either
			if (ev.target.closest('button, a, input') || String(window.getSelection()))
				return;
			this.heroOpen = !this.heroOpen;
			this.heroEl.classList.toggle('is-open', this.heroOpen && this.heroEl.classList.contains('has-facts'));
		}, this));
		this.updateHero();

		dom.content(this.body, [
			this.heroEl,
			E('div', { class: 'mv-grid' }, [
				E('div', { class: 'mv-col' }, [
					E('h3', { class: 'mv-h' }, t('Местоположение', 'Location')),
					this.renderPicker()
				]),
				E('div', { class: 'mv-col' }, [
					E('h3', { class: 'mv-h' }, t('Подключение', 'Connection')),
					this.renderConnection(),
					this.renderAccount()
				])
			])
		]);
	},

	tick: function() {
		return callStatus().then(L.bind(function(s) {
			if (!s)
				return;

			const now = Date.now();
			if (this.prev && s.state == 'connected' && s.rx >= this.prev.rx && now > this.prev.t)
				this.rate = {
					rx: (s.rx - this.prev.rx) * 1000 / (now - this.prev.t),
					tx: (s.tx - this.prev.tx) * 1000 / (now - this.prev.t)
				};
			else if (s.state != 'connected')
				this.rate = null;
			this.prev = { t: now, rx: s.rx || 0, tx: s.tx || 0 };

			const relog = !!s.logged_in != !!this.st.logged_in;
			const relayChanged = (s.relay && s.relay.h) != (this.st.relay && this.st.relay.h) || s.state != this.st.state;
			this.st = s;

			if (relog) {
				this.opts = Object.assign({}, s.options || {});
				this.browse = this.initialBrowse();
				if (s.logged_in && !this.relays.length)
					return L.resolveDefault(callRelays(false), {}).then(L.bind(function(r) {
						this.relays = r.relays || [];
						this.draw();
					}, this));
				return this.draw();
			}

			this.updateHero();
			this.settlePending();
			if (s.state == 'connected' && !this.pending && (!this.ping || this.ping.h != (s.relay || {}).h || Date.now() - this.ping.t > 30000))
				this.measurePing();
			if (relayChanged)
				this.drawCities();
		}, this)).catch(function() {});
	},

	act: function(promise) {
		this.busy = true;
		this.updateHero();

		return Promise.resolve(promise).then(function(r) {
			if (r && r.error)
				toast('bad', errText(r), 6000);
			return r;
		}).catch(function(e) {
			toast('bad', e && e.message || String(e), 6000);
		}).then(L.bind(function(r) {
			this.busy = false;
			window.setTimeout(L.bind(this.tick, this), 1500);
			return this.tick().then(function() { return r; });
		}, this));
	},

	connectServer: function() {
		return this.startPending('connect', callConnect());
	},

	switchServer: function() {
		return this.startPending('switch', callSwitch());
	},

	// one toast follows the whole connect or switch, from the request to a fresh handshake
	startPending: function(kind, call) {
		const from = (this.st.relay || {}).h || '';
		const fromMs = (this.ping && this.ping.h == from) ? this.ping.ms : null;
		const n = toast('wait', [ kind == 'switch' && from
			? [ t('Меняю сервер', 'Switching'), [ t('с', 'from'), 'dim' ], [ from, 'mono' ] ]
			: [ t('Подключаюсь', 'Connecting') ] ], 0);

		return this.act(call).then(L.bind(function(r) {
			if (!r || r.error || !r.relay)
				return n.close();
			if (this.pending)
				this.pending.n.close();
			this.pending = { kind: kind, from: from, fromMs: fromMs, h: r.relay, n: n, t: Date.now() };
			n.update('wait', [ [ t('Подключаюсь', 'Connecting'), [ t('к', 'to'), 'dim' ], [ r.relay, 'mono' ] ] ], 0);
			this.settlePending();
		}, this));
	},

	settlePending: function() {
		const p = this.pending, s = this.st;
		if (!p)
			return;

		const r = s.relay || {};
		// the old tunnel can still look connected for a moment, so wait for a handshake made after the switch
		const fresh = s.handshake_age >= 0 && s.handshake_age * 1000 < Date.now() - p.t + 1000;

		if (s.state == 'connected' && r.h == p.h && fresh) {
			this.pending = null;
			const place = [ cityName(r.city), (r.cc || '').toUpperCase() ].filter(Boolean).join(', ');

			this.measurePing().then(function(ms) {
				const ping = ms == null ? null
					: (p.fromMs != null && p.kind == 'switch')
						? [ [ Math.round(p.fromMs), 'dim' ], [ '→', 'dim' ], [ Math.round(ms) + ' ms', ms < p.fromMs ? 'acc' : '' ] ]
						: [ [ 'ping', 'dim' ], Math.round(ms) + ' ms' ];

				if (p.kind == 'switch' && p.from && p.from != r.h)
					p.n.update('ok', [ [ [ p.from, 'mono dim' ], [ '→', 'dim' ], [ r.h, 'mono' ] ], ping ]);
				else
					p.n.update('ok', [ [ [ t('Подключено', 'Connected'), 'acc' ], [ t('к', 'to'), 'dim' ], [ r.h, 'mono' ] ], [ place ], ping ]);
			});
		}
		else if (Date.now() - p.t > 20000) {
			this.pending = null;
			p.n.update('bad', [ [ t('Сервер не отвечает', 'No answer from') ], [ [ p.h, 'mono' ] ] ], 6000);
		}
	},

	// latency to the current server, kept for the next switch to compare against
	measurePing: function() {
		const r = this.st.relay || {};
		if (!r.ip || this.pinging)
			return Promise.resolve(null);

		this.pinging = true;
		return L.resolveDefault(callPing(r.ip), {}).then(L.bind(function(res) {
			this.pinging = false;
			if (res && res.ms != null) {
				this.ping = { h: r.h, ms: res.ms, t: Date.now() };
				return res.ms;
			}
			return null;
		}, this));
	},

	describe: function(loc) {
		if (!loc || loc == 'any')
			return { cc: '', title: t('Любая страна', 'Any country') };

		const byHost = this.relays.find(function(r) { return r.h == loc; });
		if (byHost)
			return { cc: byHost.cc, title: countryName(byHost.cc, byHost.cn) + ', ' + cityName(byHost.cin), host: byHost.h };

		const parts = loc.split('-');
		const sample = this.relays.find(function(r) {
			return r.cc == parts[0] && (parts.length < 2 || r.ci == parts[1]);
		});

		if (parts.length == 1)
			return { cc: loc, title: countryName(loc, sample && sample.cn) };

		return { cc: parts[0], title: sample ? countryName(sample.cc, sample.cn) + ', ' + cityName(sample.cin) : loc };
	},

	/* --- hero ---------------------------------------------------------- */

	updateHero: function() {
		const el = this.heroEl;
		if (!el)
			return;

		const s = this.st;
		const state = STATE[s.state] ? s.state : 'disconnected';
		const on = state == 'connected' || state == 'connecting';
		const r = (s.relay && s.relay.h) ? s.relay : null;
		const live = on && r;

		const d = live
			? { cc: r.cc, title: [ countryName(r.cc, r.country), cityName(r.city) ].filter(Boolean).join(', ') }
			: this.describe(s.location);

		el.className = 'mv-panel mv-hero is-' + state + (live ? ' has-facts' : '') + (live && this.heroOpen ? ' is-open' : '');

		const meta = [ E('span', { class: 'mv-status' }, [ E('i'), txt(STATE[state].label) ]) ];
		if (live) {
			meta.push(E('span', { class: 'mv-mono' }, [ txt(r.h) ]));
			meta.push(E('span', {}, [ txt(r.own ? t('сервер Mullvad', 'Mullvad-owned') : (r.prov || t('арендованный', 'rented'))) ]));
		}
		else if (STATE[state].note) {
			meta.push(E('span', {}, [ txt(STATE[state].note) ]));
		}

		const actions = on ? [
			button(t('Сменить сервер', 'Switch server'), '', L.bind(this.switchServer, this), { icon: 'refresh', busy: this.busy }),
			button(t('Отключиться', 'Disconnect'), 'cbi-button-negative', L.bind(function() { this.act(callDisconnect()); }, this), { disabled: this.busy })
		] : [
			button(t('Подключиться', 'Connect'), 'cbi-button-primary mv-cta', L.bind(this.connectServer, this), { icon: 'power', busy: this.busy })
		];

		const fact = function(label, value, mono, hint) {
			return E('div', {}, [
				E('dt', {}, [ txt(label) ]),
				E('dd', { class: mono ? 'mv-mono' : '', title: value }, [ txt(value), hint ? E('small', {}, [ txt(hint) ]) : '' ])
			]);
		};

		const facts = live ? E('div', { class: 'mv-drawer' }, E('div', {}, E('dl', { class: 'mv-facts' }, [
			fact(t('Сервер', 'Server'), r.ip || '—', true),
			fact(t('Адрес в туннеле', 'Tunnel address'), (s.tunnel && s.tunnel.ipv4 || '—').replace(/\/\d+$/, ''), true),
			fact(t('Рукопожатие', 'Handshake'), fmtAgo(s.handshake_age)),
			fact(t('Скачивание', 'Download'), this.rate ? fmtBytes(this.rate.rx) + t('/с', '/s') : '—', false, t('всего ', 'total ') + fmtBytes(s.rx)),
			fact(t('Отдача', 'Upload'), this.rate ? fmtBytes(this.rate.tx) + t('/с', '/s') : '—', false, t('всего ', 'total ') + fmtBytes(s.tx))
		]))) : '';

		dom.content(el, [
			E('div', { class: 'mv-hero-top' }, [
				d.cc ? flag(d.cc, 'mv-hero-flag') : E('div', { class: 'mv-hero-flag', 'aria-hidden': 'true' }, [ icon('globe') ]),
				E('div', { class: 'mv-hero-text' }, [
					E('h2', { class: 'mv-loc' }, [ txt(d.title) ]),
					E('div', { class: 'mv-hero-meta' }, meta)
				]),
				E('div', { class: 'mv-actions' }, actions)
			]),
			facts
		]);
	},

	/* --- location picker ----------------------------------------------- */

	tree: function() {
		const ownedOnly = this.opts.owned_only == '1';
		const tree = {};

		for (const r of this.relays) {
			if (!r.act || (ownedOnly && !r.own))
				continue;
			const c = tree[r.cc] || (tree[r.cc] = { cc: r.cc, name: countryName(r.cc, r.cn), en: (r.cn || '').toLowerCase(), cities: {}, n: 0 });
			const ci = c.cities[r.ci] || (c.cities[r.ci] = { id: r.cc + '-' + r.ci, name: cityName(r.cin) || r.ci, en: (r.cin || '').toLowerCase(), relays: [] });
			ci.relays.push(r);
			c.n++;
		}

		const byName = function(a, b) { return a.name.localeCompare(b.name, LANG); };
		return Object.values(tree).sort(byName).map(function(c) {
			c.list = Object.values(c.cities).sort(byName);
			c.list.forEach(function(ci) { ci.relays.sort(function(a, b) { return a.h.localeCompare(b.h); }); });
			return c;
		});
	},

	matches: function(c) {
		const q = this.query;
		if (!q)
			return { country: true, cities: c.list };

		const cm = c.name.toLowerCase().includes(q) || c.en.includes(q) || c.cc == q;
		if (cm)
			return { country: true, cities: c.list };

		const cities = c.list.filter(function(ci) {
			return ci.name.toLowerCase().includes(q) || ci.en.includes(q) || ci.relays.some(function(r) { return r.h.includes(q); });
		});
		return cities.length ? { country: false, cities: cities } : null;
	},

	renderPicker: function() {
		const search = E('input', {
			type: 'search',
			class: 'cbi-input-text',
			placeholder: t('Страна, город или сервер', 'Country, city or server'),
			'aria-label': t('Поиск местоположения', 'Search locations')
		});
		search.addEventListener('input', L.bind(function() {
			this.query = search.value.trim().toLowerCase();
			this.drawCountries();
			this.drawCities();
		}, this));

		const refresh = iconButton('refresh', t('Обновить список серверов', 'Refresh server list'), L.bind(function() {
			refresh.disabled = true;
			dom.content(refresh, E('span', { class: 'mv-spin' }));
			callRelays(true).then(L.bind(function(r) {
				if (r && r.relays && r.relays.length)
					this.relays = r.relays;
				else
					toast('bad', errText(r), 6000);
				this.drawCountries();
				this.drawCities();
			}, this)).finally(function() {
				refresh.disabled = false;
				dom.content(refresh, svg('refresh'));
			});
		}, this));

		this.countriesEl = E('div', { class: 'mv-pane', role: 'listbox', 'aria-label': t('Страны', 'Countries') });
		this.citiesEl = E('div', { class: 'mv-pane', 'aria-label': t('Города', 'Cities') });
		this.drawCountries();
		this.drawCities();

		return E('div', { class: 'mv-panel mv-picker' }, [
			E('div', { class: 'mv-picker-bar' }, [
				E('div', { class: 'mv-search' }, [ icon('search'), search ]),
				refresh
			]),
			E('div', { class: 'mv-panes' }, [ this.countriesEl, this.citiesEl ])
		]);
	},

	selectedCountry: function() {
		const loc = this.st.location || '';
		const host = this.relays.find(function(r) { return r.h == loc; });
		return host ? host.cc : (/^[a-z]{2}(-|$)/.test(loc) ? loc.slice(0, 2) : '');
	},

	drawCountries: function() {
		if (!this.countriesEl)
			return;

		const all = this.tree();
		const visible = [];
		for (const c of all)
			if (this.matches(c))
				visible.push(c);

		if (!visible.some(L.bind(function(c) { return c.cc == this.browse; }, this)))
			this.browse = visible.length ? visible[0].cc : '';

		const chosen = this.selectedCountry();
		const loc = this.st.location || 'any';
		const rows = [];

		if (!this.query && all.length) {
			const anyBtn = E('button', { type: 'button', class: 'mv-item', role: 'option', 'aria-selected': String(loc == 'any') }, [
				E('span', { class: 'mv-flag' }, svg('globe')),
				E('span', { class: 'mv-item-name' }, [ txt(t('Любая страна', 'Any country')) ]),
				loc == 'any' ? icon('check', 'mv-pick') : ''
			]);
			anyBtn.addEventListener('click', L.bind(this.select, this, 'any'));
			rows.push(anyBtn);
		}

		for (const c of visible) {
			const b = E('button', {
				type: 'button',
				class: 'mv-item' + (c.cc == this.browse ? ' is-browse' : ''),
				role: 'option',
				'aria-selected': String(c.cc == chosen)
			}, [
				flag(c.cc),
				E('span', { class: 'mv-item-name' }, [ txt(c.name) ]),
				c.cc == chosen ? icon('check', 'mv-pick') : '',
				icon('chevron', 'mv-go')
			]);
			b.addEventListener('click', L.bind(function() {
				this.browse = c.cc;
				this.drawCountries();
				this.drawCities();
				this.citiesEl.scrollTop = 0;
			}, this));
			rows.push(b);
		}

		if (!rows.length)
			rows.push(E('div', { class: 'mv-empty' }, [ txt(this.relays.length ? t('Ничего не нашлось', 'Nothing found') : t('Список серверов не загрузился', 'The server list did not load')) ]));

		dom.content(this.countriesEl, rows);
	},

	drawCities: function() {
		if (!this.citiesEl)
			return;

		const c = this.tree().find(L.bind(function(x) { return x.cc == this.browse; }, this));
		if (!c)
			return dom.content(this.citiesEl, E('div', { class: 'mv-empty' }, [ txt(this.relays.length ? t('Выберите страну слева', 'Pick a country on the left') : '') ]));

		const m = this.matches(c) || { country: true, cities: c.list };
		const loc = this.st.location || '';
		const q = this.query;
		const liveHost = (this.st.state == 'connected' || this.st.state == 'connecting') && this.st.relay ? this.st.relay.h : null;
		const rows = [
			E('div', { class: 'mv-pane-head' }, [ flag(c.cc), E('span', { class: 'mv-item-name' }, [ txt(c.name) ]), E('span', { class: 'mv-item-meta' }, [ txt(plural(c.n, 'сервер', 'сервера', 'серверов', 'server', 'servers')) ]) ])
		];

		// a single city already stands for the whole country
		if (c.list.length > 1) {
			const anyCity = E('button', { type: 'button', class: 'mv-item', 'aria-pressed': String(loc == c.cc) }, [
				E('span', { class: 'mv-item-name' }, [ txt(t('Любой город', 'Any city')) ]),
				loc == c.cc ? icon('check', 'mv-pick') : ''
			]);
			anyCity.addEventListener('click', L.bind(this.select, this, c.cc));
			rows.push(anyCity);
		}

		for (const ci of m.cities) {
			const relays = (!q || m.country || ci.name.toLowerCase().includes(q) || ci.en.includes(q))
				? ci.relays
				: ci.relays.filter(function(r) { return r.h.includes(q); });
			const open = !!this.openCities[ci.id] || (!!q && relays.length < ci.relays.length);
			const picked = loc == ci.id;
			const listId = 'mv-srv-' + (++uid);

			const cityBtn = E('button', { type: 'button', class: 'mv-item', 'aria-expanded': String(open), 'aria-controls': listId }, [
				E('span', { class: 'mv-item-name' }, [ txt(ci.name) ]),
				picked ? icon('check', 'mv-pick') : E('span', { class: 'mv-item-meta' }, [ txt(plural(ci.relays.length, 'сервер', 'сервера', 'серверов', 'server', 'servers')) ])
			]);
			const serverRows = relays.map(L.bind(function(r) {
				const meta = [ r.own ? 'Mullvad' : r.prov, r.spd ? r.spd + t(' Гбит/с', ' Gbit/s') : '' ].filter(Boolean).join(' · ');
				const sb = E('button', { type: 'button', class: 'mv-item', 'aria-pressed': String(loc == r.h) }, [
					E('span', { class: 'mv-item-name mv-mono' }, [ txt(r.h) ]),
					r.h == liveHost ? E('span', { class: 'label mv-label-ok' }, [ txt(t('сейчас', 'now')) ]) : '',
					loc == r.h ? icon('check', 'mv-pick') : E('span', { class: 'mv-item-meta' }, [ txt(meta) ])
				]);
				sb.addEventListener('click', L.bind(this.select, this, r.h));
				return sb;
			}, this));

			const servers = E('div', { class: 'mv-servers', id: listId }, serverRows);
			servers.hidden = !open;

			const exp = E('button', {
				type: 'button',
				class: 'mv-expand' + (open ? ' is-open' : ''),
				title: t('Серверы', 'Servers'),
				'aria-label': t('Серверы в городе ', 'Servers in ') + ci.name,
				'aria-expanded': String(open),
				'aria-controls': listId
			}, svg('chevron'));
			// the city row only opens its servers; picking happens inside the list
			const toggle = L.bind(function() {
				const next = servers.hidden;
				servers.hidden = !next;
				exp.classList.toggle('is-open', next);
				exp.setAttribute('aria-expanded', String(next));
				cityBtn.setAttribute('aria-expanded', String(next));
				this.openCities[ci.id] = next;
			}, this);
			cityBtn.addEventListener('click', toggle);
			exp.addEventListener('click', toggle);

			rows.push(E('div', { class: 'mv-city' }, [ cityBtn, exp ]));
			rows.push(servers);
		}

		dom.content(this.citiesEl, rows);
	},

	select: function(id) {
		if (this.busy || id == this.st.location)
			return;
		this.st.location = id;
		this.drawCountries();
		this.drawCities();
		this.updateHero();
		return this.act(callSetLocation(id)).then(L.bind(function() {
			this.drawCountries();
			this.drawCities();
		}, this));
	},

	/* --- settings ------------------------------------------------------ */

	setOpt: function(key, value) {
		this.opts[key] = value;
		if (key == 'owned_only') {
			this.drawCountries();
			this.drawCities();
		}

		window.clearTimeout(this.optTimer);
		this.optTimer = window.setTimeout(L.bind(function() {
			this.act(callSetOptions.apply(null, OPTS.map(L.bind(function(k) { return this.opts[k] || ''; }, this))));
		}, this), 400);
	},

	switchRow: function(key, title, desc) {
		const id = 'mv-opt-' + key;
		const input = E('input', { type: 'checkbox', id: id });
		input.checked = this.opts[key] == '1';
		input.addEventListener('change', L.bind(function() { this.setOpt(key, input.checked ? '1' : '0'); }, this));

		return E('div', { class: 'mv-row' }, [
			E('div', { class: 'mv-row-text' }, [
				E('label', { class: 'mv-row-title', for: id }, [ txt(title) ]),
				desc ? E('div', { class: 'mv-row-desc' }, [ txt(desc) ]) : ''
			]),
			E('div', { class: 'cbi-checkbox' }, [ input, E('label', { for: id }) ])
		]);
	},

	segmented: function(key, values) {
		const wrap = E('div', { class: 'mv-seg', role: 'radiogroup', 'aria-label': t('Порт', 'Port') });
		const draw = L.bind(function() {
			dom.content(wrap, values.map(L.bind(function(v) {
				const b = E('button', {
					type: 'button',
					role: 'radio',
					'aria-checked': String(this.opts[key] == v),
					class: this.opts[key] == v ? 'is-on' : ''
				}, [ txt(v) ]);
				b.addEventListener('click', L.bind(function() { this.setOpt(key, v); draw(); }, this));
				return b;
			}, this)));
		}, this);
		draw();
		return wrap;
	},

	renderConnection: function() {
		return E('div', { class: 'mv-panel' }, [
			this.switchRow('lockdown', t('Блокировать без VPN', 'Block without VPN'), t('Без VPN сеть остаётся без интернета', 'No VPN means no internet for the network')),
			this.switchRow('owned_only', t('Только серверы Mullvad', 'Mullvad-owned only'), t('Без арендованных серверов', 'Skip rented servers')),
			E('div', { class: 'mv-row' }, [
				E('div', { class: 'mv-row-text' }, [
					E('div', { class: 'mv-row-title', title: t('Смените, если провайдер режет WireGuard', 'Change it if your ISP blocks WireGuard') }, t('Порт WireGuard', 'WireGuard port'))
				]),
				this.segmented('port', [ '51820', '53', '123', '443' ])
			]),
			this.renderAdvanced()
		]);
	},

	renderAdvanced: function() {
		const filters = [
			[ 'block_ads', t('Реклама', 'Ads') ],
			[ 'block_trackers', t('Трекеры', 'Trackers') ],
			[ 'block_malware', t('Вредоносное ПО', 'Malware') ],
			[ 'block_gambling', t('Азартные игры', 'Gambling') ],
			[ 'block_adult', t('Контент 18+', 'Adult content') ],
			[ 'block_social', t('Соцсети', 'Social media') ]
		];

		const summary = E('span', { class: 'mv-row-value' });
		const updateSummary = L.bind(function() {
			const on = filters.filter(L.bind(function(f) { return this.opts[f[0]] == '1'; }, this));
			summary.textContent = !on.length ? t('Выключены', 'Off')
				: on.length == filters.length ? t('Все', 'All')
				: on.length <= 2 ? on.map(function(f) { return f[1]; }).join(', ')
				: on.length + t(' из ', ' of ') + filters.length;
			summary.classList.toggle('is-on', on.length > 0);
		}, this);
		updateSummary();

		const dns = this.expander('dns', t('Фильтры DNS', 'DNS filters'), t('Реклама, трекеры и не только', 'Ads, trackers and more'), summary,
			filters.map(L.bind(function(f) { return this.switchRow(f[0], f[1]); }, this)));
		dns.addEventListener('change', updateSummary);

		return this.expander('advanced', t('Дополнительно', 'Advanced'), t('Фильтры DNS и IPv6', 'DNS filters and IPv6'), null, [
			this.switchRow('tunnel_ipv6', t('IPv6 через туннель', 'IPv6 through the tunnel'), t('Если выключить, IPv6 блокируется', 'When off, IPv6 is blocked')),
			dns
		]);
	},

	expander: function(key, title, desc, value, body) {
		this.expanded = this.expanded || {};
		const id = 'mv-x-' + key;

		const trigger = E('button', { type: 'button', class: 'mv-row mv-row-btn', 'aria-expanded': 'false', 'aria-controls': id }, [
			E('span', { class: 'mv-row-text' }, [
				E('span', { class: 'mv-row-title' }, title),
				E('span', { class: 'mv-row-desc' }, desc)
			]),
			value || '',
			icon('chevron', 'mv-row-chev')
		]);
		const wrap = E('div', { class: 'mv-pop-wrap' }, [
			trigger,
			E('div', { class: 'mv-pop', id: id, role: 'region', 'aria-label': title }, E('div', {}, E('div', { class: 'mv-pop-body' }, body)))
		]);

		const setOpen = L.bind(function(open) {
			this.expanded[key] = open;
			wrap.classList.toggle('is-open', open);
			trigger.setAttribute('aria-expanded', String(open));
		}, this);
		setOpen(!!this.expanded[key]);
		trigger.addEventListener('click', function() { setOpen(!wrap.classList.contains('is-open')); });

		return wrap;
	},

	/* --- account ------------------------------------------------------- */

	renderAccount: function() {

		const el = E('div', { class: 'mv-panel' }, [
			E('div', { class: 'mv-row mv-muted' }, [ E('span', { class: 'mv-spin' }), E('span', { style: 'flex:1' }, [ txt(t('Загружаю данные аккаунта', 'Loading account')) ]) ])
		]);

		const load = L.bind(function(retries) {
			L.resolveDefault(callAccount(), {}).then(L.bind(function(a) {
				this.fillAccount(el, a);
				if (a && (a.error == 'network' || a.error == 'api') && retries > 0)
					window.setTimeout(function() { load(retries - 1); }, 3000);
			}, this));
		}, this);
		load(2);

		return E('div', { class: 'mv-section' }, [
			E('div', { class: 'mv-h-row' }, [
				E('h3', { class: 'mv-h' }, t('Аккаунт', 'Account')),
				E('div', { class: 'mv-h-actions' }, [
					button(t('Проверить IP', 'Check IP'), 'mv-btn-sm', L.bind(this.runCheck, this), { icon: 'globe' }),
					button(t('Выйти', 'Log out'), 'cbi-button-negative mv-btn-sm', L.bind(this.logout, this))
				])
			]),
			el
		]);
	},

	fillAccount: function(el, a) {
		a = a || {};
		const acc = a.account || this.st.account || '';
		const full = acc.replace(/(\d{4})(?=\d)/g, '$1 ');
		const masked = acc ? '•••• •••• •••• ' + acc.slice(-4) : '—';
		const accEl = E('span', { class: 'mv-mono' }, [ txt(masked) ]);
		let shown = false;

		const eye = iconButton('eye', t('Показать номер', 'Show number'), function() {
			shown = !shown;
			accEl.textContent = shown ? full : masked;
			eye.title = shown ? t('Скрыть номер', 'Hide number') : t('Показать номер', 'Show number');
			eye.setAttribute('aria-label', eye.title);
			dom.content(eye, svg(shown ? 'eyeOff' : 'eye'));
		});

		let paid = [ txt('—') ];
		if (a.expiry) {
			const d = new Date(a.expiry);
			const days = Math.floor((d - Date.now()) / 86400000);
			paid = [
				txt(d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' })),
				E('span', { class: 'label' + (days >= 7 ? ' mv-label-ok' : '') }, [ txt(days < 0 ? t('истёк', 'expired') : (LANG == 'ru' ? 'ещё ' + plural(days, 'день', 'дня', 'дней') : plural(days, '', '', '', 'day', 'days') + ' left')) ])
			];
		}

		const kv = function(label, value) {
			return E('dl', { class: 'mv-row mv-kv' }, [ E('dt', {}, [ txt(label) ]), E('dd', {}, value) ]);
		};

		dom.content(el, [
			kv(t('Номер', 'Number'), [ accEl, eye ]),
			kv(t('Устройство', 'Device'), [ E('span', { class: 'mv-dev-name' }, [ txt(a.device_name || this.st.device_name || '—') ]) ]),
			kv(t('Оплачено до', 'Paid until'), paid),
			a.revoked ? alertBox(t('Роутер удалён из устройств аккаунта на сайте Mullvad. Выйдите и войдите снова.', 'This router was removed from the account on the Mullvad website. Log out and log in again.'), 'bad') : '',
			a.error ? alertBox(errText(a), 'warn') : ''
		]);
	},

	runCheck: function(ev) {
		const b = ev.currentTarget;
		setBusy(b, true, t('Проверяю', 'Checking'));

		return callCheck().then(L.bind(function(r) {
			if (!r || r.error || !r.ip)
				return toast('bad', [ [ t('Не удалось проверить IP', 'Could not check the IP') ], [ [ errText(r || { error: 'network' }), 'dim' ] ] ], 6000);

			const ok = !!r.mullvad_exit_ip;
			const where = [ r.city, r.country ].filter(Boolean).join(', ');
			if (ok)
				toast('info', [ [ t('Через Mullvad', 'Through Mullvad') ], [ [ r.ip, 'mono' ] ], [ where ] ], 5000);
			else
				toast('bad', [ [ t('Мимо Mullvad', 'Outside Mullvad') ], [ [ r.ip, 'mono' ] ], [ where ] ], 8000);
		}, this)).catch(function(e) {
			toast('bad', [ [ t('Не удалось проверить IP', 'Could not check the IP') ], [ [ e.message || String(e), 'dim' ] ] ], 6000);
		}).finally(function() {
			setBusy(b, false, t('Проверить IP', 'Check IP'));
			b.insertBefore(icon('globe'), b.firstChild);
		});
	},

	logout: function() {
		ui.showModal(t('Выйти из аккаунта?', 'Log out?'), [
			E('p', {}, t('VPN отключится, а роутер пропадёт из списка устройств аккаунта Mullvad. Войти снова можно в любой момент.', 'The VPN will disconnect and this router will be removed from your Mullvad devices. You can log back in any time.')),
			E('div', { class: 'right' }, [
				E('button', { class: 'cbi-button', click: ui.hideModal }, t('Остаться', 'Stay')),
				' ',
				E('button', {
					class: 'cbi-button cbi-button-negative',
					click: L.bind(function() {
						ui.hideModal();
						this.act(callLogout());
					}, this)
				}, t('Выйти', 'Log out'))
			])
		]);
	},

	/* --- login --------------------------------------------------------- */

	renderLogin: function() {
		const input = E('input', {
			type: 'text',
			class: 'cbi-input-text',
			inputmode: 'numeric',
			autocomplete: 'off',
			spellcheck: 'false',
			placeholder: '0000 0000 0000 0000',
			'aria-label': t('Номер аккаунта', 'Account number')
		});
		const msg = E('div', { 'aria-live': 'polite' });
		const btn = button(t('Войти', 'Log in'), 'cbi-button-primary');

		input.addEventListener('input', function() {
			const d = input.value.replace(/\D/g, '').slice(0, 16);
			input.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
		});

		const submit = L.bind(function() {
			const acc = input.value.replace(/\D/g, '');
			if (acc.length != 16)
				return dom.content(msg, alertBox(t('В номере аккаунта 16 цифр, сейчас ', 'An account number has 16 digits, you entered ') + acc.length, 'warn'));

			setBusy(btn, true, t('Вхожу', 'Logging in'));
			dom.content(msg, '');

			callLogin(acc).then(L.bind(function(r) {
				if (r && r.error == 'max_devices')
					return this.showDevices(msg, acc, r.devices || [], submit);
				if (!r || r.error)
					return dom.content(msg, alertBox(errText(r), 'bad'));
				return this.tick();
			}, this)).catch(function(e) {
				dom.content(msg, alertBox(e.message || String(e), 'bad'));
			}).finally(function() {
				setBusy(btn, false, t('Войти', 'Log in'));
			});
		}, this);

		btn.addEventListener('click', submit);
		input.addEventListener('keydown', function(ev) {
			if (ev.key == 'Enter') {
				ev.preventDefault();
				submit();
			}
		});

		window.setTimeout(function() { input.focus(); }, 0);

		return E('section', { class: 'mv-panel mv-login' }, [
			E('h2', { class: 'mv-login-title' }, t('Вход в Mullvad', 'Log in to Mullvad')),
			E('p', {}, t('Номер аккаунта есть в приложении Mullvad и в личном кабинете на сайте. Ключи, интерфейс и фаервол роутер настроит сам.', 'Find your account number in the Mullvad app or on the website. The router sets up keys, the interface and the firewall on its own.')),
			input,
			btn,
			msg
		]);
	},

	showDevices: function(msg, acc, devices, retry) {
		dom.content(msg, [
			alertBox(t('Удалите одно устройство, чтобы освободить место для роутера.', 'Remove one device to make room for this router.'), 'warn', t('На аккаунте нет свободных мест', 'No free device slots')),
			E('div', { class: 'mv-devices' }, devices.map(function(d) {
				const del = button(t('Удалить', 'Remove'), 'cbi-button-negative', function() {
					setBusy(del, true, t('Удаляю', 'Removing'));
					callRemoveDevice(acc, d.id).then(function(r) {
						if (r && r.error) {
							setBusy(del, false, t('Удалить', 'Remove'));
							return toast('bad', errText(r), 6000);
						}
						retry();
					});
				});

				return E('div', { class: 'mv-dev' }, [
					E('div', {}, [
						E('div', { class: 'mv-dev-name' }, [ txt(d.name) ]),
						E('small', {}, [ txt(d.created ? t('добавлено ', 'added ') + new Date(d.created).toLocaleDateString(LOCALE) : '') ])
					]),
					del
				]);
			}))
		]);
	}
});
