package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"net"
	"os"
	"strings"
	"sync"
	"time"

	"scanner/discovery"
	"scanner/identify"
	"scanner/model"
	"scanner/oui"
)

func main() {
	subnetStr := flag.String("subnet", "", "Subnet to scan (e.g., 192.168.1.0/24)")
	method := flag.String("method", "auto", "Scan method: auto, arp, icmp")
	concurrency := flag.Int("concurrency", 300, "Max concurrent probes")
	icmpTimeout := flag.Int("icmp-timeout", 2000, "ICMP ping timeout in ms")
	portScan := flag.Bool("portscan", false, "Enable port scanning")
	portConc := flag.Int("port-concurrency", 50, "Port scan concurrency")
	portTimeout := flag.Int("port-timeout", 800, "Port scan timeout in ms")
	snmpFlag := flag.Bool("snmp", false, "Enable SNMP fingerprinting")
	mdnsFlag := flag.Bool("mdns", false, "Enable mDNS discovery")
	ssdpFlag := flag.Bool("ssdp", false, "Enable SSDP/UPnP discovery")
	netbiosFlag := flag.Bool("netbios", false, "Enable NetBIOS name query")
	httpFlag := flag.Bool("http", false, "Enable HTTP/HTTPS fingerprinting")
	extraPortsFlag := flag.String("extra-ports", "", "Comma-separated extra ports: port:service,port:service")
	ipv6Flag := flag.Bool("ipv6", false, "Enable IPv6 neighbor discovery")

	flag.Usage = func() {
		fmt.Fprintf(os.Stderr, "Usage: scanner scan [flags]\n\nFlags:\n")
		flag.PrintDefaults()
	}

	if len(os.Args) < 2 {
		flag.Usage()
		os.Exit(1)
	}

	cmd := os.Args[1]
	if cmd != "scan" {
		flag.Usage()
		os.Exit(1)
	}

	os.Args = append([]string{os.Args[0]}, os.Args[2:]...)
	flag.Parse()

	if *subnetStr == "" {
		localSubnet := discoverLocalSubnet()
		if localSubnet == "" {
			fmt.Fprintln(os.Stderr, "Error: could not detect local subnet, use --subnet")
			os.Exit(1)
		}
		*subnetStr = localSubnet
		fmt.Fprintf(os.Stderr, "Auto-detected subnet: %s\n", *subnetStr)
	}

	subnetStrs := strings.Split(*subnetStr, ",")
	fmt.Fprintf(os.Stderr, "Scanning %d subnet(s)\n", len(subnetStrs))

	// 并发钳制，防止误传超大值导致 goroutine/socket 耗尽
	if *concurrency < 1 || *concurrency > 1000 {
		*concurrency = 300
	}
	if *portConc < 1 || *portConc > 200 {
		*portConc = 50
	}

	enrich := model.EnrichConfig{
		PortScan:  *portScan,
		PortConc:  *portConc,
		PortMs:    *portTimeout,
		SNMP:      *snmpFlag,
		MDNS:      *mdnsFlag,
		SSDP:      *ssdpFlag,
		NetBIOS:   *netbiosFlag,
		HTTP:      *httpFlag,
	}

	if *extraPortsFlag != "" {
		for _, ep := range strings.Split(*extraPortsFlag, ",") {
			ep = strings.TrimSpace(ep)
			parts := strings.SplitN(ep, ":", 2)
			if len(parts) != 2 {
				continue
			}
			portNum := 0
			fmt.Sscanf(parts[0], "%d", &portNum)
			if portNum > 0 && portNum <= 65535 {
				discovery.CommonPorts = append(discovery.CommonPorts, discovery.PortDef{Port: portNum, Service: parts[1]})
			}
		}
	}

	local := getLocalDevice()
	localIP := local.IP
	localMAC := local.MAC
	localHostname := local.Hostname

	allDevices := []model.Device{}
	totalStart := time.Now()
	totalDevices := 0

	for _, s := range subnetStrs {
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		_, subnet, err := net.ParseCIDR(s)
		if err != nil {
			fmt.Fprintf(os.Stderr, "Error: invalid subnet %s: %v\n", s, err)
			os.Exit(1)
		}

		config := model.ScanConfig{
			Subnet:      s,
			Method:      *method,
			Concurrency: *concurrency,
			ICMPTimeout: *icmpTimeout,
		}

		includeLocal := localIP != "" && subnet.Contains(net.ParseIP(localIP))
		devs, n := runScan(config, subnet, enrich, localIP, localMAC, localHostname, includeLocal)
		allDevices = append(allDevices, devs...)
		totalDevices += n
	}

	if *ipv6Flag {
		fmt.Fprintln(os.Stderr, "Discovering IPv6 neighbors...")
		v6Entries := discovery.ParseIPv6Neighbors()
		seenV6 := make(map[string]bool)
		for _, d := range allDevices {
			seenV6[d.IP] = true
		}
		for _, entry := range v6Entries {
			if seenV6[entry.IP] {
				continue
			}
			seenV6[entry.IP] = true
			vendor := oui.Lookup(entry.MAC)
			if vendor == "" {
				vendor = "Unknown"
			}
			d := model.Device{
				IP:         entry.IP,
				MAC:        entry.MAC,
				Vendor:     vendor,
				DeviceType: "unknown",
				Source:     "ipv6-ndp",
				Confidence: 0.3,
				IsOnline:   true,
				IsLocal:    false,
			}
			allDevices = append(allDevices, d)
			emitDevice(d)
			totalDevices++
		}
	}

	duration := time.Since(totalStart).Milliseconds()
	emitSummary(totalDevices, duration)
	fmt.Fprintln(os.Stderr)
	fmt.Fprintf(os.Stderr, "Scan complete: %d devices across %d subnets in %dms\n", totalDevices, len(subnetStrs), duration)
}

