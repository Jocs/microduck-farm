package farm

import (
	"crypto/ed25519"
	"crypto/subtle"
	"encoding/hex"
	"math"
	"time"

	"microduckfarm.dev/bridge/internal/guard"
	"microduckfarm.dev/bridge/internal/zero"
)

const ApprovalDomain = "microduck-farm/local-pilot/v1\n"

// A client which approved the old 25% limit must never sign for native travel
// or an activity-based lease, even when talking to a newer Bridge.
const OriginalApprovalDomain = "microduck-farm/local-pilot/v2/kissqy-v377\n"
const GamepadApprovalDomain = "microduck-farm/local-pilot/v3/gamepad-v377\n"
const LeftKickApprovalDomain = "microduck-farm/local-pilot/v4/gamepad-v377-lb\n"
const controlLife = 2 * time.Minute
const heartbeat = 850 * time.Millisecond
const pendingLife = 4 * time.Second
const (
	needApproval  = "Confirm control on this device."
	inputReleased = "Farm input released. Verify the duck on site."
	idleReleased  = "Two minutes idle. Farm input released. Verify the duck on site."
	ownerLost     = "Local control ended. Authorize again on site."
	noFeedback    = "State change not confirmed. Check the original console."
	notSupported  = "This input is unavailable for local hardware."
	noActivePress = "No active button press to renew."
)

type monitor interface{ Do(guard.Order) guard.Reply }

// A protective exit always requires on-site inspection. InputReleased only
// describes the monitor's outcome, never the physical speed or a normal exit.
type supplyTrip struct {
	zero.SupplyFault
	InputReleased bool `json:"inputReleased"`
}

type pilot struct {
	monitor                            monitor
	public                             ed25519.PublicKey
	admin                              string
	sid, lease, input, pending, notice string
	pendingID, completed               string
	releasedInput                      string
	released                           bool
	trip                               *supplyTrip
	originalDrive, gamepad, leftKick   bool
	heldSince                          time.Time
	until, lastPulse, pressed, changed time.Time
}

func (s *State) ConfigurePilot(m monitor, admin, public string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	pub, err := hex.DecodeString(public)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		pub = nil
	}
	s.pilot = &pilot{monitor: m, admin: admin, public: pub}
}
func (s *State) manager(key string) bool {
	return s.pilot != nil && key != "" && subtle.ConstantTimeCompare([]byte(key), []byte(s.pilot.admin)) == 1
}
func (s *State) driving() bool { return s.pilot != nil && s.pilot.sid != "" }
func (s *State) Driving() bool { s.mu.Lock(); defer s.mu.Unlock(); return s.driving() }

func (s *State) describePilot(d Object, sid, key string) {
	p := s.pilot
	if p == nil {
		return
	}
	public := s.pilotPublic(key)
	own := public != nil && p.sid == sid && sid != ""
	if s.driving() {
		d["owner"] = "occupied"
		if own {
			d["owner"] = sid
		}
		if d["external"] == "Original console" && p.input != "" {
			d["external"] = ""
		}
	}
	if (s.manager(key) || s.pairedLocal(key)) && s.pairing.file != "" {
		devices := []Object{}
		for _, g := range s.pairing.grants {
			devices = append(devices, Object{"id": g.id(), "platform": g.Platform, "self": g.matches(key)})
		}
		d["pairedDevices"] = devices
		d["phonePaired"] = len(devices) > 0
	}
	if !s.manager(key) && public == nil {
		return
	}
	block := s.latest.PilotBlock(time.Since(s.sampled).Milliseconds(), p.input)
	if own {
		block = s.pilotBlock()
	}
	if public == nil {
		block = "Enable on-site controls when installing Bridge from this Mac."
	}
	if s.driving() && !own {
		block = "Another session is driving."
	}
	g := s.controller(key)
	status := Object{"paired": g != nil, "ios": g != nil && g.Platform == "iOS", "enrolled": public != nil, "blocked": block, "notice": p.notice, "released": p.released,
		"originalDrive": !s.driving() || p.originalDrive,
		"pending":       p.pending, "input": p.input, "remainingMs": max(int64(0), time.Until(p.until).Milliseconds())}
	status["gamepad"] = !s.driving() || p.gamepad
	status["leftKick"] = !s.driving() || p.leftKick
	if p.trip != nil {
		status["supplyTrip"] = p.trip
	}
	if own && p.gamepad {
		feedback := s.liveFeedback()
		buttons := []string{}
		for _, op := range []string{"ground_pick", "sit_toggle", "kick_left", "kick_right", "roulade", "play_dead", "torque_off", "power_hold"} {
			if (op != "kick_left" || p.leftKick) && s.latest.CanPress(op) && feedback.AllowsButton(op, p.input == op) {
				buttons = append(buttons, op)
			}
		}
		status["padSkills"] = buttons
	}
	d["pilot"] = status
	if own {
		status["completed"] = p.completed
	}
	if public != nil {
		status["fingerprint"] = sum(public)
		d["availability"].(map[string]string)["Motion"] = "On-site only · authorize each session"

	}
}

