package zero

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// This fixture has no actuator or route to a ZERO. It implements just the
// V377 mobile webpad contract, including shared sequencing across close/state.
type consoleFixture struct {
	sync.Mutex
	homed, policy, pad, owned, refuse, roller, failClose bool
	extra                                                bool
	catalog                                              string
	skills                                               []string
	holdMS                                               int
	lowVoltage                                           bool
	mode, client                                         string
	seq                                                  int
	inputs                                               []frame
	closes                                               int
}

func (f *consoleFixture) server(t *testing.T) *Pad {
	t.Helper()
	f.mode = "drive"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.Lock()
		defer f.Unlock()
		if r.Method == "GET" {
			switch r.URL.Path {
			case "/health":
				fmt.Fprint(w, `{"version":"1.0.377","ready":true}`)
			case "/hello":
				http.SetCookie(w, &http.Cookie{Name: "test", Value: "local"})
				fmt.Fprint(w, "{}")
			case "/skills":
				if f.catalog != "" {
					fmt.Fprint(w, f.catalog)
				} else {
					fmt.Fprint(w, `{"skills":[]}`)
				}
			case "/status":
				volts := 7.42
				if f.lowVoltage {
					volts = 6.99
				}
				fmt.Fprintf(w, `{"online":true,"firmware":"%s","mode":"motion","phase":"control","servo_sample_age_ms":20,"servo_sample_fresh":true,"servo_online":15,"servo_total":15,"imu_ready":true,"battery_v":%v,"hottest_servo_c":32,"controlled":%t,"physical_gamepad":%t,"input_mode":"%s","behavior_motion":{"homed":%t,"policy_enabled":%t,"mode":"motion","phase":"control","active":"none"}}`, PilotFirmware, volts, f.owned, f.pad, f.mode, f.homed, f.policy)
			default:
				t.Error("unexpected GET")
			}
			return
		}
		if cookie, err := r.Cookie("test"); err != nil || cookie.Value != "local" || r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" {
			t.Error("invalid local session")
			w.WriteHeader(403)
			return
		}
		var v struct {
			Action, Client, Skill string
			Seq                   int
			Frame                 *frame
		}
		d := json.NewDecoder(r.Body)
		d.DisallowUnknownFields()
		if d.Decode(&v) != nil || len(v.Client) != 32 || v.Seq <= f.seq || f.client != "" && f.client != v.Client {
			t.Error("wrong sequence or client")
			w.WriteHeader(409)
			return
		}
		f.client = v.Client
		f.seq = v.Seq
		if v.Skill != "" && v.Action != "skill" {
			t.Error("unexpected skill")
		}
		switch {
		case r.URL.Path == "/control" && v.Action == "skill" && v.Frame == nil && f.extra && (v.Skill == "sit_toggle" || v.Skill == "kick_left"):
			f.skills = append(f.skills, v.Skill)
			if f.refuse {
				fmt.Fprint(w, `{"accepted":false}`)
				return
			}
		case r.URL.Path == "/control" && v.Action == "connect":
		case r.URL.Path == "/control" && v.Action == "get_drive_mode":
			mode := "walk"
			if f.roller {
				mode = "roller"
			}
			fmt.Fprintf(w, `{"accepted":true,"drive_mode":"%s"}`, mode)
			return
		case r.URL.Path == "/control" && v.Action == "webpad_state" && v.Frame != nil:
			if f.refuse {
				fmt.Fprint(w, `{"accepted":false}`)
				return
			}
			f.owned = true
			f.inputs = append(f.inputs, *v.Frame)
			if v.Frame.Buttons == nil {
				t.Error("missing button list")
			}
			if f.extra && v.Frame.Axes == (axes{}) && len(v.Frame.Buttons) == 0 {
				prev := f.inputs[len(f.inputs)-2]
				if len(prev.Buttons) == 1 && prev.Buttons[0] == "select" {
					f.owned = false
				}
				if prev.Axes.DX == -1 {
					ms := f.holdMS
					if ms == 0 {
						ms = 5200
					}
					fmt.Fprintf(w, `{"accepted":true,"available":true,"real_connected":false,"input_mode":"drive","input_active":true,"owner":"local-owner","play_dead_hold_ms":%d}`, ms)
					return
				}
			}
			for _, b := range v.Frame.Buttons {
				switch b {
				case "start":
					if f.homed {
						f.policy = !f.policy
					} else {
						f.homed = true
					}
				case "y":
					f.mode = "head"
				case "a", "x", "rb", "select":
					if !f.extra {
						t.Error("unexpected extended button")
					}
				default:
					t.Error("unauthorized button")
				}
			}
		case r.URL.Path == "/release" && v.Action == "" && v.Frame == nil:
			f.closes++
			if f.failClose {
				fmt.Fprint(w, `{"accepted":true,"available":false}`)
				return
			}
			f.mode = "drive"
			f.owned = false
		default:
			t.Errorf("unexpected request %q", r.URL.Path)
			w.WriteHeader(403)
			return
		}
		owner := ""
		if f.owned {
			owner = "local-owner"
		}
		fmt.Fprintf(w, `{"accepted":true,"available":true,"real_connected":%t,"input_mode":%q,"input_active":%t,"owner":%q}`, f.pad, f.mode, f.owned, owner)
	}))
	t.Cleanup(server.Close)
	p := newPad(newProbe(server.URL + "/"))
	// A macOS AF_UNIX path is too short for t.TempDir plus subtest names.
	dir, err := os.MkdirTemp("", "farm-pad-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	p.socket = filepath.Join(dir, "stub.sock")
	t.Cleanup(p.Close)
	return p
}
func TestV377WebpadFrames(t *testing.T) {
	var f consoleFixture
	p := f.server(t)
	ctx := t.Context()
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	must(p.Prepare(ctx, false))
	if len(f.inputs) > 0 || f.closes != 0 {
		t.Fatal("arming emitted a frame")
	}
	if p.Input(ctx, "drive", 0, 1, 0, 0) == nil {
		t.Fatal("walking before HOME")
	}
	for _, op := range []string{"home", "walk"} {
		must(p.Input(ctx, op, 0, 0, 0, 0))
		must(p.Release(ctx))
		if p.Input(ctx, op, 0, 0, 0, 0) == nil {
			t.Fatal("repeated a state-dependent toggle")
		}
	}
	must(p.Input(ctx, "drive", 1, 1, -1, 0))
	must(p.Input(ctx, "drive", 0, 1, 0, 0))
	must(p.Release(ctx))
	before := len(f.inputs)
	must(p.Input(ctx, "head", 1, -1, 1, -1))
	must(p.Input(ctx, "head", -1, 0, 0, 0))
	must(p.Release(ctx))
	must(p.Input(ctx, "call", 0, 0, 0, 0))
	must(p.Release(ctx))
	must(p.Input(ctx, "chirp", 0, 0, 0, 0))
	must(p.Release(ctx))
	must(p.Input(ctx, "hold", 0, 0, 0, 0))
	must(p.Release(ctx))
	f.Lock()
	defer f.Unlock()
	if f.policy || !f.homed || f.owned || f.closes != 7 || len(f.inputs) != 10 {
		t.Fatalf("wrong final state: %v %v %v %d %d", f.policy, f.homed, f.owned, f.closes, len(f.inputs))
	}
	walk := f.inputs[2].Axes
	if walk.LX < 0 || walk.LY >= 0 || walk.RX >= 0 || math.Sqrt(walk.LX*walk.LX+walk.LY*walk.LY+walk.RX*walk.RX) > LegacyMaxStick+1e-8 || f.inputs[3].Axes != (axes{LY: -LegacyMaxStick}) {
		t.Fatal("walking axes or cap")
	}
	if f.inputs[before].Buttons[0] != "y" || f.inputs[before].Axes != (axes{}) || f.inputs[before+1].Axes != (axes{LX: .2, LY: .2, RX: .2, RY: .2}) || len(f.inputs[before+2].Buttons) > 0 {
		t.Fatal("head mode change")
	}
	if f.inputs[7].Axes.LT != .5 || f.inputs[8].Axes.RT != .5 {
		t.Fatal("trigger mapping")
	}
}
func TestSupplyTripLimitsAndFirstPress(t *testing.T) {
	for _, v := range []float64{7, 8.5} {
		if fault := (Snapshot{Volts: &v, Hottest: new(59.99)}).SupplyFault(); fault != nil {
			t.Fatal("boundary blocked", v)
		}
	}
	if fault := (Snapshot{}).SupplyFault(); fault == nil || !slices.Equal(fault.Causes, []string{"voltage_unavailable", "temperature_unavailable"}) {
		t.Fatal("missing readings not distinguished")
	}
	f := &consoleFixture{homed: true, policy: true}
	p := f.server(t)
	if err := p.Prepare(t.Context(), true); err != nil {
		t.Fatal(err)
	}
	f.Lock()
	f.lowVoltage = true
	f.Unlock()
	err := p.Input(t.Context(), "play_dead", 0, 0, 0, 0)
	var fault *SupplyFault
	if !errors.As(err, &fault) || fault.Volts == nil || *fault.Volts != 6.99 ||
		!slices.Equal(fault.Causes, []string{"low_voltage"}) || len(f.inputs) > 0 {
		t.Fatal("expected a rejected press with the original sample", err)
	}
}

