package rtc

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"
)

// CameraSignalLimit allows the complete offer and its gathered ICE candidates.
const CameraSignalLimit = 52000

// Camera shares one ZERO mediad consumer between all authenticated viewers.
// Neither the upstream data channel nor its SDP ever reaches a viewer.
type Camera struct {
	mu     sync.Mutex
	source *source
	url    string // only overridden by the loopback fixture
}

type source struct {
	ctx      context.Context
	cancel   context.CancelFunc
	viewers  map[*webrtc.TrackLocalStaticRTP]struct{}
	live     chan struct{}
	keyframe chan struct{}
}

var h264 = webrtc.RTPCodecCapability{
	MimeType: webrtc.MimeTypeH264, ClockRate: 90000,
	SDPFmtpLine:  "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
	RTCPFeedback: []webrtc.RTCPFeedback{{Type: "nack"}, {Type: "nack", Parameter: "pli"}},
}

func videoPeer(servers []webrtc.ICEServer) (*webrtc.PeerConnection, error) {
	settings := webrtc.SettingEngine{}
	settings.SetIncludeLoopbackCandidate(true)
	settings.SetICETimeouts(4*time.Second, 9*time.Second, 2*time.Second)
	media := &webrtc.MediaEngine{}
	if err := media.RegisterCodec(webrtc.RTPCodecParameters{RTPCodecCapability: h264, PayloadType: 106}, webrtc.RTPCodecTypeVideo); err != nil {
		return nil, err
	}
	return webrtc.NewAPI(webrtc.WithSettingEngine(settings), webrtc.WithMediaEngine(media)).NewPeerConnection(webrtc.Configuration{ICEServers: servers})
}

func (c *Camera) join(track *webrtc.TrackLocalStaticRTP) *source {
	c.mu.Lock()
	defer c.mu.Unlock()
	s := c.source
	if s == nil || s.ctx.Err() != nil {
		ctx, cancel := context.WithCancel(context.Background())
		s = &source{
			ctx: ctx, cancel: cancel,
			viewers: make(map[*webrtc.TrackLocalStaticRTP]struct{}),
			live:    make(chan struct{}), keyframe: make(chan struct{}, 1),
		}
		c.source = s
		go c.receive(s)
	}
	s.viewers[track] = struct{}{}
	s.requestKeyframe()
	return s
}

func (c *Camera) leave(s *source, track *webrtc.TrackLocalStaticRTP) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(s.viewers, track)
	if len(s.viewers) == 0 {
		s.cancel()
		if c.source == s {
			c.source = nil
		}
	}
}

func (s *source) requestKeyframe() {
	select {
	case s.keyframe <- struct{}{}:
	default:
	}
}

// Watch negotiates a dedicated, send-only video connection. A valid offer
// alone cannot wake the camera. The subscriber must complete ICE and DTLS.
func (c *Camera) Watch(ctx context.Context, offer webrtc.SessionDescription, servers []webrtc.ICEServer, answer chan<- *webrtc.SessionDescription, live func()) {
	defer close(answer)
	if ctx.Err() != nil || offer.Type != webrtc.SDPTypeOffer || len(offer.SDP) > 48000 ||
		strings.Count(offer.SDP, "\nm=") != 1 || !strings.Contains(offer.SDP, "\nm=video ") ||
		!strings.Contains(offer.SDP, "\na=recvonly") {
		return
	}
	pc, err := videoPeer(servers)
	if err != nil {
		return
	}
	defer pc.Close()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ready := make(chan struct{}, 1)
	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		switch state {
		case webrtc.PeerConnectionStateConnected:
			select {
			case ready <- struct{}{}:
			default:
			}
		// DTLS CloseNotify can go straight to Closed even if the viewer's
		// separate unsubscribe message never reached the Bridge.
		case webrtc.PeerConnectionStateDisconnected, webrtc.PeerConnectionStateFailed, webrtc.PeerConnectionStateClosed:
			cancel()
		}
	})
	if pc.SetRemoteDescription(offer) != nil {
		return
	}
	track, err := webrtc.NewTrackLocalStaticRTP(h264, "head", "duck")
	if err != nil {
		return
	}
	sender, err := pc.AddTrack(track)
	if err != nil {
		return
	}
	local, err := pc.CreateAnswer(nil)
	if err != nil || !strings.Contains(local.SDP, "\na=sendonly") {
		return
	}
	gathered := webrtc.GatheringCompletePromise(pc)
	if pc.SetLocalDescription(local) != nil {
		return
	}
	select {
	case <-ctx.Done():
		return
	case <-time.After(7 * time.Second):
		return
	case <-gathered:
	}
	select {
	case answer <- pc.LocalDescription():
	case <-ctx.Done():
		return
	}
	select {
	case <-ctx.Done():
		return
	case <-time.After(12 * time.Second):
		return
	case <-ready:
	}
	if ctx.Err() != nil {
		return
	}
	s := c.join(track)
	defer c.leave(s, track)
	go func() {
		for {
			packets, _, err := sender.ReadRTCP()
			if err != nil {
				return
			}
			for _, packet := range packets {
				if _, ok := packet.(*rtcp.PictureLossIndication); ok {
					s.requestKeyframe()
				}
			}
		}
	}()
	select {
	case <-ctx.Done():
		return
	case <-s.ctx.Done():
		return
	case <-s.live:
		live()
	}
	select {
	case <-ctx.Done():
	case <-s.ctx.Done():
	}
}

