package oui

import (
	_ "embed"
	"fmt"
	"strings"
	"sync"
)

//go:embed oui.tsv
var ouiData string

var (
	once    sync.Once
	ouiMap  map[string]string
)

func initDB() {
	ouiMap = make(map[string]string, 20000)
	lines := strings.Split(ouiData, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		parts := strings.SplitN(line, "\t", 2)
		if len(parts) != 2 {
			continue
		}
		vendor := strings.TrimSpace(parts[1])
		ouiMap[parts[0]] = vendor
	}
}

func Lookup(mac string) string {
	once.Do(initDB)

	mac = strings.ReplaceAll(mac, ":", "")
	mac = strings.ReplaceAll(mac, "-", "")
	mac = strings.ReplaceAll(mac, ".", "")
	mac = strings.ToUpper(mac)

	if len(mac) < 6 {
		return ""
	}

	if IsRandom(mac) {
		return ""
	}

	prefix := mac[:6]
	if vendor, ok := ouiMap[prefix]; ok {
		return vendor
	}
	return ""
}

func IsRandom(mac string) bool {
	mac = strings.ReplaceAll(mac, ":", "")
	mac = strings.ReplaceAll(mac, "-", "")
	mac = strings.ReplaceAll(mac, ".", "")
	mac = strings.ToUpper(mac)
	if len(mac) < 2 {
		return false
	}
	var first int
	fmt.Sscanf(mac[:2], "%X", &first)
	return first&2 != 0
}
