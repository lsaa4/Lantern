package discovery

import (
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"sync"
)

var ttlRe = regexp.MustCompile(`[Tt][Tt][Ll][= ](\d+)`)
var hlimRe = regexp.MustCompile(`[Hh][Ll][Ii][Mm][= ](\d+)`)
var timeRe = regexp.MustCompile(`[Tt]ime[=<]\s*(\d+)`)

type ICMPResult struct {
	IP        string
	Reachable bool
	TTL       int
	LatencyMs int
}

func pingOne(ip string, timeoutMs int) ICMPResult {
	cmd := exec.Command("ping", "-n", "1", "-w", fmt.Sprint(timeoutMs), ip)
	out, err := cmd.Output()
	output := string(out)

	result := ICMPResult{IP: ip, Reachable: false}
	_ = err

	m := ttlRe.FindStringSubmatch(output)
	if m != nil {
		result.Reachable = true
		fmt.Sscanf(m[1], "%d", &result.TTL)
	} else {
		m = hlimRe.FindStringSubmatch(output)
		if m != nil {
			result.Reachable = true
			fmt.Sscanf(m[1], "%d", &result.TTL)
		}
	}

	if strings.Contains(output, "Reply from") || strings.Contains(output, "回复") {
		result.Reachable = true
	}

	if result.Reachable {
		m2 := timeRe.FindStringSubmatch(output)
		if m2 != nil {
			fmt.Sscanf(m2[1], "%d", &result.LatencyMs)
		}
	}

	return result
}

func SweepICMPAll(targets []string, concurrency int, timeoutMs int) []ICMPResult {
	if len(targets) == 0 {
		return nil
	}
	if concurrency < 1 {
		concurrency = 1
	}

	results := make([]ICMPResult, len(targets))
	var wg sync.WaitGroup
	sem := make(chan struct{}, concurrency)

	for i, ip := range targets {
		wg.Add(1)
		sem <- struct{}{}
		go func(idx int, ip string) {
			defer wg.Done()
			defer func() { <-sem }()
			results[idx] = pingOne(ip, timeoutMs)
		}(i, ip)
	}

	wg.Wait()
	return results
}
