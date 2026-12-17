package discovery

import (
	"net"
	"strings"
	"time"

	"github.com/miekg/dns"
)

type MDNSResult struct {
	Hostname string
	IP       string
	Services []MDNSService
}

type MDNSService struct {
	Type     string
	Name     string
	Port     int
	Hostname string
	TXT      map[string]string
}

func QueryMDNS(timeoutMs int) []MDNSResult {
	if timeoutMs <= 0 {
		timeoutMs = 2000
	}

	// Use an unconnected ephemeral UDP socket with QU (unicast-response) bit set,
	// so devices reply directly to our IP:port and we collect ALL responders in one window.
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero, Port: 0})
	if err != nil {
		return nil
	}
	defer conn.Close()

	mcastAddr := &net.UDPAddr{IP: net.IPv4(224, 0, 0, 251), Port: 5353}

	queryTypes := []string{
		"_services._dns-sd._udp.local.",
		"_device-info._tcp.local.",
		"_airplay._tcp.local.",
		"_googlecast._tcp.local.",
		"_ipp._tcp.local.",
		"_printer._tcp.local.",
		"_http._tcp.local.",
		"_smb._tcp.local.",
		"_ssh._tcp.local.",
		"_hap._tcp.local.",
	}

	sendPTR := func(q string) {
		m := new(dns.Msg)
		m.Question = []dns.Question{{
			Name:   dns.Fqdn(q),
			Qtype:  dns.TypePTR,
			Qclass: dns.ClassINET | 0x8000, // QU bit: request unicast reply
		}}
		m.RecursionDesired = false
		if raw, err := m.Pack(); err == nil {
			conn.WriteToUDP(raw, mcastAddr)
		}
	}

	for _, qt := range queryTypes {
		sendPTR(qt)
	}

	deviceByIP := make(map[string]*MDNSResult)
	hostToIP := make(map[string]string)
	txtByInstance := make(map[string]map[string]string)
	srvByInstance := make(map[string]*dns.SRV)
	queriedSvcTypes := make(map[string]bool)
	for _, qt := range queryTypes {
		queriedSvcTypes[strings.ToLower(qt)] = true
	}

	deadline := time.Now().Add(time.Duration(timeoutMs) * time.Millisecond)
	conn.SetReadDeadline(deadline)
	buf := make([]byte, 8192)

	for {
		n, remote, err := conn.ReadFromUDP(buf)
		if err != nil {
			break
		}
		var msg dns.Msg
		if err := msg.Unpack(buf[:n]); err != nil {
			continue
		}
		remoteIP := ""
		if remote != nil && remote.IP != nil {
			remoteIP = remote.IP.String()
		}

		allRRs := make([]dns.RR, 0, len(msg.Answer)+len(msg.Extra))
		allRRs = append(allRRs, msg.Answer...)
		allRRs = append(allRRs, msg.Extra...)

		for _, rr := range allRRs {
			switch v := rr.(type) {
			case *dns.A:
				host := strings.TrimSuffix(v.Hdr.Name, ".")
				ipStr := v.A.String()
				if host != "" && ipStr != "" {
					hostToIP[strings.ToLower(host)] = ipStr
					if dev, ok := deviceByIP[ipStr]; ok {
						if dev.Hostname == "" {
							dev.Hostname = strings.TrimSuffix(host, ".local")
						}
					} else {
						deviceByIP[ipStr] = &MDNSResult{
							Hostname: strings.TrimSuffix(host, ".local"),
							IP:       ipStr,
						}
					}
				}
			case *dns.SRV:
				inst := v.Hdr.Name
				srvByInstance[inst] = v
				targetHost := strings.TrimSuffix(v.Target, ".")
				if remoteIP != "" && targetHost != "" {
					if _, exists := hostToIP[strings.ToLower(targetHost)]; !exists {
						hostToIP[strings.ToLower(targetHost)] = remoteIP
					}
					if _, ok := deviceByIP[remoteIP]; !ok {
						deviceByIP[remoteIP] = &MDNSResult{
							Hostname: strings.TrimSuffix(targetHost, ".local"),
							IP:       remoteIP,
						}
					}
				}
			case *dns.TXT:
				inst := v.Hdr.Name
				if txtByInstance[inst] == nil {
					txtByInstance[inst] = make(map[string]string)
				}
				for _, t := range v.Txt {
					kv := strings.SplitN(t, "=", 2)
					if len(kv) == 2 {
						txtByInstance[inst][kv[0]] = kv[1]
					}
				}
			case *dns.PTR:
				// Only re-query PTR when discovered from _services._dns-sd._udp.local.
				if strings.EqualFold(v.Hdr.Name, "_services._dns-sd._udp.local.") {
					low := strings.ToLower(v.Ptr)
					if !queriedSvcTypes[low] && strings.HasSuffix(low, ".local.") {
						queriedSvcTypes[low] = true
						sendPTR(v.Ptr)
					}
				}
			}
		}
	}

	for inst, srv := range srvByInstance {
		targetHost := strings.TrimSuffix(srv.Target, ".")
		ipStr := hostToIP[strings.ToLower(targetHost)]
		if ipStr == "" {
			continue
		}
		dev := deviceByIP[ipStr]
		if dev == nil {
			dev = &MDNSResult{Hostname: strings.TrimSuffix(targetHost, ".local"), IP: ipStr}
			deviceByIP[ipStr] = dev
		}
		dev.Services = append(dev.Services, MDNSService{
			Type:     inst,
			Name:     strings.SplitN(inst, ".", 2)[0],
			Port:     int(srv.Port),
			Hostname: strings.TrimSuffix(targetHost, ".local"),
			TXT:      txtByInstance[inst],
		})
	}

	results := make([]MDNSResult, 0, len(deviceByIP))
	for _, r := range deviceByIP {
		results = append(results, *r)
	}
	return results
}
