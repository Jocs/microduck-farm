package farm

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"microduckfarm.dev/bridge/internal/guard"
	"microduckfarm.dev/bridge/internal/zero"
)

type virtualMonitor struct {
	orders    []guard.Order
	refuse    string
	preflight string
	playDone  bool
	namedSit  bool
}

func (v *virtualMonitor) Do(o guard.Order) guard.Reply {
	v.orders = append(v.orders, o)
	if o.Op == v.preflight && o.Op != "" {
		return guard.Reply{Rejected: true, Reason: zero.BadBinding, Lease: o.Lease}
	}
	if v.refuse == o.Op {
		return guard.Reply{Reason: zero.BadStop}
	}
	released := o.Op == "sit_toggle" && !v.namedSit || o.Op == "ground_pick" || o.Op == "kick_right" || o.Op == "chirp" || o.Op == "play_dead" && v.playDone
	return guard.Reply{OK: true, Lease: o.Lease, Released: released}
}
func sampleForPad(home, walk bool) zero.Snapshot {
	ok, idle, n := true, false, 15
	age, volt, temp := 44., 7.3, 30.
	return zero.Snapshot{Online: true, Fresh: true, Age: &age, Mode: "motion", Phase: "control", Version: "1.0.377", Firmware: zero.PilotFirmware, IMU: &ok, Current: &n, Total: &n, Volts: &volt, Hottest: &temp, Input: "drive", Pad: &idle, Controlled: &idle, Motion: &zero.MotionReport{Homed: &home, Policy: &walk, SourceAgeMS: age, Active: "none", Input: "drive", Gamepad: &idle, Controlled: &idle}}
}

type padHarness struct {
	*State
	*virtualMonitor
	t      *testing.T
	signer ed25519.PrivateKey
	seq    int64
}

func newHarness(t *testing.T) *padHarness {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	s := NewState("sample")
	m := new(virtualMonitor)
	s.ConfigurePilot(m, "admin", hex.EncodeToString(pub))
	s.Update(sampleForPad(false, false))
	for sid, k := range map[string]string{"mac": "admin", "second": "admin", "remote": "", "guest": "observer"} {
		s.Open(sid, k)
	}
	return &padHarness{s, m, t, priv, 0}
}
func (h *padHarness) raw(sid, op string, data Object) ([]byte, string) {
	h.seq++
	c := Object{"v": 1, "id": fmt.Sprintf("i%d", h.seq), "duck": h.id, "session": sid, "gen": h.generation, "seq": h.seq, "at": h.now(), "ttl": 235, "op": op, "data": data}
	raw, _ := json.Marshal(c)
	return raw, hex.EncodeToString(ed25519.Sign(h.signer, append([]byte(ApprovalDomain), raw...)))
}
func (h *padHarness) send(op string, data Object, stage string) Object {
	h.t.Helper()
	b, proof := h.raw("mac", op, data)
	if op != "claim" {
		proof = ""
	}
	r := h.intent("mac", "admin", b, proof)["receipt"].(Object)
	if r["stage"] != stage {
		h.t.Fatalf("%s: got %v, want %s", op, r, stage)
	}
	return r
}
func (h *padHarness) claim() { h.t.Helper(); h.send("claim", Object{"confirm": true}, "executed") }

type delayedClaim struct{ h *padHarness }

func (m delayedClaim) Do(o guard.Order) guard.Reply {
	if o.Op == "claim" {
		// Advance only the sample's age while the monitor prepares the pad.
		m.h.sampled = time.Now().Add(-980 * time.Millisecond)
	}
	return m.h.virtualMonitor.Do(o)
}

func TestFeedbackExpiresDuringClaim(t *testing.T) {
	for _, failedStop := range []bool{false, true} {
		h := newHarness(t)
		h.pilot.monitor = delayedClaim{h}
		stage := "rejected"
		if failedStop {
			h.refuse, stage = "stop", "unknown"
		}
		r := h.send("claim", Object{"confirm": true}, stage)
		if h.Driving() || len(h.orders) != 2 || h.orders[1].Op != "stop" || h.orders[1].Lease != h.orders[0].Lease {
			t.Fatal("a stale claim must release its exact lease before publishing ownership")
		}
		if failedStop && r["reason"] != zero.BadStop {
			t.Fatal("release failure must take priority", r)
		}
		if !failedStop && r["reason"] != zero.StaleMotion {
			t.Fatal("missing expiry reason", r)
		}
	}
}