func runScan(config model.ScanConfig, subnet *net.IPNet, enrich model.EnrichConfig, localIP, localMAC, localHostname string, includeLocal bool) ([]model.Device, int) {
	start := time.Now()

	var local model.Device
	if includeLocal {
		local = model.Device{
			IP:         localIP,
			MAC:        localMAC,
			Hostname:   localHostname,
			Vendor:     oui.Lookup(localMAC),
			DeviceType: "desktop",
			Source:     "local",
			Confidence: 1.0,
			IsOnline:   true,
			IsLocal:    true,
		}
		if local.Vendor == "" {
			local.Vendor = "Unknown"
		}
	}

	allIPs := discovery.IPsInSubnet(subnet)
	allIPStrs := make([]string, 0, len(allIPs))
	for _, ip := range allIPs {
		s := ip.String()
		if s != localIP {
			allIPStrs = append(allIPStrs, s)
		}
	}

	devices := []model.Device{}
	seenIPs := map[string]bool{}

	if includeLocal {
		devices = append(devices, local)
		seenIPs[localIP] = true
	}

	if config.Method == "auto" || config.Method == "icmp" {
		fmt.Fprintf(os.Stderr, "[1/3] ICMP ping sweep (%d hosts)...\n", len(allIPStrs))
		icmpResults := discovery.SweepICMPAll(allIPStrs, config.Concurrency, config.ICMPTimeout)
		reachableCount := 0
		for _, r := range icmpResults {
			if r.Reachable {
				reachableCount++
			}
		}
		emitProgress("icmp_sweep", reachableCount, len(allIPStrs))

		icmpMap := make(map[string]discovery.ICMPResult, len(icmpResults))
		for _, r := range icmpResults {
			icmpMap[r.IP] = r
		}

		if config.Method == "auto" || config.Method == "arp" {
			fmt.Fprintln(os.Stderr, "[2/3] Pre-warming ARP cache...")
			discovery.PrewarmARP(allIPStrs)
			fmt.Fprintln(os.Stderr, "[2/3] Reading ARP cache...")
			arpEntries := discovery.ParseARPCache()
			arpMap := make(map[string]string, len(arpEntries))
			for _, e := range arpEntries {
				arpMap[e.IP] = e.MAC
			}

			for _, ip := range allIPStrs {
				icmp, hasICMP := icmpMap[ip]
				mac, hasARP := arpMap[ip]
				if hasICMP && icmp.Reachable && hasARP {
					vendor := oui.Lookup(mac)
					if vendor == "" {
						vendor = "Unknown"
					}
					d := model.Device{
						IP:         ip,
						MAC:        mac,
						Vendor:     vendor,
						DeviceType: "unknown",
						Source:     "icmp+arp",
						Confidence: 0.5,
						IsOnline:   true,
						IsLocal:    false,
						HWInfo: &model.HardwareInfo{
							TTL:    icmp.TTL,
							Source: "icmp+arp",
						},
					}
					devices = append(devices, d)
					seenIPs[ip] = true
				} else if hasICMP && icmp.Reachable {
					// Routed/VPN/L3 ICMP-reachable hosts not in local L2 ARP cache
					d := model.Device{
						IP:         ip,
						MAC:        "",
						Vendor:     "Unknown",
						DeviceType: "unknown",
						Source:     "icmp",
						Confidence: 0.3,
						IsOnline:   true,
						IsLocal:    false,
						HWInfo: &model.HardwareInfo{
							TTL:    icmp.TTL,
							Source: "icmp",
						},
					}
					devices = append(devices, d)
					seenIPs[ip] = true
				}
			}

			for _, entry := range arpEntries {
				if seenIPs[entry.IP] || entry.IP == localIP {
					continue
				}
				parsed := net.ParseIP(entry.IP)
				if parsed == nil || !subnet.Contains(parsed) {
					continue
				}
				vendor := oui.Lookup(entry.MAC)
				if vendor == "" {
					vendor = "Unknown"
				}
				online := false
				if icmp, ok := icmpMap[entry.IP]; ok {
					online = icmp.Reachable
				}
				d := model.Device{
					IP:         entry.IP,
					MAC:        entry.MAC,
					Vendor:     vendor,
					DeviceType: "unknown",
					Source:     "arp",
					Confidence: 0.3,
					IsOnline:   online,
					IsLocal:    false,
				}
				devices = append(devices, d)
				seenIPs[entry.IP] = true
			}
	} else {
			for _, r := range icmpResults {
				if !r.Reachable || seenIPs[r.IP] {
					continue
				}
			d := model.Device{
				IP:         r.IP,
				MAC:        "",
				Vendor:     "Unknown",
				DeviceType: "unknown",
				Source:     "icmp",
				Confidence: 0.2,
				IsOnline:   true,
				IsLocal:    false,
				HWInfo: &model.HardwareInfo{
					TTL: r.TTL,
				},
			}
			devices = append(devices, d)
			seenIPs[r.IP] = true
			}
		}
	} else if config.Method == "arp" {
		fmt.Fprintln(os.Stderr, "[1/1] Reading ARP cache...")
		arpEntries := discovery.ParseARPCache()
		// ICMP-probe ARP entries to verify online status (ARP cache can be stale)
		arpIPs := make([]string, 0, len(arpEntries))
		for _, entry := range arpEntries {
			parsed := net.ParseIP(entry.IP)
			if parsed == nil || !subnet.Contains(parsed) {
				continue
			}
			if !seenIPs[entry.IP] && entry.IP != localIP {
				arpIPs = append(arpIPs, entry.IP)
			}
		}
		icmpResults := discovery.SweepICMPAll(arpIPs, config.Concurrency, config.ICMPTimeout)
		icmpMap := make(map[string]bool, len(icmpResults))
		for _, r := range icmpResults {
			icmpMap[r.IP] = r.Reachable
		}
		for _, entry := range arpEntries {
			parsed := net.ParseIP(entry.IP)
			if parsed == nil || !subnet.Contains(parsed) {
				continue
			}
			if seenIPs[entry.IP] || entry.IP == localIP {
				continue
			}
			vendor := oui.Lookup(entry.MAC)
			if vendor == "" {
				vendor = "Unknown"
			}
			online := icmpMap[entry.IP]
			d := model.Device{
				IP:         entry.IP,
				MAC:        entry.MAC,
				Vendor:     vendor,
				DeviceType: "unknown",
				Source:     "arp",
				Confidence: 0.3,
				IsOnline:   online,
				IsLocal:    false,
			}
			devices = append(devices, d)
			seenIPs[entry.IP] = true
		}
}

	anyEnrich := enrich.PortScan || enrich.SNMP || enrich.MDNS || enrich.SSDP || enrich.NetBIOS || enrich.HTTP
	if anyEnrich {
		nOnline := 0
		for _, d := range devices {
			if d.IsOnline {
				nOnline++
			}
		}
		fmt.Fprintf(os.Stderr, "[3/3] Fingerprinting %d devices...\n", nOnline)

		var mdnsResults []discovery.MDNSResult
		if enrich.MDNS {
			mdnsResults = discovery.QueryMDNS(2000)
		}

		var ssdpResults []discovery.SSDPDevice
		if enrich.SSDP {
			ssdpResults = discovery.QuerySSDP(3000)
		}

		{
			var wg sync.WaitGroup
			sem := make(chan struct{}, 30)

			enrichDevice := func(d *model.Device) {
				defer wg.Done()
				defer func() { <-sem }()

				if d.HWInfo == nil {
					d.HWInfo = &model.HardwareInfo{}
				}

				// mutex protects concurrent writes to d from inner goroutines
				var mu sync.Mutex
				var innerWg sync.WaitGroup

				if enrich.PortScan {
					innerWg.Add(1)
					go func() {
						defer innerWg.Done()
						ports := discovery.ScanPorts(d.IP, discovery.CommonPorts, enrich.PortConc, time.Duration(enrich.PortMs)*time.Millisecond)
						modelPorts := make([]model.PortInfo, len(ports))
						for j, p := range ports {
							modelPorts[j] = model.PortInfo{
								Port: p.Port, Service: p.Service, Protocol: p.Protocol, Banner: p.Banner,
							}
						}
						mu.Lock()
						d.OpenPorts = modelPorts
						mu.Unlock()
					}()
				}

				if enrich.SNMP {
					innerWg.Add(1)
					go func() {
						defer innerWg.Done()
						info, _ := discovery.ProbeSNMPMulti(d.IP, nil, 2000)
						if info == nil {
							return
						}
						mu.Lock()
						d.HWInfo.Source = "snmp"
						if info.SysDescr != "" {
							d.HWInfo.OS = info.SysDescr
						}
						if info.SysName != "" && (d.Hostname == "" || d.Hostname == d.IP) {
							d.Hostname = info.SysName
						}
						mu.Unlock()
					}()
				}

				if enrich.NetBIOS {
					innerWg.Add(1)
					go func() {
						defer innerWg.Done()
						name := discovery.QueryNetBIOS(d.IP, 3000)
						if name == "" {
							return
						}
						mu.Lock()
						if d.Hostname == "" || d.Hostname == d.IP {
							d.Hostname = name
						}
						mu.Unlock()
					}()
				}

				if enrich.HTTP {
					innerWg.Add(1)
					go func() {
						defer innerWg.Done()
						fp := discovery.ProbeHTTP(d.IP, 3000)
						if fp == nil {
							return
						}
						firmware := fp.Server
						if firmware == "" && fp.Type != "" {
							firmware = fp.Type
						}
						mu.Lock()
						if firmware != "" {
							d.HWInfo.Firmware = firmware
						}
						if fp.Model != "" {
							d.HWInfo.Model = fp.Model
						}
						if fp.Type != "" {
							d.HWInfo.HTTPType = fp.Type
						}
						if fp.TLS_CN != "" && (d.Hostname == "" || d.Hostname == d.IP) {
							d.Hostname = fp.TLS_CN
						} else if fp.Title != "" && (d.Hostname == "" || d.Hostname == d.IP) {
							d.Hostname = fp.Title
						}
						d.HWInfo.Source = "http"
						mu.Unlock()
					}()
				}

				innerWg.Wait()
			}

			for i := range devices {
				d := &devices[i]
				if !d.IsOnline || d.IsLocal {
					continue
				}
				wg.Add(1)
				sem <- struct{}{}
				go enrichDevice(d)
			}

			wg.Wait()
		}

		if enrich.MDNS {
			for _, mr := range mdnsResults {
				mrHostClean := strings.TrimSuffix(mr.Hostname, ".local")
				for i := range devices {
					d := &devices[i]
					ipMatch := mr.IP != "" && d.IP == mr.IP
					hostMatch := mrHostClean != "" && d.Hostname != "" && strings.EqualFold(strings.TrimSuffix(d.Hostname, ".local"), mrHostClean)
					if ipMatch || hostMatch {
						if mrHostClean != "" && (d.Hostname == "" || d.Hostname == d.IP) {
							d.Hostname = mrHostClean
						}
						for _, svc := range mr.Services {
							if modelName, ok := svc.TXT["model"]; ok && modelName != "" {
								if d.HWInfo == nil {
									d.HWInfo = &model.HardwareInfo{}
								}
								d.HWInfo.Model = modelName
								d.HWInfo.Source = "mdns"
							}
						}
					}
				}
			}
		}

		if enrich.SSDP {
			for _, sr := range ssdpResults {
				for i := range devices {
					d := &devices[i]
					if d.IP == sr.IP {
						if d.HWInfo == nil {
							d.HWInfo = &model.HardwareInfo{}
						}
						if sr.ModelName != "" {
							d.HWInfo.Model = sr.ModelName
						}
						if sr.Manufacturer != "" {
							d.HWInfo.Manufacturer = sr.Manufacturer
						}
						if sr.FirmwareVer != "" {
							d.HWInfo.Firmware = sr.FirmwareVer
						}
						if sr.SerialNumber != "" {
							d.HWInfo.Serial = sr.SerialNumber
						}
						if sr.FriendlyName != "" && (d.Hostname == "" || d.Hostname == d.IP) {
							d.Hostname = sr.FriendlyName
						}
					if sr.DeviceType != "" {
						d.HWInfo.SSDPType = sr.DeviceType
						if sr.DeviceType == "urn:schemas-upnp-org:device:InternetGatewayDevice:1" {
							d.DeviceType = "router"
						} else if strings.Contains(sr.DeviceType, "MediaRenderer") {
							d.DeviceType = "smart"
						} else if strings.Contains(sr.DeviceType, "MediaServer") {
							d.DeviceType = "server"
						}
					}
						d.HWInfo.Source = "ssdp"
					}
				}
			}
		}

		for i := range devices {
			d := &devices[i]
			sig := identify.Signal{
				MACVendor:   d.Vendor,
				Hostname:    d.Hostname,
				IsLocal:     d.IsLocal,
				IsRandomMAC: oui.IsRandom(d.MAC),
			}
			if d.HWInfo != nil {
				sig.TTL = d.HWInfo.TTL
				sig.HTTPType = d.HWInfo.HTTPType
				sig.HTTPServer = d.HWInfo.Firmware
				sig.SNMPDescr = d.HWInfo.OS
				if d.HWInfo.Source == "ssdp" {
					sig.SSDPType = d.HWInfo.SSDPType
				}
			}
			if d.OpenPorts != nil {
				for _, p := range d.OpenPorts {
					sig.Ports = append(sig.Ports, p.Port)
				}
			}

			dt, osName, conf, _ := identify.Fuse(sig)
			d.Confidence = conf
			if dt != "unknown" {
				d.DeviceType = dt
			}
			if osName != "unknown" {
				d.OS = osName
			}
			if sig.IsRandomMAC {
				if d.HWInfo == nil {
					d.HWInfo = &model.HardwareInfo{}
				}
				d.HWInfo.MacRandomized = true
			}
		}

		for _, d := range devices {
			emitDevice(d)
		}
	} else {
		// No enrichment enabled — emit devices immediately after discovery
		for _, d := range devices {
			emitDevice(d)
		}
	}

	duration := time.Since(start).Milliseconds()
	fmt.Fprintf(os.Stderr, "Subnet %s: %d devices in %dms\n", config.Subnet, len(devices), duration)
	return devices, len(devices)
}