func (c *Camera) relay(s *source, pc *webrtc.PeerConnection, t *webrtc.TrackRemote) {
	defer s.cancel()
	var last time.Time
	var viewers []*webrtc.TrackLocalStaticRTP
	for {
		if t.SetReadDeadline(time.Now().Add(6*time.Second)) != nil {
			return
		}
		packet, _, err := t.ReadRTP()
		if err != nil || s.ctx.Err() != nil {
			return
		}
		select {
		case <-s.live:
		default:
			close(s.live)
		}
		if time.Since(last) > time.Second {
			select {
			case <-s.keyframe:
				last = time.Now()
				_ = pc.WriteRTCP([]rtcp.Packet{&rtcp.PictureLossIndication{MediaSSRC: uint32(t.SSRC())}})
			default:
			}
		}
		// RTP extensions have different IDs on the two peer connections.
		packet.Extension = false
		packet.Extensions = nil
		// Never hold the subscription lock across a network write. A viewer
		// must be able to leave and close its socket even if TURN is stalled.
		c.mu.Lock()
		for track := range s.viewers {
			viewers = append(viewers, track)
		}
		c.mu.Unlock()
		for _, track := range viewers {
			_ = track.WriteRTP(packet)
		}
		clear(viewers)
		viewers = viewers[:0]
	}
}

type mediaSignal struct {
	Type, SessionID string
	Producers       []struct{ ID string }
	SDP             *webrtc.SessionDescription
	ICE             *webrtc.ICECandidateInit
}

// Cancelling a coder/websocket read shuts down both directions. Keep the read
// alive until endSession has been sent, then CloseNow releases the reader.
func readSignals(ctx context.Context, ws *websocket.Conn) <-chan mediaSignal {
	in := make(chan mediaSignal)
	go func() {
		defer close(in)
		for {
			var msg mediaSignal
			if wsjson.Read(context.Background(), ws, &msg) != nil {
				return
			}
			select {
			case <-ctx.Done():
				return
			case in <- msg:
			}
		}
	}()
	return in
}

// ZERO's GStreamer signaller supplies the offer and can trickle ICE before it.
// Only a fixed loopback service is reachable. Don't follow proxies or redirects.
func (c *Camera) receive(s *source) {
	defer s.cancel()
	url := c.url
	if url == "" {
		url = "ws://127.0.0.1:8443/"
	}
	client := &http.Client{Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	defer client.CloseIdleConnections()
	timeout := time.AfterFunc(20*time.Second, s.cancel)
	defer timeout.Stop()
	ws, _, err := websocket.Dial(s.ctx, url, &websocket.DialOptions{HTTPClient: client})
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ws.SetReadLimit(65536)
	pc, err := videoPeer(nil)
	if err != nil {
		return
	}
	defer pc.Close()
	var once sync.Once
	pc.OnTrack(func(t *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		if t.Kind() != webrtc.RTPCodecTypeVideo || !strings.EqualFold(t.Codec().MimeType, webrtc.MimeTypeH264) {
			return
		}
		once.Do(func() {
			timeout.Stop()
			c.relay(s, pc, t)
		})
	})
	// Do not register any upstream data channel handler. Signalling only.
	sid := ""
	defer func() {
		if sid != "" {
			ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
			defer cancel()
			_ = wsjson.Write(ctx, ws, map[string]any{"type": "endSession", "sessionId": sid})
		}
	}()
	pending := []webrtc.ICECandidateInit{}
	in := readSignals(s.ctx, ws)
	for {
		var m mediaSignal
		var ok bool
		select {
		case <-s.ctx.Done():
			return
		case m, ok = <-in:
			if !ok {
				return
			}
		}
		var reply map[string]any
		switch m.Type {
		case "welcome":
			reply = map[string]any{"type": "list"}
		case "list":
			if len(m.Producers) == 0 {
				select {
				case <-s.ctx.Done():
					return
				case <-time.After(250 * time.Millisecond):
				}
				reply = map[string]any{"type": "list"}
			} else {
				reply = map[string]any{"type": "startSession", "peerId": m.Producers[0].ID}
			}
		case "sessionStarted":
			if sid != "" || m.SessionID == "" {
				return
			}
			sid = m.SessionID
		case "peer":
			if sid == "" || m.SessionID != sid {
				continue
			}
			if m.SDP != nil {
				if m.SDP.Type != webrtc.SDPTypeOffer || pc.RemoteDescription() != nil || pc.SetRemoteDescription(*m.SDP) != nil {
					return
				}
				for _, ice := range pending {
					if pc.AddICECandidate(ice) != nil {
						return
					}
				}
				desc, err := pc.CreateAnswer(nil)
				if err != nil {
					return
				}
				gathered := webrtc.GatheringCompletePromise(pc)
				if pc.SetLocalDescription(desc) != nil {
					return
				}
				select {
				case <-s.ctx.Done():
					return
				case <-gathered:
				}
				reply = map[string]any{"type": "peer", "sessionId": sid, "sdp": pc.LocalDescription()}
			} else if m.ICE != nil {
				if pc.RemoteDescription() == nil {
					if len(pending) >= 64 {
						return
					}
					pending = append(pending, *m.ICE)
				} else if pc.AddICECandidate(*m.ICE) != nil {
					return
				}
			}
		case "error", "endSession":
			return
		}
		if reply != nil && wsjson.Write(s.ctx, ws, reply) != nil {
			return
		}
	}
}
