'use strict';

import { readfile, writefile, popen, unlink, stat, mkdir } from 'fs';
import { cursor } from 'uci';

const API = 'https://api.mullvad.net';
const RUNDIR = '/var/run/mullvad';
const RELAYS_CACHE = RUNDIR + '/relays.json';
const RELAYS_TTL = 6 * 3600;
const IFACE = 'mullvad';
const PEER = 'mullvad_peer';
const KEYDIR = '/etc/mullvad';
const KEYFILE = KEYDIR + '/wg.key';
const SIGFILE = RUNDIR + '/tunnel.sig';
const HISTFILE = RUNDIR + '/switch.json';
const TUNNEL = '/usr/libexec/mullvad-tunnel';
const ZONE = 'mullvad_zone';
const FWD = 'mullvad_fwd';
const HANDSHAKE_OK = 180;
const PORTS = [ '51820', '53', '123', '443' ];
const DEFAULTS = {
	lockdown: '0', tunnel_ipv6: '1', owned_only: '0',
	block_ads: '0', block_trackers: '0', block_malware: '0',
	block_adult: '0', block_gambling: '0', block_social: '0'
};
const DNS_BITS = { block_ads: 1, block_trackers: 2, block_malware: 4, block_adult: 8, block_gambling: 16, block_social: 32 };
const RELAY_KEYS = [ 'relay', 'relay_cc', 'relay_country', 'relay_city', 'relay_ip', 'relay_pk', 'relay_owned', 'relay_provider' ];
const ACCOUNT_KEYS = [ 'account', 'device_id', 'device_name', 'ipv4_address', 'ipv6_address' ];

