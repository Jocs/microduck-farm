package zero

import "strings"

// MotionReport is an observation. Neither a HOME flag nor a disabled policy
// acknowledges a command, measures speed, or proves that the duck is standing.
type MotionReport struct {
	Homed       *bool   `json:"homed"`
	Policy      *bool   `json:"policyEnabled"`
	Active      string  `json:"active"`
	Input       string  `json:"input"`
	Controlled  *bool   `json:"controlled"`
	Gamepad     *bool   `json:"gamepad"`
	SourceAgeMS float64 `json:"sourceAgeMs"`
}

func (s Snapshot) motionReport(raw any) *MotionReport {
	if s.Version != "1.0.377" || (s.Firmware != "control.141" && !strings.HasSuffix(s.Firmware, "-control.141")) ||
		!s.Online || !s.Fresh || s.Age == nil || *s.Age > 1000 || s.Mode != "motion" || s.Phase != "control" {
		return nil
	}
	v, ok := raw.(map[string]any)
	if !ok || v["mode"] != s.Mode || v["phase"] != s.Phase {
		return nil
	}
	// Copy only the bounded status fields. The upstream object also contains
	// private paths, model names and optional tracking data.
	m := &MotionReport{
		Homed: flag(v["homed"]), Policy: flag(v["policy_enabled"]), Controlled: s.Controlled,
		Gamepad: s.Pad, SourceAgeMS: *s.Age,
	}
	switch active := text(v["active"]); active {
	case "none", "explore", "laser", "person", "soccer":
		m.Active = active
	}
	switch s.Input {
	case "drive", "head", "body", "ai", "maintenance", "idle":
		m.Input = s.Input
	}
	return m
}

// A status read can return an older cached servo sample. Carry its age across
// Bridge polling without resetting the original freshness deadline.
func (s Snapshot) MotionAt(ageMS int64) *MotionReport {
	if s.Motion == nil || !s.Fresh || !s.Online || ageMS < 0 || s.Motion.SourceAgeMS+float64(ageMS) > 1000 {
		return nil
	}
	return s.Motion
}

// A neutral joystick does not mean the walking policy has been turned off.
func (s Snapshot) MaintenanceInput() string {
	if s.Controlled != nil && *s.Controlled {
		return "Original console"
	}
	if s.Motion != nil && s.Motion.Policy != nil && *s.Motion.Policy {
		return "Walking policy enabled"
	}
	return s.External()
}