func (s *State) endPilot(reason string) string {
	p := s.pilot
	if p.sid == "" {
		return p.notice
	}
	var trip *supplyTrip
	if reason == zero.BadSupply {
		if fault := s.latest.SupplyFault(); fault != nil {
			trip = &supplyTrip{SupplyFault: *fault}
		}
	}
	reply := p.monitor.Do(guard.Order{Op: "stop", Lease: p.lease})
	if trip != nil {
		trip.InputReleased = reply.OK
	}
	if !reply.OK {
		// A monitor which already released on a deadline reports that reason.
		if reply.Reason == guard.TimedOut {
			reason = guard.TimedOut
		} else {
			reason = zero.BadStop
		}
	}
	s.clearPilot(reason, trip)
	return p.notice
}
func (s *State) clearPilot(reason string, trip *supplyTrip) {
	p := s.pilot
	p.sid, p.lease, p.input, p.pending, p.releasedInput = "", "", "", "", ""
	p.pendingID, p.completed = "", ""
	p.released = reason == "" || reason == idleReleased
	p.trip = trip
	p.gamepad, p.leftKick = false, false
	p.originalDrive = false
	p.until = time.Time{}
	s.generation++
	if reason == "" {
		reason = inputReleased
		s.log("info", reason)
	} else {
		row := s.log("warning", reason)
		if trip != nil {
			row["supplyTrip"] = trip
		}
	}
	p.notice = reason
}
func (s *State) pilotBlock() string {
	p := s.pilot
	if time.Since(p.lastPulse) >= heartbeat {
		return ownerLost
	}
	if !time.Now().Before(p.until) {
		if p.originalDrive && p.input == "" && p.pending == "" {
			return idleReleased
		}
		return ownerLost
	}
	if p.pending != "" && time.Since(p.pressed) > pendingLife {
		return noFeedback
	}
	if s.sampled.Before(p.changed) && time.Since(p.changed) < 350*time.Millisecond {
		// A sample started before a release may still report Farm's input.
		// Never let this exception refresh the underlying sensor clock.
		return s.latest.PilotBlock(time.Since(s.sampled).Milliseconds(), p.releasedInput)
	}
	return s.latest.PilotBlock(time.Since(s.sampled).Milliseconds(), p.input)
}
func (s *State) observePilot() {
	if !s.driving() {
		return
	}
	if why := s.pilotBlock(); why != "" {
		s.endPilot(why)
		return
	}
	p := s.pilot
	if s.sampled.Before(p.changed) {
		return
	}
	if p.input != "" && (!s.latest.CanPress(p.input) || (zero.GamepadOnly(p.input) && !s.liveFeedback().AllowsButton(p.input, true))) {
		s.endPilot(zero.BadPosition)
		return
	}
	if p.pending != "" && s.sampled.After(p.pressed) {
		m := s.latest.Motion
		if *m.Homed && *m.Policy == (p.pending == "walk") {
			p.completed, p.pendingID, p.pending = p.pendingID, "", ""
			s.log("info", "Original console state updated.")
		}
	}
}

// CheckMonitor also runs when the WebView and the status reader stall.
// The monitor in the other process has its own, shorter drive deadline.
func (s *State) CheckMonitor() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.pilot
	if p == nil {
		return false
	}
	if s.driving() {
		if why := s.pilotBlock(); why != "" {
			s.endPilot(why)
		}
	}
	r := p.monitor.Do(guard.Order{Op: "check", Lease: p.lease})
	if !r.OK && s.driving() {
		s.clearPilot(r.Reason, nil)
	}
	return r.Reason != guard.Lost
}
func (s *State) ShutdownPilot() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.driving() {
		s.endPilot("")
	}
}

