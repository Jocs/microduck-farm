package zero

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/cookiejar"
	"regexp"
	"strings"
	"time"
)

// Read-only console queries on ZERO. No redirects or environment proxy.
const local = "http://127.0.0.1:8091/api/mobile/"
const limit = 128 * 1024

type Probe struct {
	client        *http.Client
	base          string
	authenticated bool
	version       string
	skills        []string
	next          time.Time
}

func New() *Probe { return newProbe(local) }
func newProbe(base string) *Probe {
	jar, _ := cookiejar.New(nil)
	return &Probe{base: base, client: &http.Client{Transport: &http.Transport{MaxConnsPerHost: 1, IdleConnTimeout: 10 * time.Second}, Jar: jar, Timeout: 750 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (p *Probe) read(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, "GET", p.base+path, nil)
	if err != nil {
		return errors.New("Invalid local address")
	}
	r, err := p.client.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return errors.New("Local API timed out")
		}
		return errors.New("Local API unavailable")
	}
	defer r.Body.Close()
	switch r.StatusCode {
	case 401, 403:
		p.authenticated = false
		return errors.New("Local permission denied")
	case 404:
		return errors.New("Interface not reported by this version")
	case 200:
	default:
		return errors.New("Temporary local service error")
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil || len(b) > limit || json.Unmarshal(b, out) != nil {
		return errors.New("Unknown response format")
	}
	return nil
}

type Snapshot struct {
	Version      string
	Firmware     string
	Mode         string
	Phase        string
	Problem      string
	Online       bool
	CPU          *float64
	Temp         *float64
	Uptime       *float64
	Volts        *float64
	Hottest      *float64
	Current      *int
	Total        *int
	Fresh        bool
	Age          *float64
	IMU          *bool
	HeadIMU      *bool
	Pad          *bool
	Controlled   *bool
	Input        string
	Motion       *MotionReport
	Skills       []string
	SkillsStatus string
}

var safe = regexp.MustCompile("^[a-zA-Z0-9 _+.-]{1,50}$")

func text(v any) string {
	s, ok := v.(string)
	if !ok || !safe.MatchString(s) {
		return "Unknown"
	}
	return s
}
func number(x any, min, max float64) *float64 {
	n, ok := x.(float64)
	if !ok || n < min || n > max {
		return nil
	}
	return &n
}
func count(x any) *int {
	n := number(x, 0, 256)
	if n == nil || float64(int(*n)) != *n {
		return nil
	}
	v := int(*n)
	return &v
}
func flag(x any) *bool {
	b, ok := x.(bool)
	if !ok {
		return nil
	}
	return &b
}
func (p *Probe) Sample(ctx context.Context) Snapshot {
	var s Snapshot
	s.Version = "Unknown"
	s.Firmware = "Unknown"
	s.SkillsStatus = "Not reported"
	if !p.authenticated || time.Now().After(p.next) {
		var health, hello, skills map[string]any
		if err := p.read(ctx, "health", &health); err != nil {
			s.Problem = err.Error()
			return s
		}
		p.version = text(health["version"])
		s.Version = p.version
		if health["ready"] != true {
			s.Problem = "Local console not ready"
			return s
		}
		if err := p.read(ctx, "hello", &hello); err != nil {
			s.Problem = err.Error()
			return s
		}
		p.authenticated = true
		p.skills = nil
		if err := p.read(ctx, "skills", &skills); err == nil {
			if rows, ok := skills["skills"].([]any); ok {
				p.skills = []string{}
				for _, raw := range rows {
					row, _ := raw.(map[string]any)
					if v := text(row["name"]); v != "Unknown" && len(p.skills) < 40 {
						p.skills = append(p.skills, v)
					}
				}
			}
		} else {
			s.SkillsStatus = err.Error()
		}
		p.next = time.Now().Add(30 * time.Second)
	}
	s.Version = p.version
	s.Skills = p.skills
	if s.Skills != nil {
		s.SkillsStatus = "Read only"
	}
	var v map[string]any
	if err := p.read(ctx, "status", &v); err != nil {
		s.Problem = err.Error()
		p.authenticated = false
		return s
	}
	s.Online = v["online"] == true
	s.Firmware = text(v["firmware"])
	s.Mode = text(v["mode"])
	s.Phase = text(v["phase"])
	s.CPU = number(v["cpu_percent"], 0, 100)
	s.Temp = number(v["cpu_temp_c"], -40, 175)
	s.Uptime = number(v["uptime_s"], 0, 1e10)
	s.Age = number(v["servo_sample_age_ms"], 0, 1e12)
	s.Fresh = s.Online && v["servo_sample_fresh"] == true && (s.Age == nil || *s.Age <= 1000)
	s.Total = count(v["servo_total"])
	if s.Fresh {
		s.Volts = number(v["battery_v"], 0, 60)
		s.Hottest = number(v["hottest_servo_c"], -30, 180)
		s.Current = count(v["servo_online"])
	}
	if s.Online {
		s.IMU = flag(v["imu_ready"])
		if head := object(v["head_imu"]); head["status"] == "live" && object(head["frame"]) != nil {
			s.HeadIMU = flag(true)
		} else if head["status"] == "unavailable" {
			s.HeadIMU = flag(false)
		}
		s.Pad = flag(v["physical_gamepad"])
		s.Controlled = flag(v["controlled"])
		s.Input = text(v["input_mode"])
		s.Motion = s.motionReport(v["behavior_motion"])
	}
	if !s.Online {
		s.Problem = "Motion service offline"
	}
	return s
}

// Occupancy is an interlock, never an instruction to seize control.
func (s Snapshot) External() string {
	if s.Pad != nil && *s.Pad {
		return "GameSir"
	}
	if strings.Contains(strings.ToLower(s.Input), "maintenance") || strings.Contains(strings.ToLower(s.Mode), "maintenance") {
		return "Maintenance"
	}
	if strings.EqualFold(s.Input, "ai") {
		return "AI control"
	}
	if s.Controlled != nil && *s.Controlled {
		return "Original console"
	}
	if s.Motion != nil && s.Motion.Active != "none" && s.Motion.Active != "" {
		return "Autonomous behavior"
	}
	if s.Version == "1.0.377" && (s.Motion == nil || s.Motion.Active == "" || s.Motion.Input == "") {
		return "Unknown owner"
	}
	if !s.Online || s.Pad == nil || s.Controlled == nil || s.Input == "Unknown" || s.Input == "" {
		return "Unknown owner"
	}
	return ""
}
func (s Snapshot) Capabilities() map[string]string {
	read := "Read only"
	if s.Problem != "" {
		read = s.Problem
	} else if !s.Fresh {
		read = "Temporarily unavailable · stale servo summary"
	}
	version := "Version unknown · M0 required"
	if s.Version != "Unknown" {
		version = s.Version + " · unverified on hardware"
	}
	head := "Optional · not reported"
	if s.HeadIMU != nil && *s.HeadIMU {
		head = "Read only"
	}
	return map[string]string{
		"Console": version, "Status": read, "Local skills": s.SkillsStatus,
		"Camera": "On demand · mediad", "Head IMU": head,
		"ToF": "Optional · not reported", "Joint angles": "Unavailable in the reference summary",
		"Motion":  "Disabled · requires verified V377 commands, ownership and independent stop receipts",
		"Gamepad": "Status only · no verified pairing or repair API",
		"Chorus":  "Unavailable · BLE, audio library and robotd checks required",
	}
}
