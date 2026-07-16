package discovery

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
)

var ssdpLocationRe = regexp.MustCompile(`(?i)LOCATION:\s*(.+)`)

var ssdpPatterns = []struct {
	re     *regexp.Regexp
	target func(*SSDPDevice) *string
}{
	{regexp.MustCompile(`(?i)<friendlyName>([^<]+)</friendlyName>`), func(d *SSDPDevice) *string { return &d.FriendlyName }},
	{regexp.MustCompile(`(?i)<manufacturer>([^<]+)</manufacturer>`), func(d *SSDPDevice) *string { return &d.Manufacturer }},
	{regexp.MustCompile(`(?i)<modelName>([^<]+)</modelName>`), func(d *SSDPDevice) *string { return &d.ModelName }},
	{regexp.MustCompile(`(?i)<modelNumber>([^<]+)</modelNumber>`), func(d *SSDPDevice) *string { return &d.ModelNumber }},
	{regexp.MustCompile(`(?i)<serialNumber>([^<]+)</serialNumber>`), func(d *SSDPDevice) *string { return &d.SerialNumber }},
	{regexp.MustCompile(`(?i)<deviceType>([^<]+)</deviceType>`), func(d *SSDPDevice) *string { return &d.DeviceType }},
	{regexp.MustCompile(`(?i)<firmwareVersion>([^<]+)</firmwareVersion>`), func(d *SSDPDevice) *string { return &d.FirmwareVer }},
}

type SSDPDevice struct {
	IP           string
	FriendlyName string
	Manufacturer string
	ModelName    string
	ModelNumber  string
	SerialNumber string
	DeviceType   string
	FirmwareVer  string
}

func QuerySSDP(timeoutMs int) []SSDPDevice {
	addr, err := net.ResolveUDPAddr("udp", "239.255.255.250:1900")
	if err != nil {
		return nil
	}

	conn, err := net.ListenMulticastUDP("udp", nil, addr)
	if err != nil {
		return nil
	}
	defer conn.Close()

	conn.SetReadDeadline(time.Now().Add(time.Duration(timeoutMs) * time.Millisecond))

	stList := []string{
		"ssdp:all",
		"upnp:rootdevice",
		"urn:schemas-upnp-org:device:MediaRenderer:1",
		"urn:schemas-upnp-org:device:MediaServer:1",
		"urn:schemas-upnp-org:device:InternetGatewayDevice:1",
	}

	for _, st := range stList {
		msg := fmt.Sprintf(
			"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: %s\r\n\r\n",
			st,
		)
		dest, _ := net.ResolveUDPAddr("udp", "239.255.255.250:1900")
		conn.WriteToUDP([]byte(msg), dest)
	}

	locationMap := make(map[string]string)
	buf := make([]byte, 4096)

	for {
		n, remote, err := conn.ReadFromUDP(buf)
		if err != nil {
			break
		}

		text := string(buf[:n])
		lcMatch := ssdpLocationRe.FindStringSubmatch(text)
		if lcMatch != nil {
			url := strings.TrimSpace(lcMatch[1])
			if _, ok := locationMap[url]; !ok {
				locationMap[url] = remote.IP.String()
			}
		}
	}

	type result struct {
		ip   string
		dev  *SSDPDevice
	}

	ch := make(chan result, len(locationMap))
	sem := make(chan struct{}, 20)

	for url, ip := range locationMap {
		go func(url, ip string) {
			defer func() {
				if r := recover(); r != nil {
					ch <- result{ip, nil}
				}
			}()
			sem <- struct{}{}
			defer func() { <-sem }()

			dev := fetchSSDPDescription(url)
			if dev != nil {
				dev.IP = ip
				ch <- result{ip, dev}
			} else {
				ch <- result{ip, nil}
			}
		}(url, ip)
	}

	var devices []SSDPDevice
	for i := 0; i < len(locationMap); i++ {
		r := <-ch
		if r.dev != nil {
			devices = append(devices, *r.dev)
		}
	}

	return devices
}

func fetchSSDPDescription(url string) *SSDPDevice {
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 65536))
	if err != nil {
		return nil
	}

	text := string(body)
	d := &SSDPDevice{}

	for _, p := range ssdpPatterns {
		m := p.re.FindStringSubmatch(text)
		if m != nil {
			*p.target(d) = strings.TrimSpace(m[1])
		}
	}

	found := false
	for _, p := range ssdpPatterns {
		if *p.target(d) != "" {
			found = true
			break
		}
	}

	if !found {
		return nil
	}

	return d
}
