package discovery

import (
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
	typeMap := []string{
		"_services._dns-sd._udp.local.",
		"_device-info._tcp.local.",
		"_airplay._tcp.local.",
		"_googlecast._tcp.local.",
		"_ipp._tcp.local.",
		"_printer._tcp.local.",
		"_http._tcp.local.",
		"_smb._tcp.local.",
		"_ssh._tcp.local.",
		"_ftp._tcp.local.",
		"_daap._tcp.local.",
		"_hap._tcp.local.",
	}

	serviceSet := make(map[string]bool)
	deviceMap := make(map[string]*MDNSResult)

	c := new(dns.Client)
	c.Timeout = time.Duration(timeoutMs) * time.Millisecond

	seen := make(map[string]bool)

	for _, qType := range typeMap {
		services := queryMDNSPTR(c, qType)
		for _, s := range services {
			if !seen[s] {
				seen[s] = true
				serviceSet[s] = true
			}
		}
	}

	for svc := range serviceSet {
		if !strings.HasSuffix(svc, ".local.") && !strings.HasSuffix(svc, ".local") {
			continue
		}
		instances := queryMDNSPTR(c, svc)
		for _, inst := range instances {
			if !strings.HasSuffix(inst, svc) {
				continue
			}
			name := strings.TrimSuffix(inst, "."+svc)
			if name == "" {
				continue
			}

			srvRecords := queryMDNSSRV(c, inst)
			for _, srv := range srvRecords {
				hostname := strings.TrimSuffix(srv.Target, ".")

				txtRecords := queryMDNSTXT(c, inst)

				if _, ok := deviceMap[hostname]; !ok {
					ip := queryMDNSA(c, hostname)
					deviceMap[hostname] = &MDNSResult{
						Hostname: hostname,
						IP:       ip,
					}
				}

				deviceMap[hostname].Services = append(deviceMap[hostname].Services, MDNSService{
					Type:     svc,
					Name:     name,
					Port:     int(srv.Port),
					Hostname: hostname,
					TXT:      txtRecords,
				})
			}
		}
	}

	results := make([]MDNSResult, 0, len(deviceMap))
	for _, r := range deviceMap {
		results = append(results, *r)
	}
	return results
}

func queryMDNSPTR(c *dns.Client, q string) []string {
	m := new(dns.Msg)
	m.SetQuestion(q, dns.TypePTR)
	m.RecursionDesired = false

	r, _, err := c.Exchange(m, "224.0.0.251:5353")
	if err != nil || r == nil || len(r.Answer) == 0 {
		return nil
	}

	var results []string
	for _, a := range r.Answer {
		if ptr, ok := a.(*dns.PTR); ok {
			results = append(results, ptr.Ptr)
		}
	}
	return results
}

func queryMDNSSRV(c *dns.Client, q string) []*dns.SRV {
	m := new(dns.Msg)
	m.SetQuestion(q, dns.TypeSRV)
	m.RecursionDesired = false

	r, _, err := c.Exchange(m, "224.0.0.251:5353")
	if err != nil || r == nil || len(r.Answer) == 0 {
		return nil
	}

	var results []*dns.SRV
	for _, a := range r.Answer {
		if srv, ok := a.(*dns.SRV); ok {
			results = append(results, srv)
		}
	}
	return results
}

func queryMDNSTXT(c *dns.Client, q string) map[string]string {
	m := new(dns.Msg)
	m.SetQuestion(q, dns.TypeTXT)
	m.RecursionDesired = false

	r, _, err := c.Exchange(m, "224.0.0.251:5353")
	if err != nil || r == nil || len(r.Answer) == 0 {
		return nil
	}

	result := make(map[string]string)
	for _, a := range r.Answer {
		if txt, ok := a.(*dns.TXT); ok {
			for _, t := range txt.Txt {
				kv := strings.SplitN(t, "=", 2)
				if len(kv) == 2 {
					result[kv[0]] = kv[1]
				} else {
					result["_"] = t
				}
			}
		}
	}
	return result
}

func queryMDNSA(c *dns.Client, hostname string) string {
	if !strings.HasSuffix(hostname, ".") {
		hostname += "."
	}

	m := new(dns.Msg)
	m.SetQuestion(hostname, dns.TypeA)
	m.RecursionDesired = false

	r, _, err := c.Exchange(m, "224.0.0.251:5353")
	if err != nil || r == nil || len(r.Answer) == 0 {
		return ""
	}

	for _, a := range r.Answer {
		if aRec, ok := a.(*dns.A); ok {
			return aRec.A.String()
		}
	}
	return ""
}
