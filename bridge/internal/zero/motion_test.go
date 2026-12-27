package zero

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestV377MotionReadback(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Error("motion observation must be read only")
		}
		switch r.URL.Path {
		case "/health":
			fmt.Fprint(w, `{"version":"1.0.377","ready":true}`)
		case "/hello", "/skills":
			fmt.Fprint(w, "{}")
		case "/status":
			fmt.Fprint(w, `{"online":true,"firmware":"build-control.141","mode":"motion","phase":"control",
			"controlled":false,"physical_gamepad":false,"input_mode":"drive",
			"servo_sample_age_ms":210,"servo_sample_fresh":true,
			"head_imu":{"status":"live","frame":{"seq":7}},
			"behavior_motion":{"mode":"motion","phase":"control","homed":true,
			"policy_enabled":false,"active":"none","path":"/private/model","target":{"x":2}}}`)
		default:
			t.Error("unexpected request")
		}
	}))
	defer server.Close()
	s := newProbe(server.URL + "/").Sample(t.Context())
	if s.HeadIMU == nil || !*s.HeadIMU {
		t.Fatal("live head IMU not reported")
	}
	b, err := json.Marshal(s.Motion)
	if err != nil || string(b) != `{"homed":true,"policyEnabled":false,"active":"none","input":"drive","controlled":false,"gamepad":false,"sourceAgeMs":210}` {
		t.Fatalf("unexpected report %s (%v)", b, err)
	}
	if s.External() != "" || s.MaintenanceInput() != "" {
		t.Fatal("idle input not recognized")
	}
	if s.MotionAt(-1) != nil || s.MotionAt(790) == nil || s.MotionAt(791) != nil {
		t.Fatal("source and Bridge age must share one freshness budget")
	}
}

func TestMotionReportFailsClosed(t *testing.T) {
	sample := Snapshot{
		Version: "1.0.377", Firmware: "control.141", Mode: "motion", Phase: "control",
		Online: true, Fresh: true, Age: number(50.0, 0, 1000), Input: "drive", Pad: flag(false), Controlled: flag(false),
	}
	raw := map[string]any{"mode": "motion", "phase": "control", "active": "none"}
	for _, change := range []func(*Snapshot){
		func(s *Snapshot) { s.Version = "V340" },
		func(s *Snapshot) { s.Firmware = "control.1411" },
		func(s *Snapshot) { s.Mode = "maintenance" },
		func(s *Snapshot) { s.Phase = "boot" },
		func(s *Snapshot) { s.Online = false },
		func(s *Snapshot) { s.Fresh = false },
		func(s *Snapshot) { s.Age = nil },
		func(s *Snapshot) { s.Age = number(1001.0, 0, 2000) },
	} {
		s := sample
		change(&s)
		if s.motionReport(raw) != nil {
			t.Fatal("incompatible or stale data accepted")
		}
	}
	for _, invalid := range []any{nil, false, "moving", map[string]any{"mode": "motion", "phase": "boot"}, map[string]any{"mode": "other", "phase": "control"}} {
		if sample.motionReport(invalid) != nil {
			t.Fatal("unexpected or inconsistent nested status accepted")
		}
	}
	raw["homed"], raw["policy_enabled"], raw["active"] = "false", 0, "custom-mode"
	sample.Input = "unexpected"
	sample.Motion = sample.motionReport(raw)
	m := sample.Motion
	if m == nil || m.Homed != nil || m.Policy != nil || m.Active != "" || m.Input != "" || sample.External() != "Unknown owner" {
		t.Fatal("unknown fields were promoted to real observations")
	}
}

func TestMotionMaintenanceInterlocks(t *testing.T) {
	s := Snapshot{Version: "1.0.377", Online: true, Input: "drive", Pad: flag(false), Controlled: flag(false)}
	s.Motion = &MotionReport{Homed: flag(true), Active: "none", Input: "drive", Policy: flag(true)}
	if s.MaintenanceInput() != "Walking policy enabled" || s.External() != "" {
		t.Fatal("a centered joystick is insufficient for maintenance while policy is enabled")
	}
	s.Motion.Policy = flag(false)
	s.Motion.Active = "soccer"
	if s.External() != "Autonomous behavior" || s.MaintenanceInput() == "" {
		t.Fatal("autonomous activity not detected")
	}
	s.Controlled = flag(true)
	if s.External() != "Original console" || s.MaintenanceInput() != "Original console" {
		t.Fatal("active console not detected")
	}
	s.Pad = flag(true)
	if s.External() != "GameSir" || s.MaintenanceInput() == "" {
		t.Fatal("physical gamepad not detected")
	}
}
