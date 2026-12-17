package discovery

import (
	"fmt"
	"net"
	"strings"
	"time"
)

func QueryNetBIOS(ip string, timeoutMs int) string {
	addr, err := net.ResolveUDPAddr("udp", fmt.Sprintf("%s:137", ip))
	if err != nil {
		return ""
	}

	conn, err := net.DialUDP("udp", nil, addr)
	if err != nil {
		return ""
	}
	defer conn.Close()

	conn.SetDeadline(time.Now().Add(time.Duration(timeoutMs) * time.Millisecond))

	query := buildNBNSQuery()
	_, err = conn.Write(query)
	if err != nil {
		return ""
	}

	buf := make([]byte, 1024)
	n, err := conn.Read(buf)
	if err != nil {
		return ""
	}

	return parseNBNSResponse(buf[:n])
}

// buildNBNSQuery constructs a NetBIOS Node Status Request (NBSTAT) for the
// wildcard name "*". The query format is:
//   Header (12 bytes): TxID, Flags(0x0110), QD=1, AN=0, NS=0, AR=0
//   Question Name (34 bytes): length(0x20) + 32 encoded bytes + null(0x00)
//   Question Type (2 bytes): 0x0021 (NBSTAT)
//   Question Class (2 bytes): 0x0001 (IN)
// Total: 50 bytes
func buildNBNSQuery() []byte {
	q := make([]byte, 50)

	// Header
	q[0] = 0x00 // Transaction ID (high)
	q[1] = 0x01 // Transaction ID (low)
	q[2] = 0x01 // Flags: recursion desired
	q[3] = 0x10
	q[4] = 0x00 // Questions: 1
	q[5] = 0x01
	q[6] = 0x00 // Answer RRs: 0
	q[7] = 0x00
	q[8] = 0x00 // Authority RRs: 0
	q[9] = 0x00
	q[10] = 0x00 // Additional RRs: 0
	q[11] = 0x00

	// Question name: encoded wildcard "*" padded to 16 characters
	nameBytes := encodeNetBIOSName("*")
	copy(q[12:], nameBytes)

	// Question type: NBSTAT (0x0021)
	q[12+len(nameBytes)] = 0x00
	q[12+len(nameBytes)+1] = 0x21

	// Question class: IN (0x0001)
	q[12+len(nameBytes)+2] = 0x00
	q[12+len(nameBytes)+3] = 0x01

	return q[:12+len(nameBytes)+4]
}

// encodeNetBIOSName encodes a NetBIOS name using the half-octet encoding
// (RFC 1001, First-Level Encoding). The name is padded to 15 characters with
// spaces, a 0x00 suffix byte is appended (total 16 chars), then each byte is
// split into two half-octets each represented as 'A'+nibble.
// Returns: [length_byte(0x20)] + [32 encoded bytes] + [0x00]
func encodeNetBIOSName(name string) []byte {
	// Per RFC 1002: wildcard "*" MUST be padded with 15 0x00 bytes (CK + 30 'A's),
	// whereas ordinary names are padded to 15 chars with ASCII spaces + 0x00 suffix.
	padded := make([]byte, 16)
	if name == "*" {
		padded[0] = '*'
	} else {
		for i := 0; i < 15; i++ {
			padded[i] = ' '
		}
		src := []byte(name)
		for i := 0; i < 15 && i < len(src); i++ {
			padded[i] = src[i]
		}
		padded[15] = 0x00
	}

	encoded := make([]byte, 0, 34)
	encoded = append(encoded, 0x20) // length byte = 32 (16 chars * 2)
	for _, b := range padded {
		encoded = append(encoded, (b>>4)+'A', (b&0x0F)+'A')
	}
	encoded = append(encoded, 0x00) // null terminator
	return encoded
}

// parseNBNSResponse parses a NetBIOS Node Status Response.
// The response contains a name table with entries of 18 bytes each
// (15 bytes name + 1 byte suffix + 2 bytes flags).
// The name table offset depends on whether the answer name is a
// 2-byte pointer (0xC0xx) or a full encoded name (34 bytes).
func parseNBNSResponse(data []byte) string {
	if len(data) < 12 {
		return ""
	}

	// Skip the 12-byte header
	offset := 12

	// Skip the answer name: either a 2-byte pointer (0xC0xx) or a
	// full encoded name (length byte + encoded bytes + null terminator)
	if offset >= len(data) {
		return ""
	}
	if data[offset]&0xC0 == 0xC0 {
		// 2-byte pointer
		offset += 2
	} else {
		// Full encoded name: skip until null terminator
		for offset < len(data) {
			length := int(data[offset])
			offset += 1 + length
			if offset < len(data) && data[offset] == 0x00 {
				offset++
				break
			}
		}
	}

	// Skip answer type (2), class (2), TTL (4), data length (2)
	offset += 10
	if offset >= len(data) {
		return ""
	}

	// Per RFC 1002 §4.2.18, RDATA begins immediately with NUM_NAMES (1 byte),
	// followed by N * 18-byte NODE_NAME entries, and STATISTICS comes AFTER the name table.
	numNames := int(data[offset])
	offset++

	// Each name entry is 18 bytes: 15 (name) + 1 (suffix) + 2 (flags)
	var names []string
	for i := 0; i < numNames && offset+18 <= len(data); i++ {
		name := make([]byte, 0, 15)
		for j := 0; j < 15; j++ {
			b := data[offset+j]
			if b >= 0x20 && b <= 0x7E {
				name = append(name, b)
			}
		}
		nameStr := strings.TrimRight(string(name), " \x00")
		if len(nameStr) > 0 {
			suffix := data[offset+15]
			flags := uint16(data[offset+16])<<8 | uint16(data[offset+17])
			isGroup := (flags & 0x8000) != 0
			// Suffix 0x00 with UNIQUE flag (group bit == 0) is the workstation hostname
			if suffix == 0x00 && !isGroup {
				names = append(names, nameStr)
			}
		}
		offset += 18
	}

	if len(names) > 0 {
		return names[0]
	}
	return ""
}

