package farm

import (
	"bytes"
	"encoding/json"
	"math"
	"testing"
	"time"

	"microduckfarm.dev/bridge/internal/zero"
)

func TestFeedbackProjectionAndExpiry(t *testing.T) {
	s := NewState("test")
	s.boot = time.Now().Add(-5 * time.Second)
	if !s.Open("reader", "") {
		t.Fatal("session failed")
	}
	on, off := true, false
	temp, summary := 55., 7.7
	v := zero.Snapshot{Online: true, Version: "1.0.377", Firmware: zero.PilotFirmware, Mode: "motion", Phase: "control", Fresh: true, Temp: &temp, Volts: &summary}
	s.UpdateAt(v, time.Now().Add(-600*time.Millisecond))
	at := time.Now().Add(-20 * time.Millisecond)
	hz := 49.8
	f := &zero.Feedback{At: at, TiltAt: at, Hz: &hz, IMUReady: true, Torque: &on, Fallen: &off, Lifted: &on,
		Joints: map[int]zero.JointFeedback{}, Models: map[string]bool{"/private": true}}
	for i, id := range []int{30, 31, 32} {
		angle, target := float64(10*i), float64(i*2)
		temp, volt := float64(38+i), 7.1+float64(i)/10
		f.Joints[id] = zero.JointFeedback{At: at, Temp: &temp, Volt: &volt, Actual: &angle, Target: &target}
	}
	f.Joints[14] = zero.JointFeedback{At: at.Add(-time.Second), Temp: &temp, Volt: &summary, Actual: &summary}
	// A live but uncalibrated servo counts as online, not as an angle.
	f.Joints[13] = zero.JointFeedback{At: at}
	s.feedback = f
	packet := func() Object {
		t.Helper()
		p, err := s.Packet("reader", "")
		if err != nil {
			t.Fatal(err)
		}
		b, err := json.Marshal(p["duck"])
		var d Object
		if err != nil || json.Unmarshal(b, &d) != nil || bytes.Contains(b, []byte("private")) {
			t.Fatal("invalid or unredacted packet")
		}
		if d["ready"] != false || d["owner"] != "" || d["pilot"] != nil {
			t.Fatal("read-only session changed")
		}
		return d
	}
	d := packet()
	joints := d["joints"].([]any)
	if d["feedback"] != true || d["hz"] != hz || d["tiltAt"].(float64) <= d["sampled"].(float64) ||
		d["safetyReported"] != true || d["lifted"] != true || d["cpuTemp"] != 55. || d["hottest"] != 40. ||
		math.Abs(d["volts"].(float64)-7.2) > 1e-10 || d["reportedJoints"] != 4. || len(joints) != 15 ||
		joints[4].(Object)["actual"] != nil || joints[11].(Object)["actual"] != 10. ||
		joints[11].(Object)["target"] != 2. || joints[11].(Object)["torque"] != true {
		t.Fatalf("incorrect packet %+v", d)
	}
	pose := d["pose"].(Object)
	if math.Abs(pose["yaw"].(float64)+20.28356) > .01 || math.Abs(pose["pitch"].(float64)+9.39128) > .01 {
		t.Fatalf("incorrect sight line %+v", pose)
	}
	f.At = at.Add(-time.Second)
	d = packet()
	if d["feedback"] != false || d["hz"] != nil || d["tiltAt"] != nil || d["safetyReported"] != false ||
		d["joints"].([]any)[11].(Object)["actual"] != nil || d["volts"] != summary {
		t.Fatal("stale telemetry presented or summary dropped")
	}
	v.Online = false
	s.Update(v)
	if s.feedback != nil {
		t.Fatal("stale frame retained through motion service disconnect")
	}
}
