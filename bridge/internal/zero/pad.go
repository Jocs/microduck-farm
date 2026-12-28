package zero

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"time"
)

// Only the observed V377 walking build is eligible. These are conservative
// application admission limits, not a calibration or a battery safety rating.
const PilotFirmware = "65d6914-feetech-ft6-control.141"
const LegacyMaxStick = 0.25

const (
	BadVersion   = "This console or firmware is not supported for local driving."
	BadTelemetry = "Motion feedback is missing or incomplete. Check the original console."
	BadPhase     = "The original console is outside motion control mode."
	StaleMotion  = "Motion feedback is stale. A sample no older than one second is required."
	BadServos    = "The original console did not confirm all 15 servos online."
	BadIMU       = "The original console did not confirm body IMU readiness."
	BadSupply    = "Check servo temperature and voltage on site."
	BadInput     = "Release other inputs and select walking mode in the original console."
	BadPosition  = "Wait for HOME and walking policy feedback."
	BadMode      = "Only walking mode is supported. Check the original console."
	BadReply     = "Original console input was not confirmed."
	BadStop      = "Input release unconfirmed. Check the duck on site."
)

// SupplyFault carries the exact status sample that stopped control. A later
// joint stream sample (or the Bridge's own polling loop) may already differ.
type SupplyFault struct {
	Volts   *float64 `json:"volts"`
	Hottest *float64 `json:"hottest"`
	Causes  []string `json:"causes"`
}

func (*SupplyFault) Error() string { return BadSupply }

func (s Snapshot) SupplyFault() *SupplyFault {
	var causes []string
	switch {
	case s.Volts == nil:
		causes = append(causes, "voltage_unavailable")
	case *s.Volts < 7:
		causes = append(causes, "low_voltage")
	case *s.Volts > 8.5:
		causes = append(causes, "high_voltage")
	}
	switch {
	case s.Hottest == nil:
		causes = append(causes, "temperature_unavailable")
	case *s.Hottest >= 60:
		causes = append(causes, "high_temperature")
	}
	if len(causes) == 0 {
		return nil
	}
	f := &SupplyFault{Causes: causes}
	if s.Volts != nil {
		f.Volts = new(*s.Volts)
	}
	if s.Hottest != nil {
		f.Hottest = new(*s.Hottest)
	}
	return f
}

func (s Snapshot) PilotBlock(ageMS int64, input string) string {
	if s.Version != "1.0.377" || s.Firmware != PilotFirmware {
		return BadVersion
	}
	if s.Problem != "" || !s.Online || s.Age == nil || ageMS < 0 {
		return BadTelemetry
	}
	if s.Mode != "motion" || s.Phase != "control" {
		return BadPhase
	}
	if !s.Fresh || *s.Age+float64(ageMS) > 1000 || s.Motion != nil && s.Motion.SourceAgeMS+float64(ageMS) > 1000 {
		return StaleMotion
	}
	m := s.MotionAt(ageMS)
	if m == nil || m.Homed == nil || m.Policy == nil {
		return BadTelemetry
	}
	if s.Current == nil || *s.Current != 15 || s.Total == nil || *s.Total != 15 {
		return BadServos
	}
	if s.IMU == nil || !*s.IMU {
		return BadIMU
	}
	if s.SupplyFault() != nil {
		return BadSupply
	}
	if m.Controlled == nil || *m.Controlled && input == "" || m.Gamepad == nil || *m.Gamepad ||
		(m.Input != "drive" && !(input == "head" && m.Input == "head")) || m.Active != "none" {
		return BadInput
	}
	if !*m.Homed && *m.Policy {
		return BadPosition
	}
	return ""
}

