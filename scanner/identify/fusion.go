package identify

import (
	"runtime"
	"sort"
	"strings"
)

type Signal struct {
	MACVendor  string
	TTL        int
	Ports      []int
	HTTPType   string
	HTTPServer string
	SSDPType   string
	SNMPDescr  string
	SNMPName   string
	Hostname   string
	IsLocal    bool
	IsRandomMAC bool
}

var vendorTypeMap = map[string]string{
	"apple":      "desktop",
	"microsof":   "desktop",
	"microsoft":  "desktop",
	"intel":      "desktop",
	"dell":       "desktop",
	"hewlett":    "desktop",
	"hp":         "desktop",
	"lenovo":     "desktop",
	"acer":       "desktop",
	"msi":        "desktop",
	"giga-byt":   "desktop",
	"gigabyte":   "desktop",
	"asus":       "desktop",
	"razer":      "desktop",
	"amd":        "desktop",
	"nvidia":     "desktop",
	"vmware":     "virtual",
	"virtual":    "virtual",
	"qemu":       "virtual",
	"xiaomi":     "phone",
	"samsung":    "phone",
	"huawei":     "phone",
	"oppo":       "phone",
	"vivo":       "phone",
	"oneplus":    "phone",
	"realme":     "phone",
	"motorola":   "phone",
	"google":     "phone",
	"meizu":      "phone",
	"nothing":    "phone",
	"tp-link":    "router",
	"tplink":     "router",
	"d-link":     "router",
	"netgear":    "router",
	"ubiquiti":   "router",
	"cisco":      "router",
	"h3c":        "router",
	"mikrotik":   "router",
	"fortinet":   "router",
	"zte":        "router",
	"ruijie":     "router",
	"tenda":      "router",
	"mercusys":   "router",
	"aruba":      "router",
	"juniper":    "router",
	"synology":   "nas",
	"qnap":       "nas",
	"terramas":   "nas",
	"terramaster": "nas",
	"asustor":    "nas",
	"westernd":   "nas",
	"wd":         "nas",
	"raspberr":   "server",
	"raspberry":  "server",
	"esp32":      "iot",
	"esp8266":    "iot",
	"espressi":   "iot",
	"tuya":       "iot",
	"shelly":     "iot",
	"sonoff":     "iot",
	"hikvisio":   "camera",
	"hikvision":  "camera",
	"dahua":      "camera",
	"reolink":    "camera",
	"ring":       "camera",
	"brother":    "printer",
	"canon":      "printer",
	"epson":      "printer",
	"xerox":      "printer",
	"sonos":      "smart",
	"roku":       "smart",
	"chromeca":   "smart",
	"chromecast": "smart",
	"amazon":     "smart",
	"lg":         "tv",
	"sony":       "tv",
	"philips":    "tv",
	"sharp":      "tv",
	"hisense":    "tv",
	"tcl":        "tv",
	"skyworth":   "tv",
	"konka":      "tv",
	"changhon":   "tv",
	"changhong":  "tv",
	"panasoni":   "tv",
	"panasonic":  "tv",
	"vizio":      "tv",
	"playstat":   "gaming",
	"playstation": "gaming",
	"nintendo":   "gaming",
	"xbox":       "gaming",
	"aqara":      "iot",
	"yeelight":   "iot",
	"roborock":   "iot",
	"logitech":   "iot",
	"arlo":       "camera",
	"wyze":       "camera",
}

var vendorOSMap = map[string]string{
	"apple":     "macOS",
	"microsof":  "Windows",
	"microsoft": "Windows",
	"intel":     "Windows",
	"dell":      "Windows",
	"hewlett":   "Windows",
	"hp":        "Windows",
	"lenovo":    "Windows",
	"acer":      "Windows",
	"msi":       "Windows",
	"razer":     "Windows",
	"giga-byt":  "Windows",
	"gigabyte":  "Windows",
	"amd":       "Windows",
	"nvidia":    "Windows",
	"xiaomi":    "Android",
	"samsung":   "Android",
	"huawei":    "Android",
	"oppo":      "Android",
	"vivo":      "Android",
	"oneplus":   "Android",
	"realme":    "Android",
	"motorola":  "Android",
	"google":    "Android",
	"meizu":     "Android",
	"nothing":   "Android",
	"vmware":    "Virtual",
	"virtual":   "Virtual",
	"qemu":      "Virtual",
	"synology":  "Linux",
	"qnap":      "Linux",
	"raspberr":  "Linux",
	"raspberry": "Linux",
	"tp-link":   "Embedded",
	"d-link":    "Embedded",
	"netgear":   "Embedded",
	"cisco":     "Embedded",
	"ubiquiti":  "Embedded",
	"mikrotik":  "Embedded",
	"fortinet":  "Embedded",
	"hikvisio":  "Embedded",
	"hikvision": "Embedded",
	"dahua":     "Embedded",
	"reolink":   "Embedded",
	"brother":   "Embedded",
	"canon":     "Embedded",
	"epson":     "Embedded",
	"xerox":     "Embedded",
	"esp32":     "Embedded",
	"esp8266":   "Embedded",
	"espressi":  "Embedded",
	"tuya":      "Embedded",
	"shelly":    "Embedded",
}

