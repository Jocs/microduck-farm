package zero

import (
	"encoding/hex"
	"math"
	"slices"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

// Indexes are robotd state.targets order. The native joint list can arrive
// in any order and must agree with both the expected ID and joint name.
type servoSlot struct {
	id   int
	name string
}

var slots = [...]servoSlot{
	{20, "left_hip_yaw"}, {21, "left_hip_roll"}, {22, "left_hip_pitch"}, {23, "left_knee"}, {24, "left_ankle"},
	{30, "neck_pitch"}, {31, "head_pitch"}, {32, "head_yaw"}, {33, "head_roll"}, {34, "mouth"},
	{10, "right_hip_yaw"}, {11, "right_hip_roll"}, {12, "right_hip_pitch"}, {13, "right_knee"}, {14, "right_ankle"},
}

type metadata struct {
	Schema   string
	Channels struct {
		Bus struct {
			Build, Mode, Phase string
			Native             struct {
				Mount bool `json:"imu_mount_verified"`
			}
			Pending *bool                              `json:"torque_off_pending"`
			Loaded  map[string]struct{ SHA256 string } `json:"loaded_models"`
		}
	}
	Capabilities struct {
		GroundPick string `json:"ground_pick"`
		SitStand   string
		Skills     []string
	}
}

// Never project private file names, paths or hashes into session packets.
func (m metadata) models() map[string]bool {
	c := m.Capabilities
	available := map[string]bool{
		"ground_pick": strings.TrimSpace(c.GroundPick) != "",
		"sitstand":    strings.TrimSpace(c.SitStand) != "",
		"roulade":     slices.Contains(c.Skills, "roulade"),
		"kick_left":   slices.Contains(c.Skills, "kick_left"),
		"kick_right":  slices.Contains(c.Skills, "kick_right"),
		"play_dead":   slices.Contains(c.Skills, "play_dead"),
	}
	for name, supported := range available {
		key := m.Channels.Bus.Loaded[name].SHA256
		_, err := hex.DecodeString(key)
		available[name] = supported && len(key) == 64 && err == nil
	}
	return available
}

type JointFeedback struct {
	At                         time.Time
	Actual, Target, Temp, Volt *float64
	RPM, CurrentMA             *float64
}

type Feedback struct {
	At, TiltAt               time.Time
	Hz                       *float64
	Policy                   string
	Joints                   map[int]JointFeedback
	Torque, TorqueOffPending *bool
	Models                   map[string]bool
	IMUReady                 bool
	Lean, Roll, Heading      float64
	Fallen, Lifted           *bool
}

const MaxFeedbackAge = 500 * time.Millisecond

type telemetry struct {
	meta                 metadata
	models               map[string]bool
	prevCycle, prevStamp uint64
	imuBlockedUntil      time.Time
	headingZero          *float64
	heading              float64
}

func object(x any) map[string]any {
	v, _ := x.(map[string]any)
	return v
}

func value(x any, min, max float64) *float64 {
	switch v := x.(type) {
	case uint64:
		x = float64(v)
	case int64:
		x = float64(v)
	}
	return number(x, min, max)
}

func unsigned(x any) (uint64, bool) {
	switch v := x.(type) {
	case int64:
		return uint64(v), v >= 0
	case uint64:
		return v, true
	default:
		return 0, false
	}
}

func degrees(x any) *float64 {
	r := value(x, -16*math.Pi, 16*math.Pi)
	if r != nil {
		*r = *r * 180 / math.Pi
	}
	return r
}

func (t *telemetry) slow(tree map[string]any, now time.Time) {
	imu := object(object(tree["health"])["imu"])
	if imu == nil {
		return
	}
	blocks := value(imu["consecutive_stale_blocks"], 0, 1e15)
	if imu["ready"] == false || blocks != nil && *blocks >= 25 {
		t.imuBlockedUntil = now.Add(5 * time.Second)
	} else {
		t.imuBlockedUntil = time.Time{}
	}
}

func (t *telemetry) sample(tree map[string]any, now time.Time) *Feedback {
	meta := t.meta.Channels.Bus
	if meta.Build != PilotFirmware || meta.Mode != "motion" || meta.Phase != "control" {
		return nil
	}
	bus, state := object(tree["bus"]), object(tree["state"])
	native := object(bus["native"])
	age := value(native["sample_age_ms"], 0, 499)
	cycle, ok := unsigned(bus["cycle"])
	stamp, _ := unsigned(state["t_ns"])
	// Both services use the ZERO's CLOCK_MONOTONIC. Preserve time spent
	// queued in the local relay and never re-stamp a repeated sensor tick.
	var clock unix.Timespec
	if !ok || cycle <= t.prevCycle || stamp <= t.prevStamp || bus["fresh_sample"] != true ||
		age == nil || unix.ClockGettime(unix.CLOCK_MONOTONIC, &clock) != nil || stamp > uint64(clock.Nano()) {
		return nil
	}
	t.prevCycle, t.prevStamp = cycle, stamp
	elapsed := time.Duration(clock.Nano() - int64(stamp))
	at := now.Add(-elapsed)
	sampleAt := at.Add(-time.Duration(*age) * time.Millisecond)
	if now.Sub(sampleAt) >= MaxFeedbackAge {
		return nil
	}
	f := &Feedback{
		At: sampleAt, Hz: value(object(state["loop"])["hz"], 0, 1000),
		Torque: flag(native["torque_state_confirmed"]), TorqueOffPending: meta.Pending, Models: t.models,
		Joints: make(map[int]JointFeedback, len(slots)),
	}
	switch policy, _ := state["policy"].(string); policy {
	case "walk", "stand", "held", "sit", "rise", "sitstand", "ground_pick", "roulade", "kick_left", "kick_right", "play_dead":
		f.Policy = policy
	}
	rows, _ := native["joints"].([]any)
	targets, _ := state["targets"].([]any)
	seen := map[int]bool{}
	for _, raw := range rows {
		row := object(raw)
		id, valid := unsigned(row["id"])
		if !valid || id > 34 {
			continue
		}
		if seen[int(id)] {
			delete(f.Joints, int(id))
			continue
		}
		seen[int(id)] = true
		index := slices.IndexFunc(slots[:], func(slot servoSlot) bool { return slot.id == int(id) })
		name, _ := row["joint"].(string)
		if name == "" {
			name, _ = row["name"].(string)
		}
		if index < 0 || name != slots[index].name || row["feedback_fresh"] != true {
			continue
		}
		position := value(row["position_raw"], -32767, 32767)
		rowAge := age
		if rawAge, found := row["sample_age_ms"]; found {
			rowAge = value(rawAge, 0, 499)
		}
		if position == nil || *position != math.Trunc(*position) || rowAge == nil {
			continue
		}
		voltage, found := row["voltage_v"]
		if !found {
			voltage = row["volts"]
		}
		j := JointFeedback{
			At:   at.Add(-time.Duration(max(*rowAge, *age)) * time.Millisecond),
			Volt: value(voltage, 0, 60), Temp: value(row["temperature_c"], -30, 180),
			CurrentMA: value(row["current_ma"], -1e6, 1e6),
		}
		// Raw load/current counts are not milliamps. Only use physical
		// units provided by robotd for the active hardware profile.
		if speed := value(row["velocity_rad_s"], -1e5, 1e5); speed != nil {
			rpm := *speed * 30 / math.Pi
			j.RPM = &rpm
		}
		if row["calibrated"] == true {
			j.Actual = degrees(row["position_rad"])
			if len(targets) == len(slots) {
				j.Target = degrees(targets[index])
			}
		}
		f.Joints[int(id)] = j
	}
	safety := object(state["safety"])
	f.Fallen, f.Lifted = flag(safety["fallen"]), flag(safety["picked_up"])
	f.IMUReady = native["imu_ready"] == true && meta.Native.Mount && !now.Before(t.imuBlockedUntil)
	if f.IMUReady {
		t.tilt(f, state, native, at)
	}
	return f
}

func (t *telemetry) tilt(f *Feedback, state, native map[string]any, at time.Time) {
	g, _ := object(state["safety"])["gravity"].([]any)
	if len(g) != 3 {
		return
	}
	x, y, z := value(g[0], -2, 2), value(g[1], -2, 2), value(g[2], -2, 2)
	if x == nil || y == nil || z == nil || math.Hypot(*x, math.Hypot(*y, *z)) < .1 {
		return
	}
	f.TiltAt = f.At
	if upper := native["imu_age_upper_bound_ms"]; upper != nil {
		ms := value(upper, 0, 499)
		if ms == nil {
			f.TiltAt = time.Time{}
			return
		}
		if imuAt := at.Add(-time.Duration(*ms) * time.Millisecond); imuAt.Before(f.TiltAt) {
			f.TiltAt = imuAt
		}
	}
	// Trunk x forward, y left, z up. Farm uses clockwise-positive roll
	// and heading, relative to the first valid odometry sample.
	f.Lean = math.Atan2(*x, math.Hypot(*y, *z)) * 180 / math.Pi
	f.Roll = -math.Atan2(-*y, -*z) * 180 / math.Pi
	if yaw := value(object(state["odom"])["yaw"], -1e9, 1e9); yaw != nil {
		if t.headingZero == nil {
			t.headingZero = yaw
		}
		t.heading = math.Remainder(*t.headingZero-*yaw, 2*math.Pi) * 180 / math.Pi
	}
	f.Heading = t.heading
}

// Only subscribe when the local mobile service identifies the matching
// firmware and live operating mode. A different build gets the old summary.
func (s Snapshot) SupportsFeedback() bool {
	return s.Version == "1.0.377" && s.Firmware == PilotFirmware && s.Mode == "motion" && s.Phase == "control" && s.Online
}