// The original start button is state-dependent. Never translate a stop into
// start, repeat an edge or issue a toggle against a different starting state.
func (s Snapshot) CanPress(op string) bool {
	if s.Motion == nil || s.Motion.Homed == nil || s.Motion.Policy == nil {
		return false
	}
	h, p := *s.Motion.Homed, *s.Motion.Policy
	switch op {
	case "home":
		return !h && !p
	case "walk":
		return h && !p
	case "hold", "drive", "head", "play_dead", "ground_pick", "roulade", "kick_left", "kick_right", "sit_toggle":
		return h && p
	case "call", "chirp":
		return h
	case "torque_off", "power_hold":
		return h && !p
	}
	return false
}

type Pad struct {
	socket        string
	playStarted   time.Time
	playDone      bool
	originalDrive bool
	probe         *Probe
	client        string
	seq           int64
	used          bool
	owner         string
	input         string
}

func NewPad() *Pad { return newPad(New()) }

// Holding distinguishes an actual webpad press from a stateless named
// action, and tells the monitor when the finite play-dead hold is over.
func (p *Pad) Holding() bool { return p.used && !p.playDone }

func newPad(p *Probe) *Pad {
	var id [16]byte
	rand.Read(id[:])
	// A scoped close must be able to overtake a cancelled request. The upstream
	// input lane rejects a late lower sequence from the same client.
	p.client.Transport.(*http.Transport).MaxConnsPerHost = 2
	return &Pad{socket: "/run/robotd.sock", probe: p, client: hex.EncodeToString(id[:])}
}

type padAck struct {
	Accepted  bool
	Available *bool
	Real      *bool  `json:"real_connected"`
	Active    *bool  `json:"input_active"`
	Mode      string `json:"input_mode"`
	Owner     string
	Drive     string `json:"drive_mode"`
	Warning   string
	HoldMS    int `json:"play_dead_hold_ms"`
}

func (a padAck) clear() bool {
	return a.Accepted && a.Available != nil && *a.Available && a.Real != nil && !*a.Real &&
		a.Active != nil && !*a.Active && a.Owner == "" && a.Mode == "drive"
}

type axes struct {
	LX float64 `json:"lx"`
	LY float64 `json:"ly"`
	RX float64 `json:"rx"`
	RY float64 `json:"ry"`
	LT float64 `json:"lt"`
	RT float64 `json:"rt"`
	DX float64 `json:"dx"`
	DY float64 `json:"dy"`
}
type frame struct {
	Axes    axes     `json:"axes"`
	Buttons []string `json:"buttons"`
}

func (p *Pad) send(ctx context.Context, op string, f *frame) (padAck, error) {
	var a padAck
	p.seq++
	body := map[string]any{"client": p.client, "seq": p.seq}
	path := "control"
	switch op {
	case "release":
		path = "release"
	case "connect", "get_drive_mode":
		body["action"] = op
	case "sit_toggle", "kick_left":
		// Fixed operations only. The caller cannot supply a skill name.
		body["action"], body["skill"] = "skill", op
	case "webpad_state":
		if f == nil {
			return a, errors.New(BadReply)
		}
		body["action"] = op
		body["frame"] = f
	default:
		return a, errors.New(BadReply)
	}
	b, e := json.Marshal(body)
	if e != nil {
		return a, errors.New(BadReply)
	}
	req, e := http.NewRequestWithContext(ctx, http.MethodPost, p.probe.base+path, bytes.NewReader(b))
	if e != nil {
		return a, errors.New(BadReply)
	}
	req.Header.Set("Content-Type", "application/json")
	r, e := p.probe.client.Do(req)
	if e != nil {
		return a, errors.New(BadReply)
	}
	defer r.Body.Close()
	b, e = io.ReadAll(io.LimitReader(r.Body, limit+1))
	if r.StatusCode != http.StatusOK || e != nil || len(b) > limit || json.Unmarshal(b, &a) != nil || !a.Accepted || ctx.Err() != nil {
		return padAck{}, errors.New(BadReply)
	}
	return a, nil
}

