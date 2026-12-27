package zero

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"net"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

const testAck = `{"jsonrpc":"2.0","result":{"accepted":true,"schema":"r17.raw.v1","framing":"u32le"},"id":1}` + "\n"

func metaFixture() string {
	key := strings.Repeat("ab", 32)
	return fmt.Sprintf(`{"schema":"r17.raw.v1","channels":{"bus":{"build":"%s","mode":"motion","phase":"control","native":{"imu_mount_verified":true},"torque_off_pending":false,"loaded_models":{"ground_pick":{"sha256":"%s","path":"/private"},"roulade":{"sha256":"%s"},"kick_right":{"sha256":"invalid"},"sitstand":{"sha256":"%s"}}}},"capabilities":{"skills":["roulade","kick_right"],"ground_pick":"private-model"}}`, PilotFirmware, key, key, key)
}

func rawFixture(t *testing.T) map[string]any {
	t.Helper()
	var ts unix.Timespec
	if err := unix.ClockGettime(unix.CLOCK_MONOTONIC, &ts); err != nil {
		t.Fatal(err)
	}
	rows, targets := make([]any, len(slots)), make([]any, len(slots))
	for index, slot := range slots {
		rows[len(slots)-index-1] = map[string]any{"id": uint64(slot.id), "name": slot.name,
			"feedback_fresh": true, "sample_age_ms": uint64(12), "calibrated": true,
			"volts": 7.6, "temperature_c": uint64(38), "position_raw": int64(1724),
			"position_rad": -math.Pi / 4, "velocity_rad_s": math.Pi, "current_raw": int64(56)}
		targets[index] = float64(index) * math.Pi / 180
	}
	return map[string]any{
		"bus": map[string]any{"cycle": uint64(104), "fresh_sample": true,
			"native": map[string]any{"torque_state_confirmed": true, "sample_age_ms": uint64(8),
				"imu_ready": true, "imu_age_upper_bound_ms": uint64(20), "joints": rows}},
		"state": map[string]any{"t_ns": uint64(ts.Nano()), "targets": targets,
			"loop": map[string]any{"hz": 49.75}, "odom": map[string]any{"yaw": 1.5},
			"safety": map[string]any{"gravity": []any{.5, -.5, -math.Sqrt(.5)}, "fallen": false, "picked_up": true}},
	}
}

// Encoder used only for isolated fixtures. Never connects to a live service.
func fixtureTree(x any) []byte {
	var b bytes.Buffer
	put := func(v any) {
		if err := binary.Write(&b, binary.LittleEndian, v); err != nil {
			panic(err)
		}
	}
	str := func(s string) { put(uint32(len(s))); b.WriteString(s) }
	switch v := x.(type) {
	case nil:
		b.WriteByte(0)
	case bool:
		if v {
			b.WriteByte(2)
		} else {
			b.WriteByte(1)
		}
	case int64:
		b.WriteByte(3)
		put(v)
	case uint64:
		b.WriteByte(4)
		put(v)
	case float64:
		b.WriteByte(5)
		put(v)
	case string:
		b.WriteByte(6)
		str(v)
	case []any:
		b.WriteByte(7)
		put(uint32(len(v)))
		for _, e := range v {
			b.Write(fixtureTree(e))
		}
	case map[string]any:
		b.WriteByte(8)
		put(uint32(len(v)))
		for k, e := range v {
			str(k)
			b.Write(fixtureTree(e))
		}
	default:
		panic("bad fixture")
	}
	return b.Bytes()
}

func fixtureRecord(kind byte, payload []byte) []byte {
	header := binary.LittleEndian.AppendUint32(nil, uint32(len(payload)+1))
	return append(append(header, kind), payload...)
}

func TestReadOnlyFeedbackRelayAndWire(t *testing.T) {
	daemon, up := net.Pipe()
	down, viewer := net.Pipe()
	defer viewer.Close()
	defer daemon.Close()
	go func() { defer up.Close(); defer down.Close(); relay(up, down) }()
	daemon.SetDeadline(time.Now().Add(2 * time.Second))
	line, err := bufio.NewReader(daemon).ReadString('\n')
	if err != nil || line != `{"jsonrpc":"2.0","id":1,"method":"robot.rawSubscribe","params":{}}`+"\n" {
		t.Fatalf("unexpected query %q %v", line, err)
	}
	records := [][]byte{[]byte(testAck), fixtureRecord(1, []byte(metaFixture())),
		fixtureRecord(4, fixtureTree(map[string]any{"health": map[string]any{"imu": map[string]any{"ready": true}}})),
		fixtureRecord(2, fixtureTree(rawFixture(t)))}
	go func() {
		for _, r := range records {
			daemon.Write(r[:3])
			daemon.Write(r[3:])
		}
	}()
	var f *Feedback
	err = ReadFeedback(viewer, func(v *Feedback) bool { f = v; return v == nil })
	if err != nil || f == nil || len(f.Joints) != 15 || *f.Hz != 49.75 || !*f.Torque || !f.IMUReady || *f.Fallen || !*f.Lifted ||
		f.TiltAt.IsZero() || math.Abs(f.Lean-30) > 1e-8 || math.Abs(f.Roll+35.26439) > 1e-4 || f.Heading != 0 {
		t.Fatalf("missing telemetry: %+v, %v", f, err)
	}
	for index, slot := range slots {
		j := f.Joints[slot.id]
		if j.Actual == nil || *j.Actual != -45 || math.Abs(*j.Target-float64(index)) > 1e-7 || *j.Temp != 38 ||
			*j.Volt != 7.6 || math.Abs(*j.RPM-30) > 1e-8 || j.CurrentMA != nil || time.Since(j.At) < 12*time.Millisecond {
			t.Fatalf("wrong joint #%d: %+v", slot.id, j)
		}
	}
	if !f.Models["ground_pick"] || !f.Models["roulade"] || f.Models["kick_right"] || f.Models["sitstand"] {
		t.Fatal("model availability lost or unverified slot accepted")
	}
}

