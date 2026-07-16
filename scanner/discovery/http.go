package discovery

import (
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
)

var httpTitleRe = regexp.MustCompile(`(?i)<title[^>]*>([^<]+)</title>`)

type HTTPFingerprint struct {
	Title       string
	Server      string
	Type        string
	Model       string
	TLS_CN      string
	FaviconHash string
}

func ProbeHTTP(ip string, timeoutMs int) *HTTPFingerprint {
	ports := []int{80, 443, 8080, 8443}
	type result struct {
		fp  *HTTPFingerprint
		port int
	}

	ch := make(chan result, len(ports))
	for _, port := range ports {
		go func(p int) {
			fp := probeHTTPPort(ip, p, timeoutMs)
			if fp != nil {
				probeExtraPaths(ip, p, timeoutMs, fp)
				probeFavicon(ip, p, timeoutMs, fp)
			}
			ch <- result{fp, p}
		}(port)
	}

	var best *HTTPFingerprint
	for i := 0; i < len(ports); i++ {
		r := <-ch
		if r.fp != nil {
			if best == nil || (r.fp.Server != "" && best.Server == "") {
				best = r.fp
			}
		}
	}
	return best
}

func probeHTTPPort(ip string, port int, timeoutMs int) *HTTPFingerprint {
	timeout := time.Duration(timeoutMs) * time.Millisecond
	isTLS := port == 443 || port == 8443
	if isTLS {
		if fp := probeHTTPS(net.JoinHostPort(ip, fmt.Sprint(port)), timeout); fp != nil {
			return fp
		}
	}
	return probeHTTPPlain(ip, port, timeout)
}

func probeHTTPPlain(ip string, port int, timeout time.Duration) *HTTPFingerprint {
	client := &http.Client{
		Timeout: timeout,
		Transport: &http.Transport{
			Dial: func(network, addr string) (net.Conn, error) {
				return net.DialTimeout(network, addr, timeout)
			},
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	url := fmt.Sprintf("http://%s/", net.JoinHostPort(ip, fmt.Sprint(port)))
	resp, err := client.Get(url)
	if err != nil {
		return probeHTTPS(net.JoinHostPort(ip, fmt.Sprint(port)), timeout)
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	text := string(body)

	fp := &HTTPFingerprint{}

	if srv := resp.Header.Get("Server"); srv != "" {
		fp.Server = srv
	}

	if m := httpTitleRe.FindStringSubmatch(text); m != nil {
		fp.Title = strings.TrimSpace(m[1])
	}

	fp.Type = detectHTTPType(text, resp.Header)

	return fp
}

func probeHTTPS(addr string, timeout time.Duration) *HTTPFingerprint {
	dialer := &net.Dialer{Timeout: timeout}
	conn, err := tls.DialWithDialer(dialer, "tcp", addr, &tls.Config{
		InsecureSkipVerify: true,
	})
	if err != nil {
		return nil
	}
	defer conn.Close()

	conn.SetDeadline(time.Now().Add(timeout))

	fp := &HTTPFingerprint{}

	if len(conn.ConnectionState().PeerCertificates) > 0 {
		cert := conn.ConnectionState().PeerCertificates[0]
		fp.TLS_CN = cert.Subject.CommonName
		for _, name := range cert.DNSNames {
			if name != fp.TLS_CN {
				fp.TLS_CN = name
				break
			}
		}
	}

	fmt.Fprintf(conn, "HEAD / HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n", addr)
	buf := make([]byte, 4096)
	n, err := conn.Read(buf)
	if err != nil && n == 0 {
		return fp
	}

	text := string(buf[:n])
	for _, line := range strings.Split(text, "\r\n") {
		if strings.HasPrefix(strings.ToLower(line), "server:") {
			fp.Server = strings.TrimSpace(line[7:])
		}
	}
	if m := httpTitleRe.FindStringSubmatch(text); m != nil {
		fp.Title = strings.TrimSpace(m[1])
	}

	return fp
}

func detectHTTPType(body string, headers http.Header) string {
	lower := strings.ToLower(body)
	server := strings.ToLower(headers.Get("Server"))

	if strings.Contains(lower, "openwrt") || strings.Contains(lower, "luci") {
		return "OpenWrt"
	}
	if strings.Contains(lower, "asuswrt") || strings.Contains(lower, "asus") {
		return "ASUSWRT"
	}
	if strings.Contains(lower, "padavan") {
		return "Padavan"
	}
	if strings.Contains(server, "ipp") || strings.Contains(lower, "ipp/") {
		return "Printer"
	}
	if strings.Contains(server, "onvif") || strings.Contains(lower, "onvif") {
		return "Camera"
	}
	if strings.Contains(lower, "synology") || strings.Contains(server, "synology") {
		return "Synology"
	}
	if strings.Contains(server, "qnap") || strings.Contains(lower, "qnap") {
		return "QNAP"
	}
	if strings.Contains(lower, "router") || strings.Contains(lower, "gateway") {
		return "Router"
	}
	if strings.Contains(server, "apache") || strings.Contains(server, "nginx") {
		return "WebServer"
	}

	return ""
}

func probeExtraPaths(ip string, port int, timeoutMs int, fp *HTTPFingerprint) {
	paths := []string{"/api", "/info", "/cgi-bin/luci/", "/cgi-bin/status"}
	timeout := time.Duration(timeoutMs) * time.Millisecond
	for _, path := range paths {
		body, server := httpGet(ip, port, path, timeout)
		if body != "" && fp.Title == "" {
			if m := httpTitleRe.FindStringSubmatch(body); m != nil {
				fp.Title = strings.TrimSpace(m[1])
			}
		}
		if server != "" && fp.Server == "" {
			fp.Server = server
		}
		detected := detectHTTPType(body, nil)
		if detected != "" && fp.Type == "" {
			fp.Type = detected
		}
	}
}

func probeFavicon(ip string, port int, timeoutMs int, fp *HTTPFingerprint) {
	timeout := time.Duration(timeoutMs) * time.Millisecond
	body, _ := httpGet(ip, port, "/favicon.ico", timeout)
	if len(body) == 0 {
		return
	}
	h := sha256.Sum256([]byte(body))
	fp.FaviconHash = hex.EncodeToString(h[:])[:16]
}

func httpGet(ip string, port int, path string, timeout time.Duration) (body string, server string) {
	client := &http.Client{
		Timeout: timeout,
		Transport: &http.Transport{
			Dial: func(network, addr string) (net.Conn, error) {
				return net.DialTimeout(network, addr, timeout)
			},
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	isTLS := port == 443 || port == 8443
	scheme := "http"
	if isTLS {
		scheme = "https"
	}
	url := fmt.Sprintf("%s://%s%s", scheme, net.JoinHostPort(ip, fmt.Sprint(port)), path)
	resp, err := client.Get(url)
	if err != nil {
		return "", ""
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 65536))
	body = string(b)
	if s := resp.Header.Get("Server"); s != "" {
		server = s
	}
	return
}
