package discovery

import (
	"time"

	"github.com/gosnmp/gosnmp"
)

type SNMPInfo struct {
	SysDescr     string
	SysName      string
	SysObjectID  string
	UptimeSeconds uint32
}

func ProbeSNMP(ip string, community string, timeoutMs int) (*SNMPInfo, error) {
	params := &gosnmp.GoSNMP{
		Target:    ip,
		Port:      161,
		Community: community,
		Version:   gosnmp.Version2c,
		Timeout:   time.Duration(timeoutMs) * time.Millisecond,
		Retries:   0,
		MaxOids:   gosnmp.MaxOids,
	}

	err := params.Connect()
	if err != nil {
		return nil, err
	}
	defer params.Conn.Close()

	oids := []string{
		".1.3.6.1.2.1.1.1.0",
		".1.3.6.1.2.1.1.5.0",
		".1.3.6.1.2.1.1.2.0",
		".1.3.6.1.2.1.1.3.0",
	}

	result, err := params.Get(oids)
	if err != nil {
		return nil, err
	}

	info := &SNMPInfo{}
	for _, vb := range result.Variables {
		switch vb.Name {
		case ".1.3.6.1.2.1.1.1.0":
			if s, ok := vb.Value.(string); ok {
				info.SysDescr = trimStr(s, 200)
			} else if b, ok := vb.Value.([]byte); ok {
				info.SysDescr = trimStr(string(b), 200)
			}
		case ".1.3.6.1.2.1.1.5.0":
			if s, ok := vb.Value.(string); ok {
				info.SysName = trimStr(s, 100)
			} else if b, ok := vb.Value.([]byte); ok {
				info.SysName = trimStr(string(b), 100)
			}
		case ".1.3.6.1.2.1.1.2.0":
			if s, ok := vb.Value.(string); ok {
				info.SysObjectID = s
			} else if b, ok := vb.Value.([]byte); ok {
				info.SysObjectID = string(b)
			}
		case ".1.3.6.1.2.1.1.3.0":
			if v, ok := vb.Value.(uint32); ok {
				info.UptimeSeconds = v / 100
			} else if v, ok := vb.Value.(uint); ok {
				info.UptimeSeconds = uint32(v) / 100
			}
		}
	}

	if info.SysDescr == "" && info.SysName == "" {
		return nil, nil
	}

	return info, nil
}

func ProbeSNMPMulti(ip string, communities []string, timeoutMs int) (*SNMPInfo, string) {
	if len(communities) == 0 {
		communities = []string{"public", "private"}
	}
	for _, c := range communities {
		info, err := ProbeSNMP(ip, c, timeoutMs)
		if err == nil && info != nil {
			return info, c
		}
	}
	return nil, ""
}

func trimStr(s string, maxLen int) string {
	if len(s) > maxLen {
		return s[:maxLen]
	}
	return s
}