func (p *Pad) position(ctx context.Context, op string) error {
	started := time.Now()
	s := p.probe.Sample(ctx)
	if block := s.PilotBlock(time.Since(started).Milliseconds(), ""); block != "" {
		if block == BadSupply {
			return s.SupplyFault()
		}
		return errors.New(block)
	}
	if op != "claim" && !s.CanPress(op) {
		return errors.New(BadPosition)
	}
	return nil
}
func (p *Pad) Prepare(ctx context.Context, originalDrive bool) error {
	if err := p.position(ctx, "claim"); err != nil {
		return err
	}
	a, err := p.send(ctx, "connect", nil)
	if err != nil || !a.clear() {
		return errors.New(BadInput)
	}
	if err := p.walkMode(ctx); err != nil {
		return err
	}
	p.originalDrive = originalDrive
	return nil
}

func (p *Pad) walkMode(ctx context.Context) error {
	a, err := p.send(ctx, "get_drive_mode", nil)
	if err != nil || a.Drive != "walk" || a.Warning != "" {
		return errors.New(BadMode)
	}
	return nil
}

// V377 routes these one-shot actions through the same sequence and
// input arbiter as its gamepad. They never take a held webpad lease.
func (p *Pad) namedAction(ctx context.Context, op string) error {
	var catalog struct {
		BuiltIn []string `json:"built_in"`
		Skills  []struct{ Name string }
	}
	if p.probe.read(ctx, "skills", &catalog) != nil {
		return ErrBinding
	}
	listed := 0
	for _, skill := range catalog.Skills {
		if skill.Name == op {
			listed++
		}
	}
	builtIn := 0
	for _, name := range catalog.BuiltIn {
		if name == op {
			builtIn++
		}
	}
	switch op {
	case "sit_toggle":
		if builtIn != 1 || listed != 0 {
			return ErrBinding
		}
	case "kick_left":
		if listed != 1 || builtIn != 0 {
			return ErrBinding
		}
	default:
		return ErrBinding
	}
	// If the reply is lost, a scoped release must still be attempted.
	p.used = true
	a, err := p.send(ctx, op, nil)
	if err != nil || !a.clear() {
		return errors.New(BadReply)
	}
	p.used = false
	return nil
}