function q(s) {
	return "'" + replace('' + s, /'/g, () => "'\\''") + "'";
}

function run(cmd) {
	let p = popen(cmd, 'r');
	if (!p)
		return '';
	let out = p.read('all') ?? '';
	p.close();
	return out;
}

function bg(cmds) {
	system('(' + join('; ', cmds) + ') >/dev/null 2>&1 &');
}

function ensure_rundir() {
	if (!stat(RUNDIR))
		mkdir(RUNDIR, 0700);
}

function aslist(v) {
	return type(v) == 'array' ? v : (v ? [ v ] : []);
}

function setopt(ctx, conf, sec, opt, val) {
	if (val == null || val === '' || (type(val) == 'array' && !length(val)))
		ctx.delete(conf, sec, opt);
	else
		ctx.set(conf, sec, opt, type(val) == 'array' ? val : '' + val);
}

function commit(ctx, confs) {
	for (let n in confs)
		ctx.commit(n);
}

function cfg(ctx) {
	let c = ctx.get_all('mullvad', 'main') ?? {};
	for (let k, v in DEFAULTS)
		c[k] ??= v;
	if (index(PORTS, c.port) < 0)
		c.port = '51820';
	c.location ??= 'se';
	return c;
}

function rand_index(n) {
	let b = readfile('/dev/urandom', 4) ?? '';
	let v = 0;
	for (let i = 0; i < length(b); i++)
		v = (v * 256 + ord(b, i)) % 1000003;
	return v % n;
}

/* --- Mullvad API ---------------------------------------------------- */

function api(method, path, token, body, idempotent) {
	ensure_rundir();
	let cmd = 'curl -sS -m 20 -X ' + method + " -w '\\n%{http_code}' -H 'Accept: application/json'";

	// the tunnel briefly drops while switching servers
	if (method == 'GET' || idempotent)
		cmd += ' --connect-timeout 5 --retry 2 --retry-delay 1 --retry-all-errors';
	let bodyfile = null;

	if (token)
		cmd += ' -H ' + q('Authorization: Bearer ' + token);

	if (body != null) {
		bodyfile = RUNDIR + '/req.json';
		writefile(bodyfile, sprintf('%J', body));
		cmd += " -H 'Content-Type: application/json' --data-binary @" + bodyfile;
	}

	let out = run(cmd + ' ' + q(API + path) + ' 2>/dev/null');

	if (bodyfile)
		unlink(bodyfile);

	let nl = rindex(out, '\n');
	if (nl < 0)
		return { code: 0, data: null };

	let data = null;
	try { data = json(substr(out, 0, nl)); } catch (e) {}

	return { code: +substr(out, nl + 1), data };
}

function get_token(account) {
	let r = api('POST', '/auth/v1/token', null, { account_number: account }, true);

	if (r.code == 200 && r.data?.access_token)
		return { token: r.data.access_token };

	if (r.code >= 400 && r.code < 500)
		return { error: 'invalid_account' };

	return { error: r.code ? 'api' : 'network', code: r.code };
}

function valid_id(id) {
	return type(id) == 'string' && match(id, /^[A-Za-z0-9-]{1,64}$/);
}

function genkeys() {
	let priv = trim(run('wg genkey 2>/dev/null'));
	if (!match(priv, /^[A-Za-z0-9+\/]{43}=$/))
		return null;

	let pub = trim(run('printf %s ' + q(priv) + ' | wg pubkey 2>/dev/null'));
	if (!match(pub, /^[A-Za-z0-9+\/]{43}=$/))
		return null;

	return { priv, pub };
}

function load_relays(force) {
	ensure_rundir();
	let st = stat(RELAYS_CACHE);

	if (!force && st && time() - st.mtime < RELAYS_TTL) {
		try { return json(readfile(RELAYS_CACHE)); } catch (e) {}
	}

	let r = api('GET', '/www/relays/wireguard/', null, null);

	if (r.code != 200 || type(r.data) != 'array') {
		if (st) {
			try { return json(readfile(RELAYS_CACHE)); } catch (e) {}
		}
		return null;
	}

	let list = [];
	for (let x in r.data) {
		let pk = x.pubkey ?? x.public_key;
		if (!x.hostname || !x.ipv4_addr_in || !pk)
			continue;

		push(list, {
			h: x.hostname,
			cc: x.country_code,
			cn: x.country_name,
			ci: x.city_code,
			cin: x.city_name,
			ip: x.ipv4_addr_in,
			pk: pk,
			own: !!x.owned,
			prov: x.provider,
			act: x.active !== false,
			spd: x.network_port_speed
		});
	}

	writefile(RELAYS_CACHE, sprintf('%J', list));
	return list;
}

function relay_matches(r, loc, owned_only) {
	if (!r.act || (owned_only && !r.own))
		return false;
	if (!loc || loc == 'any')
		return true;
	return r.h == loc || r.cc == loc || (r.cc + '-' + r.ci) == loc;
}

// Mullvad-owned servers first, then the fastest port; ties are broken at random
function best_relay(cands) {
	if (!length(cands))
		return null;

	let rank = r => (r.own ? 1000000 : 0) + (+r.spd || 0);
	let top = max(...map(cands, rank));
	let best = filter(cands, r => rank(r) == top);
	return best[rand_index(length(best))];
}

function pick_relay(relays, loc, owned_only, current) {
	let cands = filter(relays, r => relay_matches(r, loc, owned_only));

	if (current)
		for (let r in cands)
			if (r.h == current)
				return r;

	return best_relay(cands);
}

function load_history() {
	try { return json(readfile(HISTFILE)) ?? {}; } catch (e) { return {}; }
}

function save_history(scope, used) {
	ensure_rundir();
	writefile(HISTFILE, sprintf('%J', { scope, used }));
}

// Next server in the same place that has not been used since the last full round
function next_relay(relays, scope, owned_only, current) {
	let cands = filter(relays, r => relay_matches(r, scope, owned_only));
	let h = load_history();
	let used = (h.scope == scope && type(h.used) == 'array') ? h.used : [];

	if (current && index(used, current) < 0)
		push(used, current);

	let rest = filter(cands, r => index(used, r.h) < 0);
	if (!length(rest)) {
		used = current ? [ current ] : [];
		rest = filter(cands, r => r.h != current);
	}

	let r = best_relay(rest);
	if (r)
		save_history(scope, [ ...used, r.h ]);
	return r;
}

/* --- System state --------------------------------------------------- */

function link_up() {
	let f = readfile('/sys/class/net/' + IFACE + '/flags');
	return !!f && (hex(trim(f)) & 1) == 1;
}

function save_key(priv) {
	if (!stat(KEYDIR))
		mkdir(KEYDIR, 0700);
	writefile(KEYFILE, priv + '\n');
	system('chmod 600 ' + q(KEYFILE) + ' >/dev/null 2>&1');
}

// Older versions ran the tunnel as a netifd interface, which logs every state change
function migrate(ctx) {
	if (!ctx.get('network', IFACE))
		return false;

	let priv = ctx.get('network', IFACE, 'private_key');
	if (priv && !stat(KEYFILE))
		save_key(priv);

	ctx.delete('network', PEER);
	ctx.delete('network', IFACE);
	ctx.commit('network');
	return true;
}

function wg_peer() {
	let lines = split(trim(run('wg show ' + IFACE + ' dump 2>/dev/null')), '\n');
	if (length(lines) < 2)
		return null;

	let f = split(lines[1], '\t');
	return { endpoint: f[2], handshake: +f[4], rx: +f[5], tx: +f[6] };
}

function set_lan_wan(ctx, enabled) {
	ctx.foreach('firewall', 'forwarding', s => {
		if (s.src == 'lan' && s.dest == 'wan')
			ctx.set('firewall', s['.name'], 'enabled', enabled ? '1' : '0');
	});
}

function ensure_fw(ctx) {
	ctx.set('firewall', ZONE, 'zone');
	ctx.set('firewall', ZONE, 'name', 'mullvad');
	ctx.delete('firewall', ZONE, 'network');
	ctx.set('firewall', ZONE, 'device', [ IFACE ]);
	ctx.set('firewall', ZONE, 'input', 'REJECT');
	ctx.set('firewall', ZONE, 'output', 'ACCEPT');
	ctx.set('firewall', ZONE, 'forward', 'REJECT');
	ctx.set('firewall', ZONE, 'masq', '1');
	ctx.set('firewall', ZONE, 'masq6', '1');
	ctx.set('firewall', ZONE, 'mtu_fix', '1');

	ctx.set('firewall', FWD, 'forwarding');
	ctx.set('firewall', FWD, 'src', 'lan');
	ctx.set('firewall', FWD, 'dest', 'mullvad');
}

function dnsmasq_section(ctx) {
	let name = null;
	ctx.foreach('dhcp', 'dnsmasq', s => { name ??= s['.name']; });
	return name;
}

function mullvad_dns(c) {
	let mask = 0;
	for (let k, bit in DNS_BITS)
		if (c[k] == '1')
			mask |= bit;
	return mask ? '100.64.0.' + mask : '10.64.0.1';
}

// dnsmasq logs its upstream servers on every restart, which would name Mullvad DNS.
// '-' sends its log to stderr, which procd drops (a file path breaks the dnsmasq jail)
function quiet_dns(ctx) {
	let d = dnsmasq_section(ctx);
	if (!d || ctx.get('mullvad', 'main', 'log_saved') == '1')
		return;

	setopt(ctx, 'mullvad', 'main', 'bak_logfacility', ctx.get('dhcp', d, 'logfacility'));
	ctx.set('mullvad', 'main', 'log_saved', '1');
	ctx.set('dhcp', d, 'logfacility', '-');
}

function restore_log(ctx) {
	if (ctx.get('mullvad', 'main', 'log_saved') != '1')
		return;

	let d = dnsmasq_section(ctx);
	if (d)
		setopt(ctx, 'dhcp', d, 'logfacility', ctx.get('mullvad', 'main', 'bak_logfacility'));

	ctx.delete('mullvad', 'main', 'bak_logfacility');
	ctx.delete('mullvad', 'main', 'log_saved');
}

function apply_dns(ctx, c) {
	let d = dnsmasq_section(ctx);
	if (!d)
		return;

	if (ctx.get('mullvad', 'main', 'dns_saved') != '1') {
		setopt(ctx, 'mullvad', 'main', 'bak_noresolv', ctx.get('dhcp', d, 'noresolv'));
		setopt(ctx, 'mullvad', 'main', 'bak_server', aslist(ctx.get('dhcp', d, 'server')));
		ctx.set('mullvad', 'main', 'dns_saved', '1');
	}

	let keep = filter(aslist(ctx.get('mullvad', 'main', 'bak_server')), s => index(s, '/') >= 0);
	ctx.set('dhcp', d, 'noresolv', '1');
	ctx.set('dhcp', d, 'server', [ ...keep, mullvad_dns(c) ]);
}

function restore_dns(ctx) {
	if (ctx.get('mullvad', 'main', 'dns_saved') != '1')
		return;

	let d = dnsmasq_section(ctx);
	if (d) {
		setopt(ctx, 'dhcp', d, 'noresolv', ctx.get('mullvad', 'main', 'bak_noresolv'));
		setopt(ctx, 'dhcp', d, 'server', aslist(ctx.get('mullvad', 'main', 'bak_server')));
	}

	ctx.delete('mullvad', 'main', 'bak_noresolv');
	ctx.delete('mullvad', 'main', 'bak_server');
	ctx.delete('mullvad', 'main', 'dns_saved');
}

function tunnel_addrs(c) {
	let a = [];
	if (c.ipv4_address)
		push(a, c.ipv4_address);
	if (c.tunnel_ipv6 != '0' && c.ipv6_address)
		push(a, c.ipv6_address);
	return a;
}

function signature(c, relay) {
	return sprintf('%J', [ tunnel_addrs(c), relay.pk, relay.ip, c.port ]);
}

function do_connect(ctx, keep, sw) {
	let c = cfg(ctx);

	if (!c.account || !c.device_id)
		return { error: 'not_logged_in' };

	if (!stat('/sys/module/wireguard'))
		run('modprobe wireguard >/dev/null 2>&1');
	if (!stat('/sys/module/wireguard'))
		return { error: 'no_wireguard' };

	let migrated = migrate(ctx);
	if (!stat(KEYFILE))
		return { error: 'not_logged_in' };

	let relays = load_relays(false);
	let relay = null;

	if (relays && sw) {
		let scope = c.location;
		// a pinned server switches within its city
		for (let r in relays)
			if (r.h == scope)
				scope = r.cc + '-' + r.ci;

		relay = next_relay(relays, scope, c.owned_only == '1', c.relay);
		if (!relay)
			return { error: 'only_relay' };
		if (scope != c.location)
			ctx.set('mullvad', 'main', 'location', scope);
	}
	else if (relays) {
		relay = pick_relay(relays, c.location, c.owned_only == '1', keep ? c.relay : null);
		if (relay && !keep)
			save_history(c.location, [ relay.h ]);
	}

	if (!relay && keep && c.relay && c.relay_pk && c.relay_ip)
		relay = { h: c.relay, cc: c.relay_cc, cn: c.relay_country, cin: c.relay_city, ip: c.relay_ip, pk: c.relay_pk, own: c.relay_owned == '1', prov: c.relay_provider };

	if (!relay)
		return { error: relays ? 'no_relay' : 'relays_unavailable' };

	ensure_fw(ctx);
	quiet_dns(ctx);

	setopt(ctx, 'mullvad', 'main', 'relay', relay.h);
	setopt(ctx, 'mullvad', 'main', 'relay_cc', relay.cc);
	setopt(ctx, 'mullvad', 'main', 'relay_country', relay.cn);
	setopt(ctx, 'mullvad', 'main', 'relay_city', relay.cin);
	setopt(ctx, 'mullvad', 'main', 'relay_ip', relay.ip);
	setopt(ctx, 'mullvad', 'main', 'relay_pk', relay.pk);
	setopt(ctx, 'mullvad', 'main', 'relay_owned', relay.own ? '1' : '0');
	setopt(ctx, 'mullvad', 'main', 'relay_provider', relay.prov);
	ctx.set('mullvad', 'main', 'connected', '1');

	set_lan_wan(ctx, false);
	apply_dns(ctx, c);

	let sig = signature(c, relay);
	let restart = !keep || migrated || trim(readfile(SIGFILE) ?? '') != sig || !link_up();

	commit(ctx, [ 'mullvad', 'firewall', 'dhcp' ]);

	let cmds = migrated ? [ 'ubus call network reload', 'sleep 1' ] : [];
	if (restart) {
		ensure_rundir();
		writefile(SIGFILE, sig);
		push(cmds, TUNNEL + ' up');
	}
	push(cmds, '/etc/init.d/firewall reload', '/etc/init.d/dnsmasq restart');
	bg(cmds);

	return { ok: true, relay: relay.h };
}

function do_disconnect(ctx) {
	let c = cfg(ctx);

	let migrated = migrate(ctx);
	ctx.set('mullvad', 'main', 'connected', '0');

	set_lan_wan(ctx, !(c.lockdown == '1' && c.device_id));
	restore_dns(ctx);

	commit(ctx, [ 'mullvad', 'firewall', 'dhcp' ]);
	unlink(SIGFILE);
	bg([ ...(migrated ? [ 'ubus call network reload' ] : []), TUNNEL + ' down', '/etc/init.d/firewall reload', '/etc/init.d/dnsmasq restart' ]);

	return { ok: true };
}

/* --- ubus methods --------------------------------------------------- */

const methods = {
	status: {
		call: function() {
			let c = cfg(cursor());
			let logged_in = !!(c.account && c.device_id);
			let up = link_up();
			let peer = wg_peer();
			let hs = (peer && peer.handshake > 0) ? time() - peer.handshake : -1;
			let want = c.connected == '1';
			let state;

			if (!want)
				state = (logged_in && c.lockdown == '1') ? 'blocked' : 'disconnected';
			else
				state = (up && hs >= 0 && hs < HANDSHAKE_OK) ? 'connected' : 'connecting';

			let options = { port: c.port };
			for (let k in DEFAULTS)
				options[k] = c[k];

			return {
				logged_in,
				state,
				location: c.location,
				account: c.account ?? '',
				device_name: c.device_name ?? '',
				relay: c.relay ? {
					h: c.relay, cc: c.relay_cc ?? '', country: c.relay_country ?? '', city: c.relay_city ?? '',
					ip: c.relay_ip ?? '', own: c.relay_owned == '1', prov: c.relay_provider ?? ''
				} : {},
				tunnel: { ipv4: c.ipv4_address ?? '', ipv6: c.ipv6_address ?? '' },
				dns: want ? mullvad_dns(c) : '',
				up,
				handshake_age: hs,
				rx: peer?.rx ?? 0,
				tx: peer?.tx ?? 0,
				options
			};
		}
	},

	relays: {
		args: { force: false },
		call: function(req) {
			let list = load_relays(!!req.args?.force);
			if (!list)
				return { error: 'relays_unavailable', relays: [] };

			return {
				updated: stat(RELAYS_CACHE)?.mtime ?? 0,
				relays: map(list, function(r) {
					return {
						h: r.h, cc: r.cc, cn: r.cn, ci: r.ci, cin: r.cin, ip: r.ip,
						own: r.own, prov: r.prov, act: r.act, spd: r.spd ?? 0
					};
				})
			};
		}
	},

	account: {
		call: function() {
			let c = cfg(cursor());
			if (!c.account)
				return { logged_in: false };

			let res = { logged_in: true, account: c.account, device_name: c.device_name ?? '' };
			let t = get_token(c.account);
			if (t.error) {
				res.error = t.error;
				return res;
			}

			let me = api('GET', '/accounts/v1/accounts/me', t.token);
			if (me.code == 200) {
				res.expiry = me.data?.expiry ?? '';
				res.max_devices = me.data?.max_devices ?? 0;
			}

			if (valid_id(c.device_id)) {
				let dev = api('GET', '/accounts/v1/devices/' + c.device_id, t.token);
				if (dev.code == 404)
					res.revoked = true;
				else if (dev.data?.name)
					res.device_name = dev.data.name;
			}

			return res;
		}
	},

	login: {
		args: { account: '' },
		call: function(req) {
			let acc = replace(req.args?.account ?? '', /[^0-9]/g, '');
			if (length(acc) != 16)
				return { error: 'invalid_account' };

			let ctx = cursor();
			if (ctx.get('mullvad', 'main', 'device_id'))
				return { error: 'already_logged_in' };

			let t = get_token(acc);
			if (t.error)
				return t;

			let k = genkeys();
			if (!k)
				return { error: 'keygen' };

			let r = api('POST', '/accounts/v1/devices', t.token, { pubkey: k.pub, hijack_dns: false });

			if (match(r.data?.code ?? '', /MAX_DEVICES/)) {
				let d = api('GET', '/accounts/v1/devices', t.token);
				return {
					error: 'max_devices',
					devices: map(type(d.data) == 'array' ? d.data : [], function(x) {
						return { id: x.id, name: x.name, created: x.created ?? '' };
					})
				};
			}

			if ((r.code != 200 && r.code != 201) || !r.data?.id || !r.data?.ipv4_address)
				return { error: r.code ? 'api' : 'network', code: r.code };

			ctx.set('mullvad', 'main', 'settings');
			ctx.set('mullvad', 'main', 'account', acc);
			ctx.set('mullvad', 'main', 'device_id', r.data.id);
			setopt(ctx, 'mullvad', 'main', 'device_name', r.data.name);
			ctx.set('mullvad', 'main', 'ipv4_address', r.data.ipv4_address);
			setopt(ctx, 'mullvad', 'main', 'ipv6_address', r.data.ipv6_address);
			ctx.set('mullvad', 'main', 'connected', '0');

			save_key(k.priv);
			ensure_fw(ctx);
			quiet_dns(ctx);
			if (cfg(ctx).lockdown == '1')
				set_lan_wan(ctx, false);

			commit(ctx, [ 'mullvad', 'firewall', 'dhcp' ]);
			bg([ '/etc/init.d/firewall reload', '/etc/init.d/dnsmasq restart' ]);

			return { ok: true, device_name: r.data.name ?? '' };
		}
	},

	remove_device: {
		args: { account: '', id: '' },
		call: function(req) {
			let acc = replace(req.args?.account ?? '', /[^0-9]/g, '');
			if (length(acc) != 16 || !valid_id(req.args?.id))
				return { error: 'invalid_args' };

			let t = get_token(acc);
			if (t.error)
				return t;

			let r = api('DELETE', '/accounts/v1/devices/' + req.args.id, t.token);
			if (r.code != 204 && r.code != 200 && r.code != 404)
				return { error: r.code ? 'api' : 'network', code: r.code };

			return { ok: true };
		}
	},

	logout: {
		call: function() {
			let ctx = cursor();
			let c = cfg(ctx);

			if (c.account && valid_id(c.device_id)) {
				let t = get_token(c.account);
				if (t.token)
					api('DELETE', '/accounts/v1/devices/' + c.device_id, t.token);
			}

			let migrated = migrate(ctx);
			unlink(KEYFILE);
			unlink(SIGFILE);
			ctx.delete('firewall', FWD);
			ctx.delete('firewall', ZONE);
			set_lan_wan(ctx, true);
			restore_dns(ctx);
			restore_log(ctx);

			for (let k in [ ...ACCOUNT_KEYS, ...RELAY_KEYS ])
				ctx.delete('mullvad', 'main', k);
			ctx.set('mullvad', 'main', 'connected', '0');

			commit(ctx, [ 'mullvad', 'firewall', 'dhcp' ]);
			bg([ ...(migrated ? [ 'ubus call network reload' ] : []), TUNNEL + ' down', '/etc/init.d/firewall reload', '/etc/init.d/dnsmasq restart' ]);

			return { ok: true };
		}
	},

	connect: {
		call: function() {
			return do_connect(cursor(), false);
		}
	},

	'switch': {
		call: function() {
			return do_connect(cursor(), false, true);
		}
	},

	disconnect: {
		call: function() {
			return do_disconnect(cursor());
		}
	},

	set_location: {
		args: { location: '' },
		call: function(req) {
			let loc = lc(req.args?.location ?? '');
			if (!match(loc, /^(any|[a-z0-9-]{2,40})$/))
				return { error: 'invalid_args' };

			let ctx = cursor();
			ctx.set('mullvad', 'main', 'location', loc);

			if (ctx.get('mullvad', 'main', 'connected') == '1')
				return do_connect(ctx, false);

			ctx.commit('mullvad');
			return { ok: true };
		}
	},

	set_options: {
		args: {
			lockdown: '', tunnel_ipv6: '', owned_only: '', port: '',
			block_ads: '', block_trackers: '', block_malware: '',
			block_adult: '', block_gambling: '', block_social: ''
		},
		call: function(req) {
			let ctx = cursor();
			let a = req.args ?? {};

			for (let k in DEFAULTS)
				if (a[k] == '0' || a[k] == '1')
					ctx.set('mullvad', 'main', k, a[k]);

			if (index(PORTS, a.port) >= 0)
				ctx.set('mullvad', 'main', 'port', a.port);

			let c = cfg(ctx);

			if (c.connected == '1')
				return do_connect(ctx, true);

			if (c.device_id)
				set_lan_wan(ctx, c.lockdown != '1');

			commit(ctx, [ 'mullvad', 'firewall' ]);
			bg([ '/etc/init.d/firewall reload' ]);

			return { ok: true };
		}
	},

	ping: {
		args: { ip: '' },
		call: function(req) {
			let ip = req.args?.ip ?? '';
			if (!match(ip, /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/))
				return { error: 'invalid_args' };

			let m = match(run('ping -c 2 -W 1 -q ' + ip + ' 2>/dev/null'), /= [0-9.]+\/([0-9.]+)\//);
			return m ? { ms: +m[1] } : { error: 'timeout' };
		}
	},

	check: {
		call: function() {
			try {
				let r = json(run('curl -sS -m 10 https://am.i.mullvad.net/json 2>/dev/null'));
				if (type(r) == 'object')
					return r;
			} catch (e) {}
			return { error: 'network' };
		}
	}
};

return { 'luci.mullvad': methods };
