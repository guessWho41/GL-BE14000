'use strict';
'require view';
'require form';
'require uci';

/* Settings of /etc/init.d/smp_affinity in /etc/config/smp. A change is
 * applied by the service's own procd reload trigger on "smp". */

return view.extend({
	load() {
		return uci.load('network');
	},

	render() {
		let m, s, o;

		const netifdSteers = uci.get('network', 'globals', 'packet_steering') !== '0';

		m = new form.Map('smp', _('SMP affinity'),
			_('Pins the Ethernet and Wi-Fi interrupts of the GL-BE14000 to fixed CPU cores and sets Receive Packet Steering (RPS) and Receive Side Scaling (RSS) on its network devices. The setup runs 30 seconds after boot.'));

		s = m.section(form.NamedSection, 'settings', 'smp');
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', _('Enable'),
			_('Pin the interrupts and set RPS and RSS. When disabled, the service changes nothing.'));
		o.default = o.enabled;
		o.rmempty = false;

		o = s.option(form.ListValue, 'rps_type', _('RPS mode'),
			netifdSteers
				? _('Not in use: <em>Packet Steering</em> is on in the global network options, so netifd sets RPS. Set it to <em>Disabled</em> to use these modes.')
				: _('Used because <em>Packet Steering</em> is disabled in the global network options.'));
		o.value('0', _('Off: RPS off on every interface'));
		o.value('1', _('Wi-Fi: Wi-Fi interfaces on all CPUs'));
		o.value('2', _('Split: bridge ports on CPU0, WAN, VPN tunnels and PPP devices on the other CPUs, Wi-Fi on all CPUs'));
		o.default = '0';
		o.rmempty = false;
		o.depends('enabled', '1');

		o = s.option(form.ListValue, 'rss_ring0', _('Ethernet receive CPUs (RSS)'),
			_('The CPUs that receive the flows spread by the Ethernet hardware. Without CPU0, it still receives what the hardware cannot spread, such as PPPoE. RPS can move packets back to CPU0 afterwards, as the <em>Split</em> mode does for bridge ports. Needs the <code>ethtool</code> package.'));
		o.value('1', _('CPU0 to CPU3'));
		o.value('0', _('CPU1 to CPU3: keep CPU0 free for other work'));
		o.default = '1';
		o.rmempty = false;
		o.depends('enabled', '1');

		return m.render();
	}
});