func TestPilotFeedbackCauses(t *testing.T) {
	for reason, change := range map[string]func(*zero.Snapshot){
		zero.BadPhase:     func(v *zero.Snapshot) { v.Phase = "idle"; v.Motion = nil },
		zero.BadTelemetry: func(v *zero.Snapshot) { v.Motion.Policy = nil },
		zero.StaleMotion:  func(v *zero.Snapshot) { v.Motion.SourceAgeMS = 1001 },
		zero.BadServos:    func(v *zero.Snapshot) { v.Current = new(14) },
		zero.BadIMU:       func(v *zero.Snapshot) { v.IMU = new(false) },
	} {
		h := newHarness(t)
		h.claim()
		v := sampleForPad(true, true)
		change(&v)
		h.Update(v)
		h.Update(sampleForPad(true, true))
		if h.Driving() || h.pilot.notice != reason || h.pilot.released {
			t.Fatal("lost original lock reason", reason, h.pilot.notice)
		}
	}
}

func TestOnlySignedLocalSession(t *testing.T) {
	h := newHarness(t)
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	for _, tc := range []struct{ sid, key string }{{"remote", ""}, {"guest", "observer"}, {"mac", "admin"}} {
		b, proof := h.raw(tc.sid, "claim", Object{"confirm": true})
		if tc.sid == "mac" {
			proof = hex.EncodeToString(ed25519.Sign(other, append([]byte(ApprovalDomain), b...)))
		}
		for _, sig := range []string{proof, "", "xx"} {
			if h.intent(tc.sid, tc.key, b, sig)["receipt"].(Object)["stage"] != "rejected" {
				t.Fatal("admission", tc.sid)
			}
		}
	}
	if len(h.orders) != 0 {
		t.Fatal("unauthorized monitor usage")
	}
	b, proof := h.raw("mac", "claim", Object{"confirm": true})
	if h.intent("mac", "admin", b, proof)["receipt"].(Object)["stage"] != "executed" || len(h.orders) != 1 || h.orders[0].Op != "claim" {
		t.Fatal("signature")
	}
	view, _ := h.Packet("remote", "")
	if view["duck"].(Object)["owner"] == "mac" || view["duck"].(Object)["pilot"] != nil {
		t.Fatal("private session disclosed")
	}
	b2, p2 := h.raw("second", "claim", Object{"confirm": true})
	if h.intent("second", "admin", b2, p2)["receipt"].(Object)["stage"] != "rejected" {
		t.Fatal("two drivers")
	}
	h.send("stop", Object{}, "executed")
	if h.intent("mac", "admin", b, proof)["receipt"].(Object)["stage"] != "rejected" || h.Driving() {
		t.Fatal("claim replay")
	}
	h.ConfigurePilot(h.virtualMonitor, "admin", "")
	h.send("claim", Object{"confirm": true}, "rejected")
}

