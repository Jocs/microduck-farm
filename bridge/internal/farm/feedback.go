package farm

import (
	"context"
	"math"
	"net"
	"slices"
	"time"

	"microduckfarm.dev/bridge/internal/zero"
)

// One subscription per Bridge, shared by all authenticated viewers. The
// mobile summary keeps its own clock and remains the pilot's interlock.
func (s *State) WatchFeedback(ctx context.Context, socket string) {
	update := func(frame *zero.Feedback) bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		if time.Since(s.lastView) >= 3*time.Second || !s.latest.SupportsFeedback() {
			s.feedback = nil
			return false
		}
		s.feedback = frame
		return true
	}
	dialer := net.Dialer{Timeout: time.Second}
	for ctx.Err() == nil {
		delay := 250 * time.Millisecond
		if update(nil) {
			conn, err := dialer.DialContext(ctx, "unix", socket)
			if err == nil {
				stop := context.AfterFunc(ctx, func() { conn.Close() })
				err = zero.ReadFeedback(conn, update)
				stop()
				conn.Close()
				update(nil)
			}
			if err != nil {
				delay = 2 * time.Second
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}

func (s *State) liveFeedback() *zero.Feedback {
	f := s.feedback
	if f == nil || !s.latest.SupportsFeedback() || time.Since(f.At) >= zero.MaxFeedbackAge {
		return nil
	}
	return f
}

func (s *State) describeFeedback(d Object) {
	f := s.liveFeedback()
	d["feedback"] = f != nil
	d["tiltAt"] = nil
	d["safetyReported"] = false
	if time.Since(s.sampled) <= time.Second {
		d["headImu"] = s.latest.HeadIMU
	}
	// A status packet is not a new servo sample. Suppress stale summaries
	// even if this device is still reachable over LAN or WebRTC.
	if time.Since(s.sampled) > time.Second || s.latest.Age != nil && *s.latest.Age+float64(time.Since(s.sampled).Milliseconds()) > 1000 {
		d["volts"], d["hottest"], d["reportedJoints"] = nil, nil, nil
	}
	joints := make([]Object, 0, 15)
	volts := make([]float64, 0, 15)
	temps := make([]float64, 0, 15)
	angles := map[int]float64{}
	online := 0
	for _, id := range []int{10, 11, 12, 13, 14, 20, 21, 22, 23, 24, 30, 31, 32, 33, 34} {
		row := Object{"id": id, "actual": nil, "target": nil, "temp": nil, "volt": nil, "at": 0, "torque": nil}
		joints = append(joints, row)
		if f == nil {
			continue
		}
		j, ok := f.Joints[id]
		if !ok || time.Since(j.At) >= zero.MaxFeedbackAge {
			continue
		}
		online++
		row["at"] = j.At.Sub(s.boot).Milliseconds()
		row["actual"], row["target"] = j.Actual, j.Target
		row["temp"], row["volt"], row["torque"] = j.Temp, j.Volt, f.Torque
		row["rpm"], row["currentMa"] = j.RPM, j.CurrentMA
		if j.Actual != nil {
			angles[id] = *j.Actual
		}
		if j.Temp != nil {
			temps = append(temps, *j.Temp)
		}
		if j.Volt != nil {
			volts = append(volts, *j.Volt)
		}
	}
	d["joints"] = joints
	if f == nil {
		return
	}
	d["availability"].(map[string]string)["Joint angles"] = "Read only"
	d["calibrated"] = len(angles) == len(joints)
	d["reportedJoints"] = online
	d["hz"] = f.Hz
	d["model"] = f.Policy
	d["torque"] = f.Torque != nil && *f.Torque
	if len(volts) > 0 {
		slices.Sort(volts)
		d["volts"] = volts[len(volts)/2]
	}
	if len(temps) > 0 {
		d["hottest"] = slices.Max(temps)
	}
	if f.Fallen != nil && f.Lifted != nil {
		d["safetyReported"], d["fall"], d["lifted"] = true, *f.Fallen, *f.Lifted
	}
	d["imu"] = f.IMUReady
	if time.Since(f.TiltAt) < zero.MaxFeedbackAge {
		d["tiltAt"] = f.TiltAt.Sub(s.boot).Milliseconds()
		pose := d["pose"].(Object)
		pose["lean"], pose["roll"], pose["heading"] = f.Lean, f.Roll, f.Heading
		neck, a := angles[30]
		nod, b := angles[31]
		pan, c := angles[32]
		if a && b && c {
			pose["yaw"], pose["pitch"] = lookDirection(neck-nod, pan, f.Lean, f.Roll)
		}
	}
}

// Same sight-line convention as core/geometry.ts. The yaw bearing sits on
// the neck's two opposed pitch hinges, and moves with both body axes.
func lookDirection(tilt, pan, lean, roll float64) (float64, float64) {
	const rad = math.Pi / 180
	st, ct := math.Sincos(tilt * rad)
	sy, cy := math.Sincos(pan * rad)
	sl, cl := math.Sincos(lean * rad)
	sr, cr := math.Sincos(roll * rad)
	left, up, forward := sy*cr+st*cy*sr, st*cy*cr-sy*sr, ct*cy
	return math.Atan2(-left, forward*cl+up*sl) / rad, math.Asin(max(-1, min(1, up*cl-forward*sl))) / rad
}
