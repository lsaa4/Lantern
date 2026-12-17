package discovery

import (
	"fmt"
	"net"
	"strings"
	"sync"
	"time"
)

var CommonPorts = []PortDef{
	{21, "FTP"},
	{22, "SSH"},
	{23, "Telnet"},
	{25, "SMTP"},
	{53, "DNS"},
	{80, "HTTP"},
	{110, "POP3"},
	{135, "RPC"},
	{139, "NetBIOS"},
	{143, "IMAP"},
	{389, "LDAP"},
	{443, "HTTPS"},
	{445, "SMB"},
	{548, "AFP"},
	{554, "RTSP"},
	{631, "IPP"},
	{993, "IMAPS"},
	{995, "POP3S"},
	{1723, "PPTP"},
	{1883, "MQTT"},
	{2375, "Docker"},
	{2376, "Docker-TLS"},
	{3306, "MySQL"},
	{3389, "RDP"},
	{5000, "UPnP"},
	{5060, "SIP"},
	{5432, "PostgreSQL"},
	{5672, "AMQP"},
	{5900, "VNC"},
	{6379, "Redis"},
	{6800, "Aria2-RPC"},
	{6881, "BitTorrent"},
	{7080, "HTTP-Alt3"},
	{7878, "Radarr"},
	{8080, "HTTP-Alt"},
	{8443, "HTTPS-Alt"},
	{8883, "MQTTS"},
	{8888, "HTTP-Alt2"},
	{8989, "Sonarr"},
	{9090, "Prometheus"},
	{9091, "Transmission"},
	{9100, "Printer"},
	{9981, "Tvheadend"},
	{10250, "Kubernetes"},
	{11211, "Memcached"},
	{15672, "RabbitMQ"},
	{25565, "Minecraft"},
	{27015, "Steam"},
	{27017, "MongoDB"},
	{32400, "Plex"},
}

var bannerPorts = map[int]bool{21: true, 22: true, 25: true, 110: true, 143: true}
// Only send plaintext HTTP HEAD on non-TLS ports; sending plaintext to 443/8443 hangs until timeout.
var httpPorts = map[int]bool{80: true, 8080: true, 8888: true}

type PortDef struct {
	Port    int
	Service string
}

type PortResult struct {
	Port     int    `json:"port"`
	Service  string `json:"service"`
	Protocol string `json:"protocol"`
	Banner   string `json:"banner,omitempty"`
}

func ScanPorts(ip string, ports []PortDef, concurrency int, timeout time.Duration) []PortResult {
	if len(ports) == 0 {
		return nil
	}
	if concurrency < 1 {
		concurrency = 1
	}

	results := make([]PortResult, 0)
	var mu sync.Mutex
	sem := make(chan struct{}, concurrency)
	var wg sync.WaitGroup

	for _, pd := range ports {
		wg.Add(1)
		sem <- struct{}{}
		go func(pd PortDef) {
			defer wg.Done()
			defer func() { <-sem }()

			open, banner := probePort(ip, pd.Port, timeout)
			if !open {
				return
			}

			mu.Lock()
			results = append(results, PortResult{
				Port:     pd.Port,
				Service:  pd.Service,
				Protocol: "tcp",
				Banner:   banner,
			})
			mu.Unlock()
		}(pd)
	}

	wg.Wait()
	return results
}

func probePort(ip string, port int, timeout time.Duration) (bool, string) {
	addr := net.JoinHostPort(ip, fmt.Sprint(port))
	conn, err := net.DialTimeout("tcp", addr, timeout)
	if err != nil {
		return false, ""
	}
	defer conn.Close()

	banner := grabBanner(conn, port, timeout)
	return true, banner
}

func grabBanner(conn net.Conn, port int, timeout time.Duration) string {
	conn.SetReadDeadline(time.Now().Add(timeout))

	if bannerPorts[port] {
		buf := make([]byte, 256)
		n, err := conn.Read(buf)
		if err == nil && n > 0 {
			text := strings.TrimSpace(string(buf[:n]))
			text = strings.ReplaceAll(text, "\r\n", " ")
			text = strings.ReplaceAll(text, "\n", " ")
			if len(text) > 120 {
				text = text[:120]
			}
			return text
		}
		return ""
	}

	if httpPorts[port] {
		conn.SetWriteDeadline(time.Now().Add(timeout))
		fmt.Fprintf(conn, "HEAD / HTTP/1.0\r\nHost: localhost\r\n\r\n")
		conn.SetReadDeadline(time.Now().Add(timeout))
		buf := make([]byte, 1024)
		n, err := conn.Read(buf)
		if err == nil && n > 0 {
			text := string(buf[:n])
			for _, line := range strings.Split(text, "\r\n") {
				if strings.HasPrefix(strings.ToLower(line), "server:") {
					s := strings.TrimSpace(line[7:])
					if len(s) > 100 {
						s = s[:100]
					}
					return s
				}
			}
			return ""
		}
		return ""
	}

	return ""
}