func padOrder(c command) (guard.Order, bool) {
	var o guard.Order
	switch c.Op {
	case "walk":
		enable, ok := c.Data["enable"].(bool)
		if !ok || c.Data["confirm"] != true || len(c.Data) != 2 {
			return o, false
		}
		o.Op = "hold"
		if enable {
			o.Op = "walk"
		}
	case "action":
		switch {
		case c.Data["confirm"] == true && len(c.Data) == 2:
			switch c.Data["value"] {
			case "HOME":
				o.Op = "home"
			case "ground_pick", "kick_left", "kick_right", "sit_toggle", "torque_off":
				o.Op = c.Data["value"].(string)
			default:
				return o, false
			}
		case c.Data["value"] == "Chirp" && len(c.Data) == 1:
			o.Op = "chirp"
		default:
			return o, false
		}
	case "drive":
		switch c.Data["value"] {
		case "roulade", "play_dead", "power_hold":
			_, edge := c.Data["enable"].(bool)
			o.Op = c.Data["value"].(string)
			return o, edge && c.Data["confirm"] == true && len(c.Data) == 3
		}
		o.Op = "drive"
		for k, v := range c.Data {
			if k == "value" {
				if v != "head" && v != "call" {
					return o, false
				}
				o.Op = v.(string)
				continue
			}
			n, ok := v.(float64)
			if !ok {
				return o, false
			}
			switch k {
			case "x":
				o.X = n
			case "y":
				o.Y = n
			case "turn":
				o.Turn = n
			case "pitch":
				o.Pitch = n
			case "yaw":
				if n != 0 {
					return o, false
				}
			default:
				return o, false
			}
		}
		if o.Op == "call" {
			return o, len(c.Data) == 1
		}
		if o.X == 0 && o.Y == 0 && o.Turn == 0 && o.Pitch == 0 {
			o.Op = "neutral"
			return o, true
		}
		if o.Op != "head" && o.Pitch != 0 {
			return o, false
		}
		return o, zero.ValidAxes(o.X, o.Y, o.Turn, o.Pitch)
	default:
		return o, false
	}
	return o, true
}

