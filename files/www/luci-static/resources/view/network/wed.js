'use strict';
'require view';
'require dom';
'require form';
'require fs';
'require uci';
'require ui';

/* Turns on Wireless Ethernet Dispatch: the wed_enable parameter of mt7996e,
 * which is off by default and which the driver reads only when it probes the
 * radio, so a change needs a reboot.
 *
 * The setting is kept in /etc/modules.conf, where kmodloader reads it and
 * sysupgrade keeps it. There is no UCI copy that could disagree with it. */

const MODULE = 'mt7996e';
const CONF = '/etc/modules.conf';
/* kmodloader adds the options in here after those of modules.conf, and the
 * kernel uses the last value it is given */
const AUTOLOAD = `/etc/modules.d/${MODULE}`;
const PARAM = `/sys/module/${MODULE}/parameters/wed_enable`;

const isWedOption = word => /^wed[-_]enable(=|$)/.test(word);

/* The last wed_enable in a list of module options as the kernel reads it,
 * null without one */
function wedValue(words) {
	const last = words.filter(isWedOption).pop();

	if (last == null)
		return null;

	return !last.includes('=') || /^(["']?)([1yte]|on)/i.test(last.split('=')[1]);
}

/* A line of modules.conf, split up as kmodloader does it */
function parseLine(line) {
	const hash = line.indexOf('#');
	const words = (hash < 0 ? line : line.slice(0, hash)).trim().split(/\s+/);

	return {
		ours: words[0] === 'options' && words[1] === MODULE,
		options: words.slice(2),
		comment: hash < 0 ? '' : line.slice(hash)
	};
}

function getWed(conf) {
	return wedValue(conf.split('\n').map(parseLine)
		.filter(l => l.ours).flatMap(l => l.options)) ?? false;
}

function setWed(conf, enable) {
	const lines = [];

	for (const line of conf.replace(/\n+$/, '').split('\n')) {
		const { ours, options, comment } = parseLine(line);

		if (!ours || !options.some(isWedOption)) {
			lines.push(line);
			continue;
		}

		/* kmodloader crashes on "options <module>" with nothing after it,
		 * so a line without other options has to go */
		const rest = options.filter(word => !isWedOption(word));
		const kept = rest.length ? [ 'options', MODULE, ...rest ] : [];

		if (comment)
			kept.push(comment);
		if (kept.length)
			lines.push(kept.join(' '));
	}

	if (enable)
		lines.push(`options ${MODULE} wed_enable=1`);

	return lines.join('\n').replace(/^\n+/, '') + '\n';
}

/* Only a missing file counts as empty: after any other error, saving would
 * replace a file that was not read */
function readConf() {
	return fs.read(CONF).then(conf => conf ?? '').catch(err => {
		if (err.name === 'NotFoundError')
			return '';
		throw err;
	});
}

function readState() {
	return Promise.all([
		readConf(),
		L.resolveDefault(fs.trimmed(AUTOLOAD), ''),
		L.resolveDefault(fs.trimmed(PARAM), ''),
		L.resolveDefault(fs.exec('/bin/grep', [ MODULE, '/proc/interrupts' ]), {})
	]).then(([ conf, autoload, param, grep ]) => {
		const irqs = (grep.stdout ?? '').split('\n').filter(l => l.includes(MODULE));

		return {
			configured: getWed(conf),
			override: wedValue(autoload.split(/\s+/).slice(1)),
			loaded: param === 'Y',
			irqs: irqs.length,
			/* With WED the driver takes the interrupt of the WED block, which
			 * is wired to the GIC, instead of the PCIe one (MSI) */
			wedIrqs: irqs.filter(l => /\sGIC/.test(l)).length
		};
	});
}

function statusText(state) {
	if (!state.irqs)
		return _('Unknown: the Wi-Fi driver is not running');
	if (state.wedIrqs === state.irqs)
		return _('Active');
	if (state.wedIrqs)
		return _('Partly active: only some of the PCIe links of the radio use WED, see the kernel log');
	if (state.loaded)
		return _('Not active, although the driver has it enabled: see the kernel log');
	return _('Not active');
}

function offloadText() {
	const isOn = name => [ '1', 'on', 'true', 'yes' ]
		.includes(uci.get('firewall', '@defaults[0]', name));

	return isOn('flow_offloading') && isOn('flow_offloading_hw')
		? _('On: routed traffic to Wi-Fi clients can use WED')
		: _('Off: routed traffic to Wi-Fi clients does not use WED, only bridged traffic can (LAN to Wi-Fi, through bridger)');
}

return view.extend({
	load() {
		return Promise.all([
			readState(),
			L.resolveDefault(uci.load('firewall'))
		]);
	},

	render([ state ]) {
		let s, o;

		this.state = state;
		this.data = { wed: { enabled: state.configured ? '1' : '0' } };

		const m = new form.JSONMap(this.data, _('Wi-Fi offloading (WED)'),
			_('Wireless Ethernet Dispatch connects the Wi-Fi radios to the hardware flow engine, so that offloaded traffic to Wi-Fi clients skips the CPU. A change takes effect after a reboot.'));
		m.readonly = !L.hasViewPermission();

		s = m.section(form.NamedSection, 'wed', 'wed');
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', _('Enable WED'),
			state.override == null ? null
				: _('Not in use: %s sets wed_enable as well and overrides this. Remove it there first.').format(`<code>${AUTOLOAD}</code>`));
		o.rmempty = false;

		o = s.option(form.DummyValue, '_status', _('Current state'));
		o.cfgvalue = () => statusText(this.state);

		o = s.option(form.DummyValue, '_offload', _('Hardware flow offloading'),
			_('Set under Network &#8594; Firewall. Traffic offloaded in hardware bypasses SQM.'));
		o.cfgvalue = offloadText;

		return m.render();
	},

	handleSave() {
		return dom.callClassMethod(document.querySelector('.cbi-map'), 'save').then(readConf).then(conf => {
			const enable = this.data.wed.enabled === '1';

			if (getWed(conf) !== enable)
				return fs.write(CONF, setWed(conf, enable));
		}).then(() => {
			/* the rest of the state only changes with a reboot */
			if ((this.state.override ?? this.data.wed.enabled === '1') !== this.state.loaded)
				ui.addNotification(null, E('p', [
					_('Saved. The change takes effect after a reboot:'), ' ',
					E('a', { 'class': 'btn', href: L.url('admin/system/reboot') }, _('Reboot'))
				]), 'info');
			else
				ui.addNotification(null, E('p', _('Saved. No reboot is needed.')), 'info');
		}).catch(err => {
			ui.addNotification(null, E('p', [ _('Unable to save the setting: %s').format(err.message) ]), 'danger');
		});
	},

	handleSaveApply: null
});
