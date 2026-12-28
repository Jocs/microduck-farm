package farm

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sync"
	"time"

	"microduckfarm.dev/bridge/internal/rtc"
	"microduckfarm.dev/bridge/internal/zero"
)

type Object = map[string]any
type command struct {
	V                     int
	ID, Duck, Session, Op string
	Gen, Seq              int64
	At, TTL               float64
	Data                  Object
}
type session struct {
	camera  cameraView
	last    int64
	expires time.Time
	key     string
	seen    map[string]Object
}
type State struct {
	mu         sync.Mutex
	id         string
	boot       time.Time
	generation int64
	sessions   map[string]*session
	latest     zero.Snapshot
	sampled    time.Time
	events     []Object
	pilot      *pilot
	pairing    devicePairing
	video      rtc.Camera
	feedback   *zero.Feedback
	lastView   time.Time
}

func NewState(id string) *State {
	now := time.Now()
	return &State{id: id, boot: now, generation: now.UnixMilli(), sessions: map[string]*session{}, latest: zero.Snapshot{Problem: "Waiting for the first sample", Version: "Unknown", Firmware: "Unknown"}, sampled: now}
}
func (s *State) log(level, msg string) Object {
	row := Object{"time": s.now(), "level": level, "source": "bridge", "text": msg}
	s.events = append(s.events, row)
	if len(s.events) > 120 {
		s.events = s.events[len(s.events)-120:]
	}
	return row
}
func (s *State) Update(v zero.Snapshot) {
	s.UpdateAt(v, time.Now())
}
func (s *State) UpdateAt(v zero.Snapshot, started time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if v.Problem != s.latest.Problem {
		if v.Problem == "" {
			s.log("info", "Console feedback available")
		} else {
			s.log("warning", v.Problem)
		}
	}
	if !s.driving() && v.External() != s.latest.External() {
		s.generation++
		s.log("info", "Input source changed")
	}
	if prev, next := s.latest.Motion, v.Motion; prev != nil && next != nil {
		if prev.Homed != nil && next.Homed != nil && *prev.Homed != *next.Homed {
			if *next.Homed {
				s.log("info", "Console reported HOME complete")
			} else {
				s.log("info", "Console reported HOME pending")
			}
		}
		if prev.Policy != nil && next.Policy != nil && *prev.Policy != *next.Policy {
			if *next.Policy {
				s.log("info", "Console reported walking policy enabled")
			} else {
				s.log("info", "Console reported walking policy disabled")
			}
		}
	}
	s.latest = v
	if !v.SupportsFeedback() {
		s.feedback = nil
	}
	s.sampled = started
	s.observePilot()
}
func (s *State) now() int64 { return time.Since(s.boot).Milliseconds() }
func (s *State) Open(sid, key string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range s.sessions {
		if time.Now().After(v.expires) {
			v.camera.close()
			delete(s.sessions, k)
		}
	}
	if len(s.sessions) >= 32 {
		return false
	}
	if s.sessions[sid] != nil {
		return false
	}
	s.sessions[sid] = &session{key: key, expires: time.Now().Add(12 * time.Second), seen: map[string]Object{}}
	return true
}
func (s *State) Close(sid string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.driving() && s.pilot.sid == sid {
		s.endPilot("")
	}
	if v := s.sessions[sid]; v != nil {
		v.camera.close()
	}
	delete(s.sessions, sid)
}
func (s *State) active(sid, key string) *session {
	v := s.sessions[sid]
	if v == nil || key != v.key || time.Now().After(v.expires) {
		return nil
	}
	v.expires = time.Now().Add(12 * time.Second)
	return v
}
func (s *State) Packet(sid, key string) (Object, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.active(sid, key) == nil {
		return nil, errors.New("expired session")
	}
	v := s.latest
	now, sampled := s.now(), s.sampled.Sub(s.boot).Milliseconds()
	report := v.MotionAt(now - sampled)
	// Keep legacy boolean fields compatible with Farm/1. Only motionReport
	// can distinguish an explicit off value from an unavailable observation.
	homed := report != nil && report.Homed != nil && *report.Homed
	walk := report != nil && report.Policy != nil && *report.Policy
	s.lastView = time.Now()
	logs := append([]Object{}, s.events...)
	pad := "None"
	if v.Pad != nil && *v.Pad {
		pad = "Ready"
	}
	p := Object{"x": 0, "z": 0, "h": 0}
	d := Object{
		"id": s.id, "skin": "pip", "simulated": false, "model": "", "firmware": v.Firmware, "app": v.Version, "bridge": Version, "boot": s.boot.UnixMilli(),
		"now": now, "sampled": sampled, "frame": 0, "fps": nil, "hz": nil, "uptime": v.Uptime, "cpu": v.CPU, "cpuTemp": v.Temp,
		"online": true, "service": v.Online, "calibrated": false, "gen": s.generation, "owner": "", "requester": "", "external": v.External(), "viewers": []string{},
		"walk": walk, "home": homed, "motionReport": report, "torque": false, "sitting": false, "ready": false, "volts": v.Volts, "hottest": v.Hottest,
		"imu": v.IMU, "headImu": nil, "tof": nil, "fall": false, "lifted": false, "fault": "",
		"vel": Object{"x": 0, "y": 0, "turn": 0, "yaw": 0, "pitch": 0}, "pose": Object{"x": 0, "z": 0, "heading": 0, "yaw": 0, "pitch": 0, "roll": 0, "lean": 0},
		"ball": p, "laser": p, "person": p, "found": false, "follow": false, "mode": "", "phase": v.Phase, "paused": false, "action": "", "actionAt": 0, "actionEnd": 0, "missed": 0,
		"choir": nil, "prepared": false, "pad": pad, "address": "", "logs": logs, "last": nil, "lastZero": 0, "lastExit": 0,
		"availability": v.Capabilities(), "reportedJoints": v.Current, "skills": v.Skills,
	}
	s.describeFeedback(d)
	s.describeCamera(d, sid)
	s.describePilot(d, sid, key)
	return Object{"type": "state", "duck": d}, nil
}