func emitProgress(phase string, done, total int) {
	b, _ := json.Marshal(model.Progress{Type: "progress", Phase: phase, Done: done, Total: total, IP: "0.0.0.0"})
	fmt.Println(string(b))
}

func emitDevice(d model.Device) {
	b, _ := json.Marshal(d)
	fmt.Println(string(b))
}

func emitSummary(total int, durationMs int64) {
	b, _ := json.Marshal(model.Summary{Type: "summary", Total: total, DurationMs: durationMs, IP: "0.0.0.0"})
	fmt.Println(string(b))
}

func discoverLocalSubnet() string {
	interfaces, err := net.Interfaces()
	if err != nil {
		return ""
	}
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipNet, ok := addr.(*net.IPNet)
			if !ok || ipNet.IP.To4() == nil || ipNet.IP.IsLoopback() || ipNet.IP.IsLinkLocalUnicast() {
				continue
			}
			ones, _ := ipNet.Mask.Size()
			if ones < 20 {
				continue
			}
			return (&net.IPNet{IP: ipNet.IP.Mask(ipNet.Mask), Mask: ipNet.Mask}).String()
		}
	}
	return ""
}

func getLocalDevice() model.Device {
	ip, mac, hostname := "", "", ""
	interfaces, err := net.Interfaces()
	if err == nil {
		for _, iface := range interfaces {
			if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
				continue
			}
			addrs, err := iface.Addrs()
			if err != nil {
				continue
			}
			for _, addr := range addrs {
				ipNet, ok := addr.(*net.IPNet)
				if !ok || ipNet.IP.To4() == nil || ipNet.IP.IsLoopback() || ipNet.IP.IsLinkLocalUnicast() {
					continue
				}
				ip = ipNet.IP.String()
				mac = iface.HardwareAddr.String()
				break
			}
			if ip != "" {
				break
			}
		}
	}

	h, err := os.Hostname()
	if err == nil {
		hostname = h
	}

	return model.Device{
		IP:         ip,
		MAC:        mac,
		Hostname:   hostname,
		Vendor:     "Unknown",
		DeviceType: "desktop",
		Source:     "local",
		Confidence: 1.0,
		IsOnline:   true,
		IsLocal:    true,
	}
}
