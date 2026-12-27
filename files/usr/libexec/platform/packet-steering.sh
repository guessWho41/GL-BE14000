#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
#
# /etc/init.d/packet_steering runs this in place of
# /usr/libexec/network/packet-steering.uc, at boot and on every network,
# firewall or interface event, with network.globals.packet_steering in $1.
#
# With packet steering off, the generic script sets RPS to 0 on every device
# it knows, which would undo the RPS smp_affinity sets. While smp_affinity
# sets RPS, let it set it again instead; otherwise run the generic script.
#
# An Ethernet restart undoes smp_affinity's rss_ring0 0, whoever sets RPS.

[ -f /tmp/smp_affinity.rss ] && /etc/init.d/smp_affinity rss_apply

if [ "$1" = 0 ] && [ "$(uci -q get smp.settings.enabled)" != 0 ]; then
	/etc/init.d/smp_affinity rps_apply && exit 0
fi

flows=$(uci -q get network.@globals[0].steering_flows)
[ "${flows:-0}" -gt 0 ] &&
	exec /usr/libexec/network/packet-steering.uc -l "$flows" "$1"
exec /usr/libexec/network/packet-steering.uc "$1"