func TestOnsitePadStateMachine(t *testing.T) {
	h := newHarness(t)
	h.claim()
	h.send("drive", Object{"y": 1}, "rejected")
	h.send("walk", Object{"enable": true, "confirm": true}, "rejected")
	home := h.send("action", Object{"value": "HOME", "confirm": true}, "accepted")
	h.send("action", Object{"value": "HOME", "confirm": true}, "rejected")
	h.send("drive", Object{"y": 1}, "rejected")
	if len(h.orders) != 2 || h.orders[1].Op != "home" {
		t.Fatal("duplicate or unexpected start")
	}
	h.Update(sampleForPad(true, false))
	view, _ := h.Packet("mac", "admin")
	status := view["duck"].(Object)["pilot"].(Object)
	if status["completed"] != home["id"] || status["pending"] != "" || status["fingerprint"] != sum(h.signer.Public().(ed25519.PublicKey)) {
		t.Fatal("feedback must match the original press and enrolled Mac")
	}
	h.send("action", Object{"value": "HOME", "confirm": true}, "rejected")
	h.send("walk", Object{"enable": true, "confirm": true}, "accepted")
	h.send("drive", Object{"y": 1}, "rejected")
	h.Update(sampleForPad(true, true))
	for _, d := range []Object{{"x": 2}, {"turn": false}, {"value": "skill"}, {"x": 1, "pitch": 1}, {"value": "call", "x": .2}, {"yaw": .1}, {"start": 0}, {"value": "select"}} {
		h.send("drive", d, "rejected")
	}
	for _, op := range []string{"relax", "mode", "restart", "prepare", "handoff", "join", "pad", "target", "fault"} {
		h.send(op, Object{}, "rejected")
	}
	if len(h.orders) != 3 {
		t.Fatal("unexpected command forwarded")
	}
	h.send("drive", Object{"y": 1}, "accepted")
	v := sampleForPad(true, true)
	busy := true
	v.Controlled = &busy
	v.Motion.Controlled = &busy
	h.Update(v)
	if !h.Driving() {
		t.Fatal("self input misread as external")
	}
	h.send("drive", Object{"value": "head", "x": .3}, "rejected")
	release, _ := h.raw("mac", "drive", Object{})
	h.send("pulse", Object{}, "accepted")
	if r := h.Intent("mac", "admin", release)["receipt"].(Object); r["stage"] != "executed" || h.pilot.input != "" || h.orders[len(h.orders)-1].Op != "neutral" {
		t.Fatal("center overtaken by pulse", r)
	}
	view, _ = h.Packet("mac", "admin")
	if view["duck"].(Object)["pilot"].(Object)["blocked"] != "" {
		t.Fatal("pending self release misread as external")
	}
	h.Update(sampleForPad(true, true))
	h.send("drive", Object{"value": "head", "x": .3, "pitch": .1}, "accepted")
	h.send("drive", Object{}, "executed")
	h.Update(sampleForPad(true, true))
	h.send("action", Object{"value": "Chirp"}, "accepted")
	h.send("drive", Object{"value": "call"}, "accepted")
	h.send("drive", Object{}, "executed")
	h.Update(sampleForPad(true, true))
	h.send("walk", Object{"enable": false, "confirm": true}, "accepted")
	h.Update(sampleForPad(true, false))
	h.send("drive", Object{"x": .7}, "rejected")
	b, _ := h.raw("mac", "stop", Object{})
	h.send("pulse", Object{}, "accepted")
	r := h.Intent("mac", "admin", b)["receipt"].(Object)
	if r["stage"] != "executed" || h.Driving() || h.orders[len(h.orders)-1].Op != "stop" || !h.pilot.released || h.pilot.completed != "" {
		t.Fatal("stop overtaken by pulse", r)
	}
}

func TestPilotInterlocksAndLoss(t *testing.T) {
	for _, scenario := range []string{"expired", "idle", "close", "feedback", "stale", "external", "gamepad", "behavior", "imu", "joints", "temp", "power", "unsupported", "failed release", "guard"} {
		t.Run(scenario, func(t *testing.T) {
			h := newHarness(t)
			v := sampleForPad(true, true)
			h.Update(v)
			h.claim()
			h.send("drive", Object{"y": 1}, "accepted")
			yes, no := true, false
			switch scenario {
			case "expired":
				h.pilot.until = time.Now().Add(-time.Second)
			case "idle":
				h.pilot.lastPulse = time.Now().Add(-time.Second)
			case "close":
				h.Close("mac")
			case "feedback":
				h.pilot.pending = "walk"
				h.pilot.pressed = time.Now().Add(-pendingLife)
			case "stale":
				h.sampled = time.Now().Add(-2 * time.Second)
			case "external":
				h.send("drive", Object{}, "executed")
				v.Motion.Controlled = &yes
				h.Update(v)
			case "gamepad":
				v.Motion.Gamepad = &yes
				h.Update(v)
			case "behavior":
				v.Motion.Active = "person"
				h.Update(v)
			case "imu":
				v.IMU = &no
				h.Update(v)
			case "joints":
				n := 14
				v.Current = &n
				h.Update(v)
			case "temp":
				f := 67.
				v.Hottest = &f
				h.Update(v)
			case "power":
				f := 6.5
				v.Volts = &f
				h.Update(v)
			case "unsupported":
				v.Firmware = "control.141"
				h.Update(v)
			case "failed release":
				h.refuse = "stop"
				h.send("stop", Object{}, "unknown")
			case "guard":
				h.refuse = "check"
			}
			h.CheckMonitor()
			if h.Driving() {
				t.Fatal("lease was retained")
			}
			h.send("drive", Object{"y": 1}, "rejected")
			if scenario == "failed release" && (h.pilot.notice != zero.BadStop || h.pilot.released) {
				t.Fatal("failure hidden")
			}
		})
	}
}

