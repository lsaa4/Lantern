package discovery

import (
	"fmt"
	"net"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
)

type ARPEntry struct {
	IP  string
	MAC string
}

var (
	arpLineRe = regexp.MustCompile(`(?i)\(?(\d{1,3}(?:\.\d{1,3}){3})\)?\s+(?:at\s+)?([0-9a-f]{1,2}[:-](?:[0-9a-f]{1,2}[:-]){4}[0-9a-f]{1,2})`)
	macTokenRe = regexp.MustCompile(`(?i)^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$`)
)

func ResolveMAC(ip string) (string, error) {
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return "", fmt.Errorf("invalid IP")
	}
	return sendARP(parsed)
}

func IPsInSubnet(subnet *net.IPNet) []net.IP {
	ip := subnet.IP.To4()
	mask := subnet.Mask
	if ip == nil || mask == nil || len(mask) != 4 {
		return nil
	}

	ones, bits := mask.Size()
	if bits != 32 || ones < 20 {
		// Reject subnets larger than /20 (4094 hosts) to prevent scan storms/OOM
		return nil
	}

	ipU32 := uint32(ip[0])<<24 | uint32(ip[1])<<16 | uint32(ip[2])<<8 | uint32(ip[3])
	mU32 := uint32(mask[0])<<24 | uint32(mask[1])<<16 | uint32(mask[2])<<8 | uint32(mask[3])
	network := uint64(ipU32 & mU32)
	broadcast := uint64((ipU32 & mU32) | ^mU32)

	if ones == 32 {
		return []net.IP{net.IPv4(ip[0], ip[1], ip[2], ip[3])}
	}
	if ones == 31 {
		return []net.IP{
			net.IPv4(byte(network>>24), byte(network>>16), byte(network>>8), byte(network)),
			net.IPv4(byte(broadcast>>24), byte(broadcast>>16), byte(broadcast>>8), byte(broadcast)),
		}
	}

	ips := make([]net.IP, 0, broadcast-network-1)
	for i := network + 1; i < broadcast; i++ {
		ips = append(ips, net.IPv4(
			byte(i>>24), byte(i>>16), byte(i>>8), byte(i),
		))
	}
	return ips
}

func ParseARPCache() []ARPEntry {
	cmd := exec.Command("arp", "-a")
	out, err := cmd.Output()
	if err != nil {
		return nil
	}

	var results []ARPEntry
	seen := make(map[string]bool)
	lines := strings.Split(string(out), "\n")
	for _, line := range lines {
		m := arpLineRe.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		ipStr := m[1]
		parsedIP := net.ParseIP(ipStr)
		if parsedIP == nil || parsedIP.To4() == nil {
			continue
		}
		ip4 := parsedIP.To4()
		if ip4[0] >= 224 || ip4[0] == 0 || ip4[0] == 127 {
			continue
		}

		macStr := normalizeMAC(m[2])
		if macStr == "" || isBadMAC(macStr) || seen[ipStr] {
			continue
		}

		seen[ipStr] = true
		results = append(results, ARPEntry{IP: ipStr, MAC: macStr})
	}
	return results
}

func normalizeMAC(raw string) string {
	raw = strings.TrimSpace(raw)
	raw = strings.ReplaceAll(raw, "-", ":")
	parts := strings.Split(raw, ":")
	if len(parts) != 6 {
		return ""
	}
	for i, p := range parts {
		if len(p) == 1 {
			parts[i] = "0" + p
		}
	}
	joined := strings.ToLower(strings.Join(parts, ":"))
	if _, err := net.ParseMAC(joined); err != nil {
		return ""
	}
	return joined
}

func isBadMAC(mac string) bool {
	hw, err := net.ParseMAC(mac)
	if err != nil || len(hw) < 6 {
		return true
	}
	if mac == "00:00:00:00:00:00" || mac == "ff:ff:ff:ff:ff:ff" {
		return true
	}
	// Reject multicast MACs (LSB of first octet = 1)
	return hw[0]&1 == 1
}

func PrewarmARP(ips []string) {
	if len(ips) == 0 {
		return
	}
	var wg sync.WaitGroup
	sem := make(chan struct{}, 200)
	for _, ip := range ips {
		wg.Add(1)
		sem <- struct{}{}
		go func(ip string) {
			defer wg.Done()
			defer func() { <-sem }()
			addr := net.JoinHostPort(ip, "9")
			conn, err := net.DialTimeout("udp", addr, 100*time.Millisecond)
			if err != nil {
				return
			}
			conn.Write([]byte{0})
			conn.Close()
		}(ip)
	}
	wg.Wait()
	time.Sleep(300 * time.Millisecond)
}

func ParseIPv6Neighbors() []ARPEntry {
	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		cmd = exec.Command("netsh", "interface", "ipv6", "show", "neighbors")
	} else {
		cmd = exec.Command("ip", "-6", "neigh")
	}
	out, err := cmd.Output()
	if err != nil {
		return nil
	}

	var results []ARPEntry
	seen := make(map[string]bool)
	lines := strings.Split(string(out), "\n")
	for _, line := range lines {
		raw := strings.TrimSpace(line)
		if raw == "" {
			continue
		}
		parts := strings.Fields(raw)
		if len(parts) < 2 {
			continue
		}
		var ipStr, macStr string
		for i, p := range parts {
			if macStr == "" && i > 0 && macTokenRe.MatchString(p) {
				candidate := normalizeMAC(p)
				if candidate != "" && !isBadMAC(candidate) {
					macStr = candidate
				}
				continue
			}
			if ipStr == "" && strings.Contains(p, ":") && !macTokenRe.MatchString(p) {
				clean := strings.SplitN(p, "%", 2)[0]
				parsed := net.ParseIP(clean)
				if parsed != nil && parsed.To4() == nil && !parsed.IsMulticast() && !parsed.IsLoopback() {
					ipStr = strings.ToLower(clean)
				}
			}
		}
		if ipStr != "" && macStr != "" && !seen[ipStr] {
			seen[ipStr] = true
			results = append(results, ARPEntry{IP: ipStr, MAC: macStr})
		}
	}
	return results
}
