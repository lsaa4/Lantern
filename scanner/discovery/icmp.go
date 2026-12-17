package discovery

import (
	"fmt"
	"os/exec"
	"regexp"
	"runtime"
	"sync"
)

var (
	ttlRe  = regexp.MustCompile(`(?i)TTL[= ](\d+)`)
	hlimRe = regexp.MustCompile(`(?i)hlim[= ](\d+)`)
	timeRe = regexp.MustCompile(`(?i)(?:time|时间)[=< ](\d+)`)
)

type ICMPResult struct {
	IP        string
	Reachable bool
	TTL       int
	LatencyMs int
}

func pingOne(ip string, timeoutMs int) ICMPResult {
	var args []string
	switch runtime.GOOS {
	case "windows":
		args = []string{"-n", "1", "-w", fmt.Sprint(timeoutMs), ip}
	case "darwin":
		args = []string{"-c", "1", "-W", fmt.Sprint(timeoutMs), ip}
	default:
		sec := (timeoutMs + 999) / 1000
		if sec < 1 {
			sec = 1
		}
		args = []string{"-c", "1", "-W", fmt.Sprint(sec), ip}
	}

	cmd := exec.Command("ping", args...)
	out, _ := cmd.Output()
	output := string(out)

	result := ICMPResult{IP: ip, Reachable: false}

	// Only mark reachable when an actual TTL/hlim echo reply is present;
	// Windows outputs "Reply from <local>: Destination host unreachable." (no TTL) for dead local IPs.
	if m := ttlRe.FindStringSubmatch(output); m != nil {
		result.Reachable = true
		fmt.Sscanf(m[1], "%d", &result.TTL)
	} else if m := hlimRe.FindStringSubmatch(output); m != nil {
		result.Reachable = true
		fmt.Sscanf(m[1], "%d", &result.TTL)
	}

	if result.Reachable {
		if m2 := timeRe.FindStringSubmatch(output); m2 != nil {
			fmt.Sscanf(m2[1], "%d", &result.LatencyMs)
		}
	}

	return result
}

func SweepICMPAll(ips []string, concurrency int, timeoutMs int) []ICMPResult {
	if concurrency < 1 {
		concurrency = 1
	}
	results := make([]ICMPResult, len(ips))
	var wg sync.WaitGroup
	sem := make(chan struct{}, concurrency)

	for i, ip := range ips {
		wg.Add(1)
		sem <- struct{}{}
		go func(idx int, target string) {
			defer wg.Done()
			defer func() { <-sem }()
			results[idx] = pingOne(target, timeoutMs)
		}(i, ip)
	}

	wg.Wait()
	return results
}