func TestPadRefusesMissingEvidence(t *testing.T) {
	for _, tt := range []struct {
		name string
		f    *consoleFixture
	}{{"gamepad", &consoleFixture{pad: true}}, {"occupied", &consoleFixture{owned: true}}, {"roller", &consoleFixture{roller: true}}} {
		t.Run(tt.name, func(t *testing.T) {
			p := tt.f.server(t)
			if p.Prepare(t.Context(), false) == nil || len(tt.f.inputs) > 0 {
				t.Fatal("unsafe admission")
			}
		})
	}
	var f consoleFixture
	p := f.server(t)
	if p.Prepare(t.Context(), false) != nil {
		t.Fatal("prepare")
	}
	for _, op := range []string{"select", "skill", "shutdown", "set_drive_mode", "webpad_state", "unload"} {
		if p.Input(t.Context(), op, 0, 0, 0, 0) == nil {
			t.Fatal(op)
		}
	}
	f.Lock()
	f.refuse = true
	f.failClose = true
	f.Unlock()
	if p.Input(t.Context(), "home", 0, 0, 0, 0) == nil || p.Release(t.Context()) == nil {
		t.Fatal("false positive receipt")
	}
}

func TestModeChangeBetweenPresses(t *testing.T) {
	f := consoleFixture{homed: true, policy: true}
	p := f.server(t)
	ctx := t.Context()
	if p.Prepare(ctx, false) != nil || p.Input(ctx, "drive", 0, 1, 0, 0) != nil || p.Release(ctx) != nil {
		t.Fatal("initial walking input")
	}
	f.Lock()
	f.roller = true
	f.Unlock()
	for _, op := range []string{"drive", "head", "hold", "chirp"} {
		if err := p.Input(ctx, op, 0, 1, 0, 0); err == nil || err.Error() != BadMode || len(f.inputs) != 1 {
			t.Fatal("mode changed while the sticks were centered", op, err)
		}
	}
}
func TestNoPadRedirectOrRetry(t *testing.T) {
	var mu sync.Mutex
	n := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		n++
		http.Redirect(w, r, "/other", http.StatusTemporaryRedirect)
	}))
	defer srv.Close()
	p := newPad(newProbe(srv.URL + "/"))
	defer p.Close()
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	if _, err := p.send(ctx, "connect", nil); err == nil {
		t.Fatal("redirect accepted")
	}
	mu.Lock()
	defer mu.Unlock()
	if n != 1 {
		t.Fatal("request followed or retried")
	}
}

