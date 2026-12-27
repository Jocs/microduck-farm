// Package rtc terminates ICE/DTLS on the duck. A peer belongs to one signaling session.
package rtc

import (
	"encoding/json"
	"errors"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media"
	"sync"
	"time"
)

type Event struct {
	Op       string                     `json:"op"`
	ID       string                     `json:"id"`
	SDP      *webrtc.SessionDescription `json:"sdp,omitempty"`
	Data     json.RawMessage            `json:"data,omitempty"`
	Video    []byte                     `json:"video,omitempty"`
	Duration int                        `json:"duration,omitempty"`
}
type Session struct {
	pc     *webrtc.PeerConnection
	mu     sync.Mutex
	stream *webrtc.TrackLocalStaticSample
	dc     *webrtc.DataChannel
}

func (s *Session) Send(data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dc == nil || s.dc.ReadyState() != webrtc.DataChannelStateOpen {
		return errors.New("channel closed")
	}
	if s.dc.BufferedAmount() > 64000 {
		return errors.New("send queue full")
	}
	return s.dc.SendText(string(data))
}
func (s *Session) Frame(data []byte, duration time.Duration) error {
	if s.stream == nil {
		return errors.New("no authorized camera source")
	}
	return s.stream.WriteSample(media.Sample{Data: data, Duration: duration})
}
func (s *Session) Close() { _ = s.pc.Close() }
func Open(id string, offer webrtc.SessionDescription, servers []webrtc.ICEServer, video bool, emit func(Event)) (*Session, error) {
	if offer.Type != webrtc.SDPTypeOffer || len(offer.SDP) > 48000 {
		return nil, errors.New("invalid offer")
	}
	settings := webrtc.SettingEngine{}
	settings.SetIncludeLoopbackCandidate(true)
	settings.SetICETimeouts(4*time.Second, 9*time.Second, 2*time.Second)
	api := webrtc.NewAPI(webrtc.WithSettingEngine(settings))
	pc, err := api.NewPeerConnection(webrtc.Configuration{ICEServers: servers})
	if err != nil {
		return nil, err
	}
	p := &Session{pc: pc}
	fail := func(err error) (*Session, error) { p.Close(); return nil, err }
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		if state == webrtc.PeerConnectionStateDisconnected || state == webrtc.PeerConnectionStateFailed {
			emit(Event{Op: "dropped", ID: id})
		}
	})
	pc.OnDataChannel(func(dc *webrtc.DataChannel) {
		p.mu.Lock()
		if dc.Label() != "farm.v1" || p.dc != nil {
			p.mu.Unlock()
			_ = dc.Close()
			return
		}
		p.dc = dc
		p.mu.Unlock()
		dc.OnOpen(func() { emit(Event{Op: "open", ID: id}) })
		dc.OnClose(func() { emit(Event{Op: "dropped", ID: id}) })
		dc.OnMessage(func(m webrtc.DataChannelMessage) {
			if !m.IsString || len(m.Data) > CameraSignalLimit {
				return
			}
			var kind struct{ Type string }
			if json.Unmarshal(m.Data, &kind) != nil {
				return
			}
			if kind.Type == "camera" {
				emit(Event{Op: "camera", ID: id, Data: json.RawMessage(m.Data)})
			} else if len(m.Data) <= 3072 {
				emit(Event{Op: "receive", ID: id, Data: json.RawMessage(m.Data)})
			}
		})
	})
	if err = pc.SetRemoteDescription(offer); err != nil {
		return fail(err)
	}
	if video {
		stream, err := webrtc.NewTrackLocalStaticSample(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000}, "head", "duck")
		if err != nil {
			return fail(err)
		}
		sender, err := pc.AddTrack(stream)
		if err != nil {
			return fail(err)
		}
		p.stream = stream
		go func() {
			b := make([]byte, 1500)
			for {
				if _, _, err := sender.Read(b); err != nil {
					return
				}
			}
		}()
	}
	answer, err := pc.CreateAnswer(nil)
	if err != nil {
		return fail(err)
	}
	gathered := webrtc.GatheringCompletePromise(pc)
	if err = pc.SetLocalDescription(answer); err != nil {
		return fail(err)
	}
	select {
	case <-gathered:
	case <-time.After(7 * time.Second):
		return fail(errors.New("ICE gather timed out"))
	}
	emit(Event{Op: "answer", ID: id, SDP: pc.LocalDescription()})
	return p, nil
}