func TestHomedTriggersWithoutWalking(t *testing.T) {
	h := newHarness(t)
	h.Update(sampleForPad(true, false))
	h.claim()
	h.send("drive", Object{"y": 1}, "rejected")
	h.send("drive", Object{"value": "head", "x": 1}, "rejected")
	h.send("action", Object{"value": "Chirp"}, "accepted")
	h.send("drive", Object{"value": "call"}, "accepted")
	h.Update(sampleForPad(true, false))
	h.send("drive", Object{}, "executed")
	h.send("release", Object{}, "executed")
	want := []string{"claim", "chirp", "call", "neutral", "stop"}
	if len(h.orders) != len(want) {
		t.Fatal(h.orders)
	}
	for i, o := range h.orders {
		if o.Op != want[i] || o.X != 0 || o.Y != 0 || o.Turn != 0 || o.Pitch != 0 {
			t.Fatal("trigger changed walking policy or sent an axis", o)
		}
	}
}

func TestOriginalTravelRequiresSpecificApprovalAndActiveOperator(t *testing.T) {
	h := newHarness(t)
	h.Update(sampleForPad(true, true))
	data := Object{"confirm": true, "value": "kissqy-v377"}
	// The old Mac prompt only authorized a limited, fixed-duration lease.
	h.send("claim", data, "rejected")
	h.send("claim", Object{"confirm": true, "value": "other"}, "rejected")
	if len(h.orders) > 0 {
		t.Fatal("unapproved profile")
	}
	b, _ := h.raw("mac", "claim", data)
	proof := hex.EncodeToString(ed25519.Sign(h.signer, append([]byte(OriginalApprovalDomain), b...)))
	if r := h.intent("mac", "admin", b, proof)["receipt"].(Object); r["stage"] != "executed" || len(h.orders) != 1 || !h.orders[0].OriginalDrive {
		t.Fatal("missing scoped approval", r)
	}
	status := func() Object {
		view, err := h.Packet("mac", "admin")
		if err != nil {
			t.Fatal(err)
		}
		return view["duck"].(Object)["pilot"].(Object)
	}
	if status()["originalDrive"] != true {
		t.Fatal("active travel not reflected")
	}
	for range 3 {
		remaining := time.Now().Add(2 * time.Second)
		h.pilot.until = remaining
		h.send("pulse", Object{}, "accepted")
		h.send("drive", Object{}, "executed")
		h.send("drive", Object{"y": .09}, "executed")
		if h.pilot.until != remaining {
			t.Fatal("idle renewal")
		}
		h.send("drive", Object{"turn": .9}, "accepted")
		if time.Until(h.pilot.until) < 119*time.Second {
			t.Fatal("active input did not renew")
		}
		h.send("drive", Object{}, "executed")
	}
	h.pilot.until = time.Now().Add(-time.Millisecond)
	h.CheckMonitor()
	if h.Driving() || status()["released"] != true || status()["notice"] != idleReleased {
		t.Fatal("idle release", status())
	}
	if got := h.intent("mac", "admin", b, proof)["receipt"].(Object)["stage"]; got != "rejected" {
		t.Fatal("old approval reused")
	}
	h.claim()
	if h.orders[len(h.orders)-1].OriginalDrive || status()["originalDrive"] != false {
		t.Fatal("legacy session inherited full travel")
	}
	old := h.pilot.until
	h.send("drive", Object{"x": 1}, "accepted")
	if h.pilot.until != old {
		t.Fatal("legacy duration changed")
	}
	h.send("stop", Object{}, "executed")
}

