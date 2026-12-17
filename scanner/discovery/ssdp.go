package discovery

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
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
	dest, err := net.ResolveUDPAddr("udp4", "239.255.255.250:1900")
	if err != nil {
		return nil
	}

	// Use an ephemeral unicast UDP socket so UPnP devices' unicast M-SEARCH replies
	// are received cleanly on both Windows and Linux without conflicting on port 1900.
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero, Port: 0})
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

	for locURL, ip := range locationMap {
		go func(locURL, ip string) {
			defer func() {
				if r := recover(); r != nil {
					ch <- result{ip, nil}
				}
			}()
			sem <- struct{}{}
			defer func() { <-sem }()

			dev := fetchSSDPDescription(locURL, ip)
			if dev != nil {
				dev.IP = ip
				ch <- result{ip, dev}
			} else {
				ch <- result{ip, nil}
			}
		}(locURL, ip)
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

func fetchSSDPDescription(rawURL string, expectedIP string) *SSDPDevice {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil
	}
	// SSRF defense: LOCATION host must match the UDP responder's IP
	if expectedIP != "" && u.Hostname() != expectedIP {
		return nil
	}
	client := &http.Client{
		Timeout:   2 * time.Second,
		Transport: sharedHTTPTransport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Get(rawURL)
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