func TestOriginalIndependentTravel(t *testing.T) {
	f := consoleFixture{homed: true, policy: true}
	p := f.server(t)
	ctx := t.Context()
	if err := p.Prepare(ctx, true); err != nil {
		t.Fatal(err)
	}
	if len(f.inputs) != 0 {
		t.Fatal("claim must be idle")
	}
	for _, v := range []axes{{LY: -1}, {LY: 1}, {LX: -1}, {LX: 1}, {RX: -1}, {RX: 1}, {LX: .65, LY: -.75, RX: .9}, {LX: 1, LY: -1, RX: -1}} {
		if err := p.Input(ctx, "drive", v.LX, -v.LY, v.RX, 0); err != nil {
			t.Fatal(err)
		}
		if got := f.inputs[len(f.inputs)-1]; got.Axes != v || len(got.Buttons) != 0 {
			t.Fatalf("got %+v for %+v", got, v)
		}
		if err := p.Release(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if f.closes != len(f.inputs) {
		t.Fatal("missing center")
	}
	for _, x := range []float64{-1.001, 1.01, math.Inf(1), math.NaN()} {
		if p.Input(ctx, "drive", x, 0, 0, 0) == nil {
			t.Fatal("out-of-range travel", x)
		}
	}
	if err := p.Input(ctx, "head", 1, 1, -1, 1); err != nil {
		t.Fatal(err)
	}
	if got := f.inputs[len(f.inputs)-1].Axes; got != (axes{LX: .2, LY: -.2, RX: -.2, RY: -.2}) {
		t.Fatal("head travel changed", got)
	}
	if err := p.Release(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestGamepadSkillRequiresExplicitPosture(t *testing.T) {
	yes, no := true, false
	f := Feedback{IMUReady: true, Policy: "walk", Torque: &yes, Models: map[string]bool{
		"ground_pick": true, "kick_right": true, "kick_left": true, "sitstand": true, "roulade": true, "play_dead": true,
	}}
	for _, state := range []struct {
		name           string
		fallen, lifted *bool
		canStart       bool
		canKeepRolling bool
	}{
		{"upright", &no, &no, true, true},
		{"tipped", &yes, &no, false, true},
		{"picked up", &no, &yes, false, false},
		{"unknown pickup", &no, nil, false, false},
		{"unknown fall", nil, &no, false, false},
	} {
		f.Fallen, f.Lifted = state.fallen, state.lifted
		for _, op := range []string{"ground_pick", "kick_left", "kick_right", "sit_toggle", "roulade", "play_dead"} {
			if f.AllowsButton(op, false) != state.canStart {
				t.Errorf("%s: unexpected permission to start %s", state.name, op)
			}
		}
		if f.AllowsButton("roulade", true) != state.canKeepRolling {
			t.Errorf("%s: unexpected X continuation permission", state.name)
		}
		if !f.AllowsButton("play_dead", true) {
			t.Errorf("%s: interrupted zero-speed hold", state.name)
		}
	}
}

func TestGamepadEdgesAndScopedClose(t *testing.T) {
	f := consoleFixture{extra: true, homed: true, policy: true}
	p := f.server(t)
	ctx := t.Context()
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	listener := serveBindings(t, p, `{"id":1,"result":{"bindings":[{"button":"a","skill":"ground_pick"},{"button":"x","skill":"roulade"},{"button":"rb","skill":"kick_right"},{"button":"dpad_down","skill":"sit_toggle"}]}}`)
	must(p.Prepare(ctx, true))
	push := func(op string) { t.Helper(); must(p.Input(ctx, op, 0, 0, 0, 0)) }
	for op, key := range map[string]string{"ground_pick": "a", "roulade": "x", "kick_right": "rb"} {
		push(op)
		got := f.inputs[len(f.inputs)-1]
		if len(got.Buttons) != 1 || got.Buttons[0] != key || got.Axes != (axes{}) {
			t.Fatal(op, got)
		}
		must(p.Release(ctx))
	}
	push("sit_toggle")
	if f.inputs[len(f.inputs)-1].Axes != (axes{DY: 1}) {
		t.Fatal("wrong sit edge")
	}
	must(p.Release(ctx))
	push("play_dead")
	push("play_dead")
	if f.inputs[4].Axes.DX != -1 || f.inputs[5].Axes != (axes{}) || f.inputs[6].Axes != (axes{}) {
		t.Fatal("missing zero hold")
	}
	must(p.Release(ctx))
	listener.Close()
	if p.Input(ctx, "ground_pick", 0, 0, 0, 0) == nil || len(f.inputs) != 7 {
		t.Fatal("missing binding accepted")
	}
	f.Lock()
	f.policy = false
	f.Unlock()
	push("power_hold")
	must(p.Release(ctx))
	if len(f.inputs) != 8 || f.inputs[7].Buttons[0] != "select" {
		t.Fatal("cancel must close, never tap")
	}
	push("torque_off")
	if len(f.inputs) != 10 || f.inputs[8].Buttons[0] != "select" || len(f.inputs[9].Buttons) != 0 || f.owned {
		t.Fatal("missing explicit release")
	}
}

func serveBindings(t *testing.T, p *Pad, reply string) net.Listener {
	listener, err := net.Listen("unix", p.socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	go func() {
		for {
			c, err := listener.Accept()
			if err != nil {
				return
			}
			b, err := bufio.NewReader(c).ReadString('\n')
			if err != nil || b != `{"jsonrpc":"2.0","method":"pad.bindings","params":{},"id":1}`+"\n" {
				t.Error("unexpected binding request")
			}
			fmt.Fprintln(c, reply)
			c.Close()
		}
	}()
	return listener
}

// The shipping V377 PadParams::BUTTONS omits dpad_down even on the HD1910.
const stockBindings = `{"id":1,"result":{"bindings":[{"button":"a","skill":"ground_pick"},{"button":"b","skill":""},{"button":"x","skill":"roulade"},{"button":"y","skill":""},{"button":"lb","skill":"kick_left"},{"button":"rb","skill":"kick_right"}]}}`
const stockSkills = `{"built_in":["ground_pick","sit_toggle"],"skills":[{"name":"kick_left"},{"name":"kick_right"},{"name":"play_dead"}]}`

func TestStockV377NamedSkills(t *testing.T) {
	for _, tc := range []struct {
		name, op, bindings, catalog string
		allowed                     bool
	}{
		{"sit", "sit_toggle", stockBindings, stockSkills, true},
		{"left", "kick_left", stockBindings, stockSkills, true},
		{"absent built in", "sit_toggle", stockBindings, `{"built_in":[]}`, false},
		{"not built in", "sit_toggle", stockBindings, `{"skills":[{"name":"sit_toggle"}]}`, false},
		{"shadowing", "sit_toggle", stockBindings, `{"built_in":["sit_toggle"],"skills":[{"name":"sit_toggle"}]}`, false},
		{"unknown mapping", "sit_toggle", strings.Replace(stockBindings, "lb", "other", 1), stockSkills, false},
		{"duplicate", "sit_toggle", strings.Replace(stockBindings, "lb", "a", 1), stockSkills, false},
		{"explicit conflict", "sit_toggle", strings.Replace(stockBindings, "]}", `,{"button":"dpad_down","skill":"another"}]}`, 1), stockSkills, false},
		{"incomplete", "sit_toggle", `{"id":1,"result":{"bindings":[]}}`, stockSkills, false},
		{"changed LB", "kick_left", strings.Replace(stockBindings, "kick_left", "kick_right", 1), stockSkills, false},
		{"missing LB skill", "kick_left", stockBindings, `{"built_in":["kick_left"]}`, false},
		{"LB mapping error", "kick_left", strings.Replace(stockBindings, `"lb"`, `"lb","error":"invalid"`, 1), stockSkills, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := consoleFixture{extra: true, homed: true, policy: true, catalog: tc.catalog}
			p := f.server(t)
			serveBindings(t, p, tc.bindings)
			if err := p.Prepare(t.Context(), true); err != nil {
				t.Fatal(err)
			}
			err := p.Input(t.Context(), tc.op, 0, 0, 0, 0)
			if tc.allowed {
				if err != nil || len(f.skills) != 1 || f.skills[0] != tc.op {
					t.Fatal("wrong action", err, f.skills)
				}
			} else if !errors.Is(err, ErrBinding) || len(f.skills) != 0 {
				t.Fatal("preflight did not reject", err, f.skills)
			}
			if p.used || p.Release(t.Context()) != nil || f.owned || len(f.inputs) != 0 || f.closes != 0 {
				t.Fatal("unexpected webpad input or release")
			}
		})
	}
}

func TestNamedActionReceiptFailureIsNotPreflightRejection(t *testing.T) {
	f := consoleFixture{extra: true, homed: true, policy: true, catalog: stockSkills, refuse: true}
	p := f.server(t)
	serveBindings(t, p, stockBindings)
	if err := p.Prepare(t.Context(), true); err != nil {
		t.Fatal(err)
	}
	if err := p.Input(t.Context(), "sit_toggle", 0, 0, 0, 0); err == nil || errors.Is(err, ErrBinding) || !p.used {
		t.Fatal("uncertain receipt lost")
	}
	if p.Release(t.Context()) != nil || f.closes != 1 || len(f.skills) != 1 {
		t.Fatal("missing scoped release or action retried")
	}
}

func TestPostureAndPlayDeadHold(t *testing.T) {
	yes, no := true, false
	fb := Feedback{Torque: &yes, IMUReady: true, Fallen: &no, Lifted: &no, Models: map[string]bool{"sitstand": true, "play_dead": true, "kick_left": true}}
	for _, policy := range []string{"stand", "walk", "sit", "rise", "play_dead", "kick_left", ""} {
		fb.Policy = policy
		upright := policy == "walk" || policy == "stand"
		if fb.AllowsButton("play_dead", false) != upright || fb.AllowsButton("kick_left", false) != upright ||
			fb.AllowsButton("sit_toggle", false) != (upright || policy == "sit") {
			t.Fatalf("bad posture gate %s", policy)
		}
	}
	for _, hold := range []int{5200, 4900} {
		f := consoleFixture{extra: true, homed: true, policy: true, holdMS: hold}
		p := f.server(t)
		if err := p.Prepare(t.Context(), true); err != nil {
			t.Fatal(err)
		}
		press := func() error { return p.Input(t.Context(), "play_dead", 0, 0, 0, 0) }
		if err := press(); (err == nil) != (hold == 5200) {
			t.Fatalf("hold receipt %d: %v", hold, err)
		}
		if len(f.inputs) != 2 || f.inputs[0].Axes != (axes{DX: -1}) || f.inputs[1].Axes != (axes{}) {
			t.Fatal("expected short left, neutral")
		}
		if hold == 5200 {
			if err := press(); err != nil || len(f.inputs) != 3 || f.inputs[2].Axes != (axes{}) {
				t.Fatal("zero renewal failed")
			}
			p.playStarted = time.Now().Add(-5300 * time.Millisecond)
			if err := press(); err != nil || len(f.inputs) != 3 {
				t.Fatal("late hold started another action")
			}
		}
		if p.Release(t.Context()) != nil || f.closes != 1 {
			t.Fatal("missing play dead release")
		}
	}
}
