package zero

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net"
	"time"
	"unicode/utf8"
)

// The monitor opens exactly one read-only robotd subscription. No client
// bytes, including the choice of method or path, travel towards robotd.
func RelayFeedback(ctx context.Context, sink net.Conn) {
	defer sink.Close()
	dialer := net.Dialer{Timeout: time.Second}
	source, err := dialer.DialContext(ctx, "unix", "/run/robotd.sock")
	if err != nil {
		return
	}
	defer source.Close()
	stop := context.AfterFunc(ctx, func() { source.Close() })
	defer stop()
	relay(source, sink)
}

func relay(source, sink net.Conn) {
	const subscribe = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"robot.rawSubscribe\",\"params\":{}}\n"
	if source.SetWriteDeadline(time.Now().Add(time.Second)) != nil {
		return
	}
	if _, err := io.WriteString(source, subscribe); err != nil {
		return
	}
	var buf [32768]byte
	for {
		if source.SetReadDeadline(time.Now().Add(3*time.Second)) != nil {
			return
		}
		n, err := source.Read(buf[:])
		if n > 0 {
			if sink.SetWriteDeadline(time.Now().Add(time.Second)) != nil {
				return
			}
			if _, e := sink.Write(buf[:n]); e != nil {
				return
			}
		}
		if err != nil {
			return
		}
	}
}

const rawSchema = "r17.raw.v1"

var badRaw = errors.New("invalid robotd telemetry")

// ReadFeedback consumes the local relay. Metadata can change on any tick,
// but no dynamic field (particularly joint measurements) is inherited.
func ReadFeedback(conn net.Conn, update func(*Feedback) bool) error {
	if err := conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		return err
	}
	reader := bufio.NewReaderSize(conn, 32768)
	line, err := reader.ReadSlice('\n')
	var ack struct {
		ID     int
		Result struct {
			Accepted        bool
			Schema, Framing string
		}
	}
	if err != nil || json.Unmarshal(line, &ack) != nil || ack.ID != 1 ||
		!ack.Result.Accepted || ack.Result.Schema != rawSchema || ack.Result.Framing != "u32le" {
		return badRaw
	}
	var frames telemetry
	var buf []byte
	var last time.Time
	for {
		if err := conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
			return err
		}
		var header [4]byte
		if _, err := io.ReadFull(reader, header[:]); err != nil {
			return err
		}
		size := binary.LittleEndian.Uint32(header[:])
		if size < 2 || size > 8<<20 {
			return badRaw
		}
		if cap(buf) < int(size) {
			buf = make([]byte, size)
		}
		buf = buf[:size]
		if _, err := io.ReadFull(reader, buf); err != nil {
			return err
		}
		now := time.Now()
		switch buf[0] {
		case 1:
			var meta metadata
			if err := json.Unmarshal(buf[1:], &meta); err != nil || meta.Schema != rawSchema {
				return badRaw
			}
			frames.meta = meta
			frames.models = meta.models()
		case 2, 4:
			if frames.meta.Schema != rawSchema {
				return badRaw
			}
			// Drain all records, decode at ~25 Hz on a nominal 50 Hz source.
			if buf[0] == 2 && now.Sub(last) < 30*time.Millisecond {
				continue
			}
			tree, err := decodeTree(buf[1:])
			if err != nil {
				return err
			}
			if buf[0] == 4 {
				frames.slow(tree, now)
				if now.Sub(last) < time.Second {
					continue
				}
				if !update(nil) {
					return nil
				}
				continue
			}
			last = now
			if !update(frames.sample(tree, now)) {
				return nil
			}
		default:
			return badRaw
		}
	}
}

// R17 encodes a tagged little-endian tree, including exact 64-bit sample
// timestamps. Bound allocation and nesting independently of the record size.
type rawTree struct {
	data  []byte
	nodes int
}

func decodeTree(data []byte) (map[string]any, error) {
	r := rawTree{data: data, nodes: 65536}
	value, ok := r.read(0)
	obj, object := value.(map[string]any)
	if !ok || !object || len(r.data) != 0 {
		return nil, badRaw
	}
	return obj, nil
}

func (r *rawTree) size() int {
	if len(r.data) < 4 {
		return -1
	}
	n := int(binary.LittleEndian.Uint32(r.data))
	r.data = r.data[4:]
	if n > len(r.data) {
		return -1
	}
	return n
}

func (r *rawTree) text() (string, bool) {
	n := r.size()
	if n < 0 || !utf8.Valid(r.data[:n]) {
		return "", false
	}
	s := string(r.data[:n])
	r.data = r.data[n:]
	return s, true
}

func (r *rawTree) read(depth int) (any, bool) {
	if len(r.data) == 0 || r.nodes <= 0 || depth > 64 {
		return nil, false
	}
	r.nodes--
	tag := r.data[0]
	r.data = r.data[1:]
	switch tag {
	case 0:
		return nil, true
	case 1, 2:
		return tag == 2, true
	case 3, 4, 5:
		if len(r.data) < 8 {
			return nil, false
		}
		bits := binary.LittleEndian.Uint64(r.data)
		r.data = r.data[8:]
		switch tag {
		case 3:
			return int64(bits), true
		case 4:
			return bits, true
		}
		x := math.Float64frombits(bits)
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil, true
		}
		return x, true
	case 6:
		return r.text()
	case 7, 8:
		n := r.size()
		if n < 0 || n > 4096 || n > r.nodes {
			return nil, false
		}
		if tag == 7 {
			a := make([]any, n)
			for i := range a {
				v, ok := r.read(depth + 1)
				if !ok {
					return nil, false
				}
				a[i] = v
			}
			return a, true
		}
		m := make(map[string]any, min(n, 128))
		for range n {
			k, ok := r.text()
			if _, duplicate := m[k]; !ok || duplicate {
				return nil, false
			}
			v, ok := r.read(depth + 1)
			if !ok {
				return nil, false
			}
			m[k] = v
		}
		return m, true
	}
	return nil, false
}
