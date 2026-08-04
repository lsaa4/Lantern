package discovery

import (
	"encoding/binary"
	"fmt"
	"net"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	iphlpapi    = windows.NewLazySystemDLL("iphlpapi.dll")
	procSendARP = iphlpapi.NewProc("SendARP")
)

type ARPEntry struct {
	IP  string
	MAC string
}

func sendARP(ip net.IP) (string, error) {
	ip4 := ip.To4()
	if ip4 == nil {
		return "", fmt.Errorf("not IPv4")
	}
	destIP := binary.BigEndian.Uint32(ip4)

	var macAddr [6]byte
	macLen := uint32(6)

	ret, _, _ := procSendARP.Call(
		uintptr(destIP),
		0,
		uintptr(unsafe.Pointer(&macAddr[0])),
		uintptr(unsafe.Pointer(&macLen)),
	)

	if ret != 0 {
		return "", syscall.Errno(ret)
	}

	return fmt.Sprintf("%02X:%02X:%02X:%02X:%02X:%02X",
		macAddr[0], macAddr[1], macAddr[2],
		macAddr[3], macAddr[4], macAddr[5]), nil
}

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
	if ip == nil || mask == nil {
		return nil
	}

	ones, bits := mask.Size()
	if bits != 32 || ones < 16 {
		// 拒绝 /16 以下的大网段（/8、/12 等），防内存耗尽 / 扫描风暴
		return nil
	}
	const maxHosts = 4094
	if (1 << (bits - ones)) - 2 > maxHosts {
		return nil
	}

	start := uint32(ip[0])<<24 | uint32(ip[1])<<16 | uint32(ip[2])<<8 | uint32(ip[3])
	m := uint32(mask[0])<<24 | uint32(mask[1])<<16 | uint32(mask[2])<<8 | uint32(mask[3])
	broadcast := start | ^m

	var ips []net.IP
	for i := start + 1; i < broadcast; i++ {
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
	lines := strings.Split(string(out), "\n")
	for _, line := range lines {
		parts := strings.Fields(line)
		if len(parts) < 3 {
			continue
		}
		ipStr := parts[0]
		macStr := parts[1]
		if !strings.Contains(ipStr, ".") {
			continue
		}

		macStr = normalizeMAC(macStr)
		if macStr == "" {
			continue
		}
		if isBadMAC(macStr) {
			continue
		}

		octets := strings.Split(ipStr, ".")
		if len(octets) != 4 {
			continue
		}
		var first int
		fmt.Sscanf(octets[0], "%d", &first)
		if first >= 224 {
			continue
		}

		results = append(results, ARPEntry{IP: ipStr, MAC: macStr})
	}
	return results
}

func normalizeMAC(raw string) string {
	raw = strings.TrimSpace(raw)
	raw = strings.ReplaceAll(raw, "-", ":")
	raw = strings.ToLower(raw)
	return raw
}

func isBadMAC(mac string) bool {
	if mac == "" || mac == "00:00:00:00:00:00" {
		return true
	}
	if mac == "ff:ff:ff:ff:ff:ff" {
		return true
	}
	first := 0
	fmt.Sscanf(mac, "%x", &first)
	return first&1 == 1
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
	if strings.Contains(runtime.GOOS, "windows") {
		cmd = exec.Command("netsh", "interface", "ipv6", "show", "neighbors")
	} else {
		cmd = exec.Command("ip", "-6", "neigh")
	}
	out, err := cmd.Output()
	if err != nil {
		return nil
	}

	var results []ARPEntry
	lines := strings.Split(string(out), "\n")
	for _, line := range lines {
		raw := strings.TrimSpace(line)
		if raw == "" {
			continue
		}
		// Windows: "ff02::1         xx-xx-xx-xx-xx-xx  Reachable"
		// Linux:   "fe80::1 dev eth0 lladdr xx:xx:xx:xx:xx:xx REACHABLE"
		parts := strings.Fields(raw)
		if len(parts) < 2 {
			continue
		}
		var ipStr, macStr string
		for i, p := range parts {
			if strings.Contains(p, ":") && !strings.Contains(p, "-") {
				if net.ParseIP(p) != nil {
					ipStr = p
				}
			}
			if i > 0 && strings.Contains(p, "-") && len(p) >= 11 {
				candidate := strings.ReplaceAll(p, "-", ":")
				candidate = strings.ToLower(candidate)
				if !isBadMAC(candidate) && candidate != "" {
					macStr = candidate
				}
			}
		}
		if ipStr != "" && macStr != "" && !strings.HasPrefix(ipStr, "ff0") {
			results = append(results, ARPEntry{IP: ipStr, MAC: macStr})
		}
	}
	return results
}