// A nonzero stick samples ownership on every response. Never prime a claim
// with a frame, never expose arbitrary button names or axes to callers.
func (p *Pad) Input(ctx context.Context, op string, x, y, turn, pitch float64) error {
	if p.used && p.input != op {
		return errors.New(BadInput)
	}
	if !p.used {
		// V377 can switch between walk and roller while the sticks are idle.
		// Recheck on every fresh press before interpreting either stick.
		if err := p.walkMode(ctx); err != nil {
			return err
		}
		if err := p.position(ctx, op); err != nil {
			return err
		}
	}
	f := frame{Buttons: []string{}}
	mode := "drive"
	switch op {
	case "drive":
		if !ValidAxes(x, y, turn, 0) || pitch != 0 {
			return errors.New(BadInput)
		}
		// V377 desktop uses independent per-axis travel. Its own parser
		// applies the 0.1 dead zone and maps each axis to a velocity.
		scale := 1.0
		if !p.originalDrive {
			scale = LegacyMaxStick / math.Max(1, math.Sqrt(x*x+y*y+turn*turn))
		}
		f.Axes = axes{LX: x * scale, LY: -y * scale, RX: turn * scale}
	case "head":
		if !ValidAxes(x, y, turn, pitch) {
			return errors.New(BadInput)
		}
		mode = "head"
		if !p.used {
			// V377 resets to drive on an owner-scoped close. Check the mode
			// change before sending any nonzero head axis.
			if err := p.push(ctx, frame{Buttons: []string{"y"}}, mode); err != nil {
				return err
			}
		}
		f.Axes = axes{LX: x * .2, LY: -y * .2, RX: turn * .2, RY: -pitch * .2}
	case "chirp", "call":
		if x != 0 || y != 0 || turn != 0 || pitch != 0 {
			return errors.New(BadInput)
		}
		if op == "chirp" {
			f.Axes.RT = .5
		} else {
			f.Axes.LT = .5
		}
	case "ground_pick", "roulade", "kick_left", "kick_right", "sit_toggle", "play_dead", "torque_off", "power_hold":
		if !p.originalDrive || x != 0 || y != 0 || turn != 0 || pitch != 0 {
			return errors.New(BadInput)
		}
		if p.used && op != "roulade" && op != "play_dead" && op != "power_hold" {
			return errors.New(BadInput)
		}
		if binding, ok := mappings[op]; ok {
			if !p.used {
				switch checkBinding(ctx, p.socket, op) {
				case unavailable:
					return ErrBinding
				case namedSkill:
					return p.namedAction(ctx, op)
				}
			}
			if op == "sit_toggle" {
				f.Axes.DY = 1
			} else {
				f.Buttons = []string{binding.button}
			}
		} else if op == "play_dead" {
			// V377 starts this skill on a short left press followed by a
			// neutral frame. Only renew zero speed until the handoff to Walk.
			if p.used && (p.playDone || time.Since(p.playStarted) >= 5200*time.Millisecond) {
				p.playDone = true
				return nil
			}
			if !p.used {
				if err := p.push(ctx, frame{Axes: axes{DX: -1}, Buttons: []string{}}, mode); err != nil {
					return err
				}
			}
		} else {
			f.Buttons = []string{"select"}
			if op == "torque_off" {
				// Only a deliberate release edge after explicit confirmation
				// triggers torque release. Cancellation uses scoped close instead.
				if err := p.push(ctx, f, mode); err != nil {
					return err
				}
				a, err := p.send(ctx, "webpad_state", &frame{Buttons: []string{}})
				if err != nil || !a.clear() {
					return errors.New(BadReply)
				}
				p.used = false
				return nil
			}
		}
	case "home", "walk", "hold":
		if p.used || x != 0 || y != 0 || turn != 0 || pitch != 0 {
			return errors.New(BadPosition)
		}
		f.Buttons = []string{"start"}
	default:
		return errors.New(BadInput)
	}
	if err := p.push(ctx, f, mode); err != nil {
		return err
	}
	p.input = op
	return nil
}
func (p *Pad) push(ctx context.Context, f frame, mode string) error {
	if ctx.Err() != nil {
		return errors.New(BadReply)
	}
	p.used = true
	a, err := p.send(ctx, "webpad_state", &f)
	// ZERO may auto-release an idle webpad on the last neutral frame.
	// Never start a second press after a confirmed end of this hold.
	if err == nil && p.input == "play_dead" && a.clear() && time.Since(p.playStarted) >= 5*time.Second {
		p.playDone = true
		return nil
	}
	if err != nil || a.Available == nil || !*a.Available || a.Real == nil || *a.Real ||
		a.Active == nil || !*a.Active || a.Mode != mode || a.Owner == "" || (p.owner != "" && a.Owner != p.owner) {
		return errors.New(BadReply)
	}
	if f.Axes == (axes{}) && len(f.Buttons) == 0 && p.input != "play_dead" {
		if a.HoldMS != 5200 {
			return errors.New(BadReply)
		}
		p.playStarted = time.Now()
		p.playDone = false
	}
	p.owner = a.Owner
	return nil
}
func ValidAxes(x, y, turn, pitch float64) bool {
	return math.Abs(x) <= 1 && math.Abs(y) <= 1 && math.Abs(turn) <= 1 && math.Abs(pitch) <= 1 && (x != 0 || y != 0 || turn != 0 || pitch != 0)
}

// The close receipt confirms only the release of this webpad input. There
// is no measured velocity or braking confirmation in V377's response.
func (p *Pad) Release(ctx context.Context) error {
	if !p.used {
		return nil
	}
	a, err := p.send(ctx, "release", nil)
	if err != nil || !a.clear() {
		return errors.New(BadStop)
	}
	p.used = false
	p.playDone = false
	p.input = ""
	return nil
}
func (p *Pad) Close() { p.probe.client.CloseIdleConnections() }
