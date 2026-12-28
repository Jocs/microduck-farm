package farm

import (
	"context"
	"encoding/json"
	"time"

	"github.com/pion/webrtc/v4"
	"microduckfarm.dev/bridge/internal/rtc"
)

type cameraView struct {
	revision int64
	cancel   context.CancelFunc
	status   string
}

func (v *cameraView) close() {
	if v.cancel != nil {
		v.cancel()
		v.cancel = nil
	}
	v.status = "off"
}

func (s *State) describeCamera(d Object, sid string) {
	view := s.sessions[sid].camera
	if view.status == "" {
		view.status = "off"
	}
	d["camera"] = view.status
	if view.status == "on" {
		// Don't disclose other terminal IDs, even to another viewer.
		d["viewers"] = []string{sid}
	}
}

type cameraRequest struct {
	Type     string
	Revision int64
	Enable   *bool
	SDP      *webrtc.SessionDescription
}

// Video subscriptions never enter the control queue. A separate, ordered
// revision protects a close that races an offer or a previous ICE exchange.
// Register synchronously on the authenticated session. Only waiting for the
// answer may run asynchronously, so a replaced session cannot be retargeted.
func (s *State) camera(sid, key string, raw []byte, grants *Grants, servers []webrtc.ICEServer) func() Object {
	var req cameraRequest
	if len(raw) > rtc.CameraSignalLimit || json.Unmarshal(raw, &req) != nil ||
		req.Type != "camera" || req.Enable == nil || *req.Enable != (req.SDP != nil) ||
		req.Revision < 1 || req.Revision > 9007199254740991 {
		return nil
	}
	s.mu.Lock()
	session := s.active(sid, key)
	if session == nil || session.camera.revision >= req.Revision {
		s.mu.Unlock()
		return nil
	}
	reply := Object{"type": "camera", "revision": req.Revision}
	view := &session.camera
	view.close()
	view.revision = req.Revision
	if !*req.Enable {
		s.mu.Unlock()
		return func() Object { return reply }
	}
	ctx, cancel := context.WithCancel(context.Background())
	view.cancel = cancel
	view.status = "opening"
	s.mu.Unlock()

	answer := make(chan *webrtc.SessionDescription, 1)
	go func() {
		defer cancel()
		s.video.Watch(ctx, *req.SDP, servers, answer, func() {
			s.mu.Lock()
			defer s.mu.Unlock()
			if view.revision == req.Revision && view.cancel != nil {
				view.status = "on"
			}
		})
		s.mu.Lock()
		defer s.mu.Unlock()
		if view.revision == req.Revision && view.cancel != nil {
			view.close()
			view.status = "failed"
		}
	}()
	if grants != nil {
		// Video must end even if a crashed LAN client never posts /close.
		go func() {
			check := time.NewTicker(500 * time.Millisecond)
			defer check.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-check.C:
					s.mu.Lock()
					valid := s.sessions[sid] == session && time.Now().Before(session.expires)
					s.mu.Unlock()
					if !valid || !(grants.allowed(key) || s.pairedAccess(key)) {
						cancel()
						return
					}
				}
			}
		}()
	}
	return func() Object {
		reply["sdp"] = <-answer
		return reply
	}
}