// Short keys (<=4 chars) must match as prefix to prevent substring false positives
// (e.g. "Algorith" matching "lg", "SpringTi" matching "ring", "ArlottoC" matching "arlo").
func matchVendorKey(vendorLower, key string) bool {
	if len(key) <= 4 {
		return strings.HasPrefix(vendorLower, key)
	}
	return strings.Contains(vendorLower, key)
}

func Fuse(signal Signal) (deviceType, os string, confidence float64, sources []string) {
	vendorLower := strings.ToLower(signal.MACVendor)
	hostnameLower := strings.ToLower(signal.Hostname)

	dtVotes := make(map[string]float64)
	osVotes := make(map[string]float64)

	// Substring matching: OUI vendor names from IEEE are truncated to 8 chars
	// (e.g. "SamsungE", "Hewlett-", "HuaweiTe"), so exact map lookup fails.
	// Iterate keys sorted by length descending so more specific keys match first.
	if !signal.IsRandomMAC || (vendorLower != "" && vendorLower != "unknown") {
		vendorTypeKeys := sortedKeys(vendorTypeMap)
		for _, key := range vendorTypeKeys {
			if matchVendorKey(vendorLower, key) {
				dtVotes[vendorTypeMap[key]] += 0.4
				break
			}
		}
		vendorOSKeys := sortedKeys(vendorOSMap)
		for _, key := range vendorOSKeys {
			if matchVendorKey(vendorLower, key) {
				osVotes[vendorOSMap[key]] += 0.35
				break
			}
		}
	}

	if signal.TTL > 0 {
		switch {
		case signal.TTL <= 64:
			osVotes["Linux"] += 0.15
			osVotes["macOS"] += 0.05
			osVotes["Android"] += 0.05
		case signal.TTL <= 128:
			osVotes["Windows"] += 0.25
		default:
			// TTL 129+ (e.g. 255 for network equipment) → Embedded
			osVotes["Embedded"] += 0.2
		}
	}

	portSet := make(map[int]bool, len(signal.Ports))
	for _, p := range signal.Ports {
		portSet[p] = true
	}

	if portSet[135] && portSet[445] && portSet[139] {
		osVotes["Windows"] += 0.3
		dtVotes["desktop"] += 0.2
	}
	if portSet[22] {
		osVotes["Linux"] += 0.2
		dtVotes["server"] += 0.1
	}
	if portSet[3389] {
		osVotes["Windows"] += 0.2
		dtVotes["desktop"] += 0.1
	}
	if portSet[80] || portSet[443] {
		dtVotes["router"] += 0.05
		dtVotes["server"] += 0.05
	}
	if portSet[80] && portSet[53] {
		dtVotes["router"] += 0.3
	}
	if portSet[9100] || portSet[631] {
		dtVotes["printer"] += 0.5
	}
	if portSet[554] || portSet[3702] {
		dtVotes["camera"] += 0.2
	}
	if portSet[21] || portSet[25] || portSet[110] || portSet[3306] || portSet[5432] {
		dtVotes["server"] += 0.1
		osVotes["Linux"] += 0.05
	}
	if portSet[548] || portSet[5353] {
		osVotes["macOS"] += 0.1
	}
	if portSet[1723] {
		dtVotes["router"] += 0.1
	}
	if portSet[23] {
		dtVotes["router"] += 0.05
		dtVotes["server"] += 0.05
	}

	if signal.HTTPType != "" {
		ht := strings.ToLower(signal.HTTPType)
		switch ht {
		case "openwrt", "asuswrt", "padavan":
			dtVotes["router"] += 0.5
			osVotes["Embedded"] += 0.3
			osVotes["Linux"] += 0.2
		case "router":
			dtVotes["router"] += 0.5
			osVotes["Embedded"] += 0.2
		case "printer":
			dtVotes["printer"] += 0.5
			osVotes["Embedded"] += 0.2
		case "camera":
			dtVotes["camera"] += 0.5
			osVotes["Embedded"] += 0.2
		case "synology":
			dtVotes["nas"] += 0.5
			osVotes["Linux"] += 0.3
		case "qnap":
			dtVotes["nas"] += 0.5
			osVotes["Linux"] += 0.3
		case "webserver":
			dtVotes["server"] += 0.3
		}
	}

	if signal.SSDPType != "" {
		st := strings.ToLower(signal.SSDPType)
		if strings.Contains(st, "mediarenderer") {
			dtVotes["smart"] += 0.4
		} else if strings.Contains(st, "mediaserver") {
			dtVotes["server"] += 0.3
			dtVotes["nas"] += 0.2
		} else if strings.Contains(st, "internetgateway") {
			dtVotes["router"] += 0.5
		}
	}

	if signal.SNMPDescr != "" {
		sd := strings.ToLower(signal.SNMPDescr)
		// Check specific embedded/NAS/router strings BEFORE generic "linux"
		if strings.Contains(sd, "routeros") || strings.Contains(sd, "mikrotik") {
			osVotes["Embedded"] += 0.35
			dtVotes["router"] += 0.4
		} else if strings.Contains(sd, "openwrt") {
			osVotes["Embedded"] += 0.35
			dtVotes["router"] += 0.4
		} else if strings.Contains(sd, "synology") || strings.Contains(sd, "dsm") {
			osVotes["Linux"] += 0.35
			dtVotes["nas"] += 0.4
		} else if strings.Contains(sd, "qnap") {
			osVotes["Linux"] += 0.35
			dtVotes["nas"] += 0.4
		} else if strings.Contains(sd, "windows") {
			osVotes["Windows"] += 0.3
		} else if strings.Contains(sd, "linux") {
			osVotes["Linux"] += 0.3
		}
	}

	if strings.Contains(hostnameLower, "iphone") {
		osVotes["iOS"] += 0.5
		dtVotes["phone"] += 0.5
	} else if strings.Contains(hostnameLower, "ipad") {
		osVotes["iOS"] += 0.5
		dtVotes["tablet"] += 0.5
	} else if strings.Contains(hostnameLower, "android") || strings.Contains(hostnameLower, "phone") {
		osVotes["Android"] += 0.25
		dtVotes["phone"] += 0.25
	}
	if strings.Contains(hostnameLower, "macbook") || strings.Contains(hostnameLower, "imac") || strings.HasPrefix(hostnameLower, "mac-") || strings.HasSuffix(hostnameLower, "-mac") {
		osVotes["macOS"] += 0.25
		dtVotes["desktop"] += 0.2
	}
	if strings.Contains(hostnameLower, "windows") || strings.Contains(hostnameLower, "desktop") || strings.Contains(hostnameLower, "-pc") || strings.Contains(hostnameLower, "pc-") {
		osVotes["Windows"] += 0.2
		dtVotes["desktop"] += 0.2
	}
	if strings.Contains(hostnameLower, "raspberry") || strings.Contains(hostnameLower, "raspberrypi") {
		osVotes["Linux"] += 0.3
		dtVotes["server"] += 0.2
	}
	if strings.Contains(hostnameLower, "nas") || strings.Contains(hostnameLower, "synology") {
		osVotes["Linux"] += 0.2
		dtVotes["nas"] += 0.3
	}

	if signal.IsLocal {
		switch runtime.GOOS {
		case "windows":
			osVotes["Windows"] += 0.5
			dtVotes["desktop"] += 0.5
		case "darwin":
			osVotes["macOS"] += 0.5
			dtVotes["desktop"] += 0.5
		case "linux":
			osVotes["Linux"] += 0.5
			dtVotes["server"] += 0.3
			dtVotes["desktop"] += 0.2
		}
	}

	bestDT, bestDTScore := winner(dtVotes)
	bestOS, bestOSScore := winner(osVotes)

	srcs := make([]string, 0)
	if bestDTScore > 0 {
		srcs = append(srcs, "type_rule")
	}
	if bestOSScore > 0 {
		srcs = append(srcs, "os_rule")
	}

	totalConf := 0.0
	count := 0.0

	if bestDTScore > 0 {
		totalConf += bestDTScore
		count++
	}
	if bestOSScore > 0 {
		totalConf += bestOSScore
		count++
	}

	if count > 0 {
		confidence = totalConf / count
	} else {
		confidence = 0.1
	}

	if confidence > 1.0 {
		confidence = 1.0
	}
	if confidence < 0.1 {
		confidence = 0.1
	}
	if signal.IsRandomMAC && confidence > 0.6 {
		confidence = 0.6
	}

	confidence = float64(int(confidence*100)) / 100

	return bestDT, bestOS, confidence, srcs
}

func winner(votes map[string]float64) (string, float64) {
	// Sort candidate names alphabetically for deterministic tie-breaking
	names := make([]string, 0, len(votes))
	for name := range votes {
		names = append(names, name)
	}
	sort.Strings(names)
	var best string
	var bestScore float64
	for _, name := range names {
		score := votes[name]
		if score > bestScore {
			bestScore = score
			best = name
		}
	}
	if best == "" {
		best = "unknown"
	}
	return best, bestScore
}

// sortedKeys returns map keys sorted by length descending (then alphabetically)
// so that more specific vendor substrings are matched before shorter ones.
func sortedKeys(m map[string]string) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if len(keys[i]) != len(keys[j]) {
			return len(keys[i]) > len(keys[j])
		}
		return keys[i] < keys[j]
	})
	return keys
}
