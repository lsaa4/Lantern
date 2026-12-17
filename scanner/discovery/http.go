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

// Shared transport prevents per-probe socket/goroutine leaks and accepts self-signed LAN certs.
var sharedHTTPTransport = &http.Transport{
	DialContext: (&net.Dialer{
		Timeout:   2 * time.Second,
		KeepAlive: -1,
	}).DialContext,
	TLSClientConfig:       &tls.Config{InsecureSkipVerify: true},
	DisableKeepAlives:     true,
	TLSHandshakeTimeout:   2 * time.Second,
	ResponseHeaderTimeout: 2 * time.Second,
}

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
		fp   *HTTPFingerprint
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

	var merged *HTTPFingerprint
	for i := 0; i < len(ports); i++ {
		r := <-ch
		if r.fp == nil {
			continue
		}
		if merged == nil {
			cp := *r.fp
			merged = &cp
			continue
		}
		if merged.Title == "" && r.fp.Title != "" {
			merged.Title = r.fp.Title
		}
		if merged.Server == "" && r.fp.Server != "" {
			merged.Server = r.fp.Server
		}
		if merged.Type == "" && r.fp.Type != "" {
			merged.Type = r.fp.Type
		}
		if merged.Model == "" && r.fp.Model != "" {
			merged.Model = r.fp.Model
		}
		if merged.TLS_CN == "" && r.fp.TLS_CN != "" {
			merged.TLS_CN = r.fp.TLS_CN
		}
		if merged.FaviconHash == "" && r.fp.FaviconHash != "" {
			merged.FaviconHash = r.fp.FaviconHash
		}
	}
	return merged
}

func probeHTTPPort(ip string, port int, timeoutMs int) *HTTPFingerprint {
	timeout := time.Duration(timeoutMs) * time.Millisecond
	isTLS := port == 443 || port == 8443
	if isTLS {
		if fp := probeHTTPS(ip, port, timeout); fp != nil {
			return fp
		}
		return probeHTTPPlain(ip, port, timeout, false)
	}
	return probeHTTPPlain(ip, port, timeout, true)
}

func newHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: sharedHTTPTransport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func probeHTTPPlain(ip string, port int, timeout time.Duration, fallbackHTTPS bool) *HTTPFingerprint {
	client := newHTTPClient(timeout)
	url := fmt.Sprintf("http://%s/", net.JoinHostPort(ip, fmt.Sprint(port)))
	resp, err := client.Get(url)
	if err != nil {
		if fallbackHTTPS {
			return probeHTTPS(ip, port, timeout)
		}
		return nil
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

func probeHTTPS(ip string, port int, timeout time.Duration) *HTTPFingerprint {
	client := newHTTPClient(timeout)
	url := fmt.Sprintf("https://%s/", net.JoinHostPort(ip, fmt.Sprint(port)))
	resp, err := client.Get(url)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()

	fp := &HTTPFingerprint{}
	if resp.TLS != nil && len(resp.TLS.PeerCertificates) > 0 {
		cert := resp.TLS.PeerCertificates[0]
		fp.TLS_CN = cert.Subject.CommonName
		for _, name := range cert.DNSNames {
			if name != "" && name != fp.TLS_CN {
				fp.TLS_CN = name
				break
			}
		}
	}

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	text := string(body)

	if srv := resp.Header.Get("Server"); srv != "" {
		fp.Server = srv
	}
	if m := httpTitleRe.FindStringSubmatch(text); m != nil {
		fp.Title = strings.TrimSpace(m[1])
	}
	fp.Type = detectHTTPType(text, resp.Header)
	return fp
}

func detectHTTPType(body string, headers http.Header) string {
	lower := strings.ToLower(body)
	server := ""
	if headers != nil {
		server = strings.ToLower(headers.Get("Server"))
	}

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
	for _, p := range paths {
		body, server := httpGet(ip, port, p, timeout)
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
	client := newHTTPClient(timeout)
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