func telemetryFixture(t *testing.T) *telemetry {
	t.Helper()
	d := &telemetry{}
	if err := json.Unmarshal([]byte(metaFixture()), &d.meta); err != nil {
		t.Fatal(err)
	}
	return d
}

func TestFeedbackRejectsRepeatedWrongBuildAndOldSamples(t *testing.T) {
	for _, test := range []string{"repeat", "age", "clock", "missing", "stale", "future", "build", "phase"} {
		t.Run(test, func(t *testing.T) {
			d, tree := telemetryFixture(t), rawFixture(t)
			bus, state := object(tree["bus"]), object(tree["state"])
			native := object(bus["native"])
			switch test {
			case "repeat":
				if d.sample(tree, time.Now()) == nil {
					t.Fatal("first sample missing")
				}
			case "age":
				native["sample_age_ms"] = uint64(500)
			case "clock":
				state["t_ns"] = state["t_ns"].(uint64) - uint64(time.Second)
			case "missing":
				delete(native, "sample_age_ms")
			case "stale":
				bus["fresh_sample"] = false
			case "future":
				state["t_ns"] = uint64(math.MaxUint64)
			case "build":
				d.meta.Channels.Bus.Build = "other"
			case "phase":
				d.meta.Channels.Bus.Phase = "waiting"
			}
			if d.sample(tree, time.Now()) != nil {
				t.Fatal("invalid telemetry accepted")
			}
		})
	}
}

func TestFreshPartialFeedbackAndIMU(t *testing.T) {
	d, tree := telemetryFixture(t), rawFixture(t)
	bus, state := object(tree["bus"]), object(tree["state"])
	native := object(bus["native"])
	rows := native["joints"].([]any)
	// Reversed IDs 14...10,34...30,24...20. No row may leak a
	// measurement into an ambiguous, stale or uncalibrated slot.
	object(rows[0])["name"] = "invalid"
	object(rows[1])["calibrated"] = false
	object(rows[2])["feedback_fresh"] = false
	object(rows[3])["sample_age_ms"] = uint64(600)
	delete(object(rows[4]), "position_rad")
	object(rows[6])["id"] = int64(33)
	object(rows[6])["joint"] = "head_roll"
	object(rows[6])["voltage_v"] = 7.9
	delete(object(rows[6]), "sample_age_ms")
	native["joints"] = append(rows, rows[5])
	d.meta.Channels.Bus.Native.Mount = false
	f := d.sample(tree, time.Now())
	if f == nil || len(f.Joints) != 11 || f.Joints[14].Actual != nil || f.Joints[13].Actual != nil || f.Joints[12].Actual != nil ||
		f.Joints[11].Actual != nil || f.Joints[10].Actual != nil || f.Joints[34].Actual != nil || *f.Joints[33].Volt != 7.9 ||
		f.Joints[20].Actual == nil || !f.TiltAt.IsZero() {
		t.Fatalf("partial telemetry: %+v", f)
	}
	d.meta.Channels.Bus.Native.Mount = true
	d.slow(map[string]any{"health": map[string]any{"imu": map[string]any{"consecutive_stale_blocks": uint64(25)}}}, time.Now())
	bus["cycle"] = uint64(105)
	newer := rawFixture(t)
	state["t_ns"] = object(newer["state"])["t_ns"]
	f = d.sample(tree, time.Now())
	if f == nil || !f.TiltAt.IsZero() {
		t.Fatal("stale IMU supplied tilt")
	}
}

func TestMalformedRawRecords(t *testing.T) {
	good := fixtureTree(map[string]any{"ns": uint64(1<<63 + 1), "unknown": math.NaN()})
	v, err := decodeTree(good)
	if err != nil || v["ns"] != uint64(1<<63+1) || v["unknown"] != nil {
		t.Fatal("precision or nonfinite handling")
	}
	for _, bad := range [][]byte{nil, good[:len(good)-1], append(good, 1), {8, 255, 255, 255, 255},
		{8, 2, 0, 0, 0, 1, 0, 0, 0, 'x', 0, 1, 0, 0, 0, 'x', 0}, {8, 1, 0, 0, 0, 1, 0, 0, 0, 255, 1}, {9}} {
		if _, err := decodeTree(bad); err == nil {
			t.Fatal("accepted malformed tree")
		}
	}
	for _, wire := range []string{strings.Replace(testAck, "u32le", "u32be", 1), testAck + string([]byte{0, 0, 0, 1}), testAck + string(fixtureRecord(2, good))} {
		client, server := net.Pipe()
		go func() { defer server.Close(); server.Write([]byte(wire)) }()
		err := ReadFeedback(client, func(*Feedback) bool { t.Fatal("unexpected telemetry"); return false })
		client.Close()
		if err == nil {
			t.Fatal("accepted malformed wire")
		}
	}
}