func (s *State) handlePilot(c command, raw []byte, proof string, public ed25519.PublicKey) (string, string) {
	p := s.pilot
	if c.Op == "claim" {
		sig, err := hex.DecodeString(proof)
		leftKick := c.Data["value"] == "gamepad-v377-lb" && len(c.Data) == 2
		gamepad := leftKick || c.Data["value"] == "gamepad-v377" && len(c.Data) == 2
		original := gamepad || c.Data["value"] == "kissqy-v377" && len(c.Data) == 2
		domain := ApprovalDomain
		if leftKick {
			domain = LeftKickApprovalDomain
		} else if gamepad {
			domain = GamepadApprovalDomain
		} else if original {
			domain = OriginalApprovalDomain
		}
		if err != nil || public == nil || c.Data["confirm"] != true || (!original && len(c.Data) != 1) ||
			!ed25519.Verify(public, append([]byte(domain), raw...), sig) {
			return "rejected", needApproval
		}
		if s.driving() {
			return "rejected", "Another session is driving."
		}
		if why := s.latest.PilotBlock(time.Since(s.sampled).Milliseconds(), ""); why != "" {
			return "rejected", why
		}
		lease := Random()[:32]
		r := p.monitor.Do(guard.Order{Op: "claim", Lease: lease, OriginalDrive: original, Gamepad: gamepad, LeftKick: leftKick})
		if !r.OK || r.Lease != lease {
			if r.OK {
				return "rejected", guard.Lost
			}
			return "rejected", r.Reason
		}
		// Prepare can wait on the original console while the state lock
		// prevents new samples from being published. Never announce a driver
		// if feedback aged out during that round trip.
		if why := s.latest.PilotBlock(time.Since(s.sampled).Milliseconds(), ""); why != "" {
			if !p.monitor.Do(guard.Order{Op: "stop", Lease: lease}).OK {
				s.clearPilot(zero.BadStop, nil)
				return "unknown", zero.BadStop
			}
			s.log("warning", why)
			return "rejected", why
		}
		p.sid, p.lease, p.notice = c.Session, lease, ""
		p.trip = nil
		p.released = false
		p.gamepad, p.leftKick = gamepad, leftKick
		p.originalDrive = original
		p.lastPulse = time.Now()
		p.until = p.lastPulse.Add(controlLife)
		p.changed = time.Time{}
		s.generation++
		s.log("info", "On-site control authorized for this session.")
		return "executed", "Local control granted. No input sent."
	}
	if !s.driving() || c.Session != p.sid {
		return "rejected", authorize(s.latest, c.Op, true).Error()
	}
	if c.Op == "stop" || c.Op == "release" {
		why := s.endPilot("")
		if why != inputReleased {
			return "unknown", why
		}
		return "executed", why
	}
	if why := s.pilotBlock(); why != "" {
		return "rejected", s.endPilot(why)
	}
	if c.Op == "pulse" && len(c.Data) == 0 {
		p.lastPulse = time.Now()
		return "accepted", "Local control heartbeat"
	}
	o, ok := padOrder(c)
	if !ok {
		return "rejected", notSupported
	}
	if zero.GamepadOnly(o.Op) {
		if !p.gamepad || o.Op == "kick_left" && !p.leftKick {
			return "rejected", notSupported
		}
		if c.Op == "drive" && c.Data["enable"] != (p.input == "") {
			// A renewal can arrive after a refused press or a completed hold.
			// Keep the original outcome distinct from a conflicting new press.
			if p.input == "" {
				return "rejected", noActivePress
			}
			return "rejected", zero.BadInput
		}
		if !s.liveFeedback().AllowsButton(o.Op, p.input == o.Op) {
			if p.input == o.Op {
				return "rejected", s.endPilot(zero.BadBinding)
			}
			return "rejected", zero.BadBinding
		}
	}
	if p.originalDrive && o.Op == "drive" && math.Abs(o.X) < .1 && math.Abs(o.Y) < .1 && math.Abs(o.Turn) < .1 {
		// V377 drops these axes. Sensor noise cannot keep a lease alive.
		o = guard.Order{Op: "neutral"}
	}
	if o.Op != "neutral" {
		if p.pending != "" || !s.latest.CanPress(o.Op) || p.input != "" && p.input != o.Op {
			return "rejected", zero.BadPosition
		}
	}
	o.Lease = p.lease
	o.Until = time.Now().UnixMilli() + int64(c.At+c.TTL) - s.now()
	// Count the 2-second Select hold up to dispatch, never through the
	// return trip of a frame which may have arrived too early at the ZERO.
	finalHold := o.Op == "power_hold" && p.input == "power_hold" && time.Since(p.heldSince) >= 2*time.Second
	r := p.monitor.Do(o)
	if r.Rejected && !r.OK && r.Lease == p.lease && r.Reason == zero.BadBinding && p.input == "" && zero.GamepadOnly(o.Op) {
		s.log("warning", r.Reason)
		return "rejected", r.Reason
	}
	if !r.OK || r.Lease != p.lease {
		reason := r.Reason
		if reason == "" {
			reason = guard.Lost
		}
		var trip *supplyTrip
		if r.Supply != nil && !r.OK {
			trip = &supplyTrip{SupplyFault: *r.Supply, InputReleased: r.Released}
		}
		s.clearPilot(reason, trip)
		return "unknown", reason
	}
	p.lastPulse = time.Now()
	if o.Op == "play_dead" && r.Released {
		// The guard observed the end of the stock zero-speed hold and
		// confirmed its release. Continuations cannot start another press.
		o.Op = "neutral"
	}
	// Only a confirmed operator input (or the edge returning it to center)
	// resets idle time. Polls, heartbeats and repeated idle frames never do.
	if p.originalDrive && (o.Op != "neutral" || p.input != "") {
		p.until = p.lastPulse.Add(controlLife)
	}
	if o.Op == "torque_off" || finalHold {
		why := s.endPilot("")
		if why != inputReleased {
			return "unknown", why
		}
		// A WebPad receipt cannot prove torque or shutdown state.
		return "accepted", why
	}
	switch o.Op {
	case "neutral":
		if p.input != "" {
			p.changed = time.Now()
			p.releasedInput = p.input
		}
		p.input = ""
		return "executed", inputReleased
	case "drive", "head", "call", "roulade", "power_hold", "play_dead":
		if p.input == "" {
			p.heldSince = p.lastPulse
		}
		p.input = o.Op
		return "accepted", "Input accepted by the original console."
	case "home", "walk", "hold":
		p.pressed = time.Now()
		p.changed = p.pressed
		p.releasedInput = "drive"
		p.pending, p.pendingID, p.completed = o.Op, c.ID, ""
		return "accepted", "Waiting for original console feedback."
	case "sit_toggle", "ground_pick", "kick_right", "chirp":
		// The monitor confirmed the tap and its release in one order.
		// A poll started before this receipt can still show our press.
		if r.Released {
			p.changed, p.releasedInput = p.lastPulse, "drive"
		}
	}
	return "accepted", "Input accepted by the original console."
}
