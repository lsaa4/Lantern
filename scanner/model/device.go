package model

type Progress struct {
	Type  string `json:"type"`
	Phase string `json:"phase"`
	Done  int    `json:"done"`
	Total int    `json:"total"`
	IP    string `json:"ip"`
}

type PortInfo struct {
	Port     int    `json:"port"`
	Service  string `json:"service"`
	Protocol string `json:"protocol"`
	Banner   string `json:"banner,omitempty"`
}

type HardwareInfo struct {
	Model        string `json:"model,omitempty"`
	Manufacturer string `json:"manufacturer,omitempty"`
	Firmware     string `json:"firmware,omitempty"`
	Serial       string `json:"serial,omitempty"`
	OS           string `json:"os,omitempty"`
	CPU          string `json:"cpu,omitempty"`
	Memory       string `json:"memory,omitempty"`
	TTL          int    `json:"ttl,omitempty"`
	Source       string `json:"source,omitempty"`
	DiscoveredAt string `json:"discovered_at,omitempty"`
	SSDPType      string `json:"ssdp_type,omitempty"`
	HTTPType      string `json:"http_type,omitempty"`
	MacRandomized bool   `json:"mac_randomized,omitempty"`
}

type Device struct {
	IP         string        `json:"ip"`
	MAC        string        `json:"mac"`
	Hostname   string        `json:"hostname,omitempty"`
	Vendor     string        `json:"vendor"`
	DeviceType string        `json:"device_type"`
	OS         string        `json:"os,omitempty"`
	Source     string        `json:"source"`
	Confidence float64       `json:"confidence"`
	IsOnline   bool          `json:"is_online"`
	IsLocal    bool          `json:"is_local"`
	OpenPorts  []PortInfo    `json:"open_ports,omitempty"`
	HWInfo     *HardwareInfo `json:"hw_info,omitempty"`
}

type Summary struct {
	Type       string `json:"type"`
	Total      int    `json:"total"`
	DurationMs int64  `json:"duration_ms"`
	IP         string `json:"ip"`
}

type ScanConfig struct {
	Subnet      string
	Method      string
	Concurrency int
	ARPTimeout  int
	ICMPTimeout int
}

type EnrichConfig struct {
	PortScan  bool
	PortConc  int
	PortMs    int
	SNMP      bool
	MDNS      bool
	SSDP      bool
	NetBIOS   bool
	HTTP      bool
}