var code = regexp.MustCompile("^[A-Za-z0-9_-]{1,80}$")

func authorize(v zero.Snapshot, op string, near bool) error {
	if op == "stop" || op == "release" {
		return errors.New("Stop unconfirmed · no active local Farm lease. Check on site now.")
	}
	if op == "camera" {
		return errors.New("Use a video session to open the camera.")
	}
	if op == "fault" || op == "restart" || op == "recover" {
		return errors.New("Simulation operations forbidden")
	}
	if x := v.External(); x != "" {
		return fmt.Errorf("Control unavailable · %s", x)
	}
	if !near && op != "claim" && op != "drive" && op != "pulse" && op != "action" {
		return errors.New("On-site authorization required")
	}
	return errors.New("Hardware locked · V377 requires a signed local Mac session")
}
func (s *State) Intent(sid, key string, raw []byte) Object {
	return s.intent(sid, key, raw, "")
}

func (s *State) intent(sid, key string, raw []byte, proof string) Object {
	s.mu.Lock()
	defer s.mu.Unlock()
	var c command
	now := s.now()
	reject := func(why string) Object {
		return Object{"type": "receipt", "receipt": Object{"id": c.ID, "op": c.Op, "stage": "rejected", "reason": why, "at": now}}
	}
	if len(raw) > 3072 || json.Unmarshal(raw, &c) != nil || c.V != 1 || !code.MatchString(c.ID) || !code.MatchString(c.Op) || c.Data == nil || c.Seq < 1 || c.Seq > 9007199254740991 {
		return reject("Invalid command")
	}
	v := s.active(sid, key)
	if v == nil || sid != c.Session || c.Duck != s.id {
		return reject("Wrong device or session")
	}
	if c.Gen != s.generation {
		return reject("Stale generation")
	}
	if c.TTL <= 0 || c.TTL > 1000 || c.At > float64(now+100) || c.At+c.TTL < float64(now) || c.Op == "drive" && c.TTL > 250 {
		return reject("Expired input")
	}
	if old := v.seen[c.ID]; old != nil {
		return old
	}
	// A newer heartbeat must never cause an earlier release to be discarded.
	// The session and generation checks above still apply to every release.
	end := s.driving() && s.pilot.sid == sid && (c.Op == "stop" || c.Op == "release")
	if c.Op == "drive" && s.driving() && s.pilot.sid == sid {
		o, ok := padOrder(c)
		end = ok && o.Op == "neutral"
	}
	if c.Seq <= v.last && !end {
		return reject("Out of order")
	}
	v.last = max(c.Seq, v.last)
	var result Object
	if public := s.pilotPublic(key); s.pilot != nil && public != nil {
		stage, reason := s.handlePilot(c, raw, proof, public)
		result = Object{"type": "receipt", "receipt": Object{"id": c.ID, "op": c.Op, "stage": stage, "reason": reason, "at": s.now()}}
	} else {
		result = reject(authorize(s.latest, c.Op, key != "").Error())
	}
	if len(v.seen) >= 128 {
		for k := range v.seen {
			delete(v.seen, k)
			break
		}
	}
	v.seen[c.ID] = result
	return result
}