func TestGamepadRequiresNewScopeAndLiveModels(t *testing.T) {
	h := newHarness(t)
	h.Update(sampleForPad(true, true))
	claim := func(profile, domain, stage string) {
		t.Helper()
		b, _ := h.raw("mac", "claim", Object{"confirm": true, "value": profile})
		proof := hex.EncodeToString(ed25519.Sign(h.signer, append([]byte(domain), b...)))
		if got := h.intent("mac", "admin", b, proof)["receipt"].(Object); got["stage"] != stage {
			t.Fatal(got)
		}
	}
	action := Object{"confirm": true, "value": "ground_pick"}
	claim("gamepad-v377", OriginalApprovalDomain, "rejected")
	claim("kissqy-v377", OriginalApprovalDomain, "executed")
	h.send("action", action, "rejected")
	h.send("stop", Object{}, "executed")
	claim("gamepad-v377", GamepadApprovalDomain, "executed")
	h.send("action", action, "rejected")
	yes, no := true, false
	f := &zero.Feedback{At: time.Now(), IMUReady: true, Policy: "walk", Torque: &yes, Fallen: &no, Lifted: &no,
		Models: map[string]bool{"ground_pick": true, "roulade": true, "play_dead": true}}
	h.feedback = f
	h.send("action", Object{"value": "ground_pick"}, "rejected")
	h.send("action", Object{"value": "kick_right", "confirm": true}, "rejected")
	h.send("action", Object{"value": "torque_off", "confirm": true}, "rejected")
	f.Fallen = &yes
	h.send("action", action, "rejected")
	f.Fallen = nil
	h.send("action", action, "rejected")
	f.Fallen = &no
	h.send("action", action, "accepted")
	f.At = time.Now().Add(-time.Second)
	h.send("action", action, "rejected")
	f.At = time.Now()
	f.TorqueOffPending = &yes
	h.send("action", action, "rejected")
	f.TorqueOffPending = nil
	edge := Object{"confirm": true, "value": "roulade", "enable": true}
	repeat := Object{"confirm": true, "value": "roulade", "enable": false}
	h.send("drive", repeat, "rejected")
	h.send("drive", edge, "accepted")
	h.send("drive", repeat, "accepted")
	h.send("drive", edge, "rejected")
	h.send("drive", Object{}, "executed")
	h.send("drive", repeat, "rejected")
	h.send("drive", edge, "accepted")
	f.Fallen = &yes
	h.send("drive", repeat, "accepted")
	f.Lifted = &yes
	n := len(h.orders)
	h.send("drive", repeat, "rejected")
	if h.Driving() || len(h.orders) != n+1 || h.orders[n].Op != "stop" {
		t.Fatal("pickup must end the lease without forwarding another roll")
	}
	claim("gamepad-v377", GamepadApprovalDomain, "executed")
	f.Fallen, f.Lifted = &no, &no
	h.send("drive", Object{"confirm": true, "value": "play_dead", "enable": true}, "accepted")
	f.Fallen, f.Lifted = &yes, &yes
	h.send("drive", Object{"confirm": true, "value": "play_dead", "enable": false}, "accepted")
	h.send("drive", Object{}, "executed")
	f.Fallen, f.Lifted = &no, &no
	h.Update(sampleForPad(true, false))
	h.send("drive", Object{"confirm": true, "value": "power_hold", "enable": true}, "accepted")
	h.send("drive", Object{}, "executed")
	if h.orders[len(h.orders)-1].Op != "neutral" {
		t.Fatal("interrupted hold produced Select tap")
	}
	h.send("action", Object{"confirm": true, "value": "torque_off"}, "accepted")
	if h.Driving() {
		t.Fatal("session did not end")
	}
	claim("gamepad-v377", GamepadApprovalDomain, "executed")
	h.send("drive", Object{"confirm": true, "value": "power_hold", "enable": true}, "accepted")
	h.pilot.heldSince = time.Now().Add(-2 * time.Second)
	h.refuse = "stop"
	h.send("drive", Object{"confirm": true, "value": "power_hold", "enable": false}, "unknown")
	if h.Driving() || h.pilot.released || h.pilot.notice != zero.BadStop {
		t.Fatal("unconfirmed final release must not report success")
	}
}
