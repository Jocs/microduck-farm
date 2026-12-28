package farm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/coder/websocket"
	"github.com/pion/webrtc/v4"
	"io"
	"microduckfarm.dev/bridge/internal/rtc"
	"net/http"
	"strings"
	"time"
)

type Cloud struct {
	id     Identity
	api    string
	client *http.Client
}

func NewCloud(i Identity) *Cloud {
	return &Cloud{i, Endpoint, &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (c *Cloud) headers() http.Header {
	h := http.Header{}
	h.Set("Authorization", "Bearer "+c.id.Key)
	h.Set("X-Farm-Bridge", "1")
	h.Set("Content-Type", "application/json")
	return h
}
func (c *Cloud) post(ctx context.Context, op string, value Object, result any) error {
	url := c.api + "d/" + c.id.ID() + "/" + op
	if op == "register" {
		url = c.api + op
	}
	raw, _ := json.Marshal(value)
	req, err := http.NewRequestWithContext(ctx, "POST", url, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header = c.headers()
	res, err := c.client.Do(req)
	if err != nil {
		return errors.New("signal endpoint unavailable")
	}
	defer res.Body.Close()
	if op == "unregister" && res.StatusCode == 404 {
		return nil
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return errors.New("signal request denied")
	}
	if result != nil {
		return json.NewDecoder(io.LimitReader(res.Body, 16384)).Decode(result)
	}
	return nil
}
func (c *Cloud) Unregister(ctx context.Context) error {
	return c.post(ctx, "unregister", Object{}, nil)
}
func (c *Cloud) Register(ctx context.Context) error { return c.registerControllers(ctx, "") }
func (c *Cloud) registerControllers(ctx context.Context, controllers string) error {
	return c.post(ctx, "register", Object{"id": c.id.ID(), "owner": Hash(c.id.Admin), "skin": "pip", "name": "MicroDuck", "root": c.id.Root, "controllers": controllers}, nil)
}

type signal struct {
	Type    string
	From    string
	Session string
	SDP     webrtc.SessionDescription
}

func (c *Cloud) Serve(ctx context.Context, state *State, grants *Grants) {
	for delay := time.Second; ctx.Err() == nil; {
		start := time.Now()
		controllers := state.controllerDigests()
		if c.registerControllers(ctx, controllers) == nil {
			_ = c.online(ctx, state, grants, controllers)
		}
		if time.Since(start) > 45*time.Second {
			delay = time.Second
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		delay = min(delay*2, time.Minute)
	}
}
func (c *Cloud) online(parent context.Context, state *State, grants *Grants, controllers string) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	url := "ws" + strings.TrimPrefix(c.api, "http") + "d/" + c.id.ID() + "/ws"
	deadline, finish := context.WithTimeout(ctx, 8500*time.Millisecond)
	ws, _, err := websocket.Dial(deadline, url, &websocket.DialOptions{HTTPHeader: c.headers()})
	finish()
	if err != nil {
		return err
	}
	defer ws.CloseNow()
	ws.SetReadLimit(54000)
	input := make(chan signal, 32)
	go func() {
		defer cancel()
		for {
			typ, b, err := ws.Read(ctx)
			if err != nil {
				return
			}
			if typ != websocket.MessageText || string(b) == "pong" {
				continue
			}
			var m signal
			if json.Unmarshal(b, &m) != nil {
				return
			}
			select {
			case input <- m:
			case <-ctx.Done():
				return
			}
		}
	}()
	renew := make(chan bool, 1)
	renew <- true
	go func() {
		every := time.NewTicker(2 * time.Minute)
		refresh := time.NewTicker(2 * time.Second)
		defer refresh.Stop()
		defer every.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-renew:
			case <-every.C:
			case <-refresh.C:
				if next := state.controllerDigests(); next != controllers && c.registerControllers(ctx, next) == nil {
					controllers = next
				}
				continue
			}
			var v struct{ Guests map[string]int64 }
			if c.post(ctx, "leases", Object{}, &v) == nil {
				grants.Set(v.Guests)
			}
		}
	}()
	type result struct {
		id      string
		tag     int
		peer    *rtc.Session
		e       rtc.Event
		built   bool
		servers []webrtc.ICEServer
	}
	type peer struct {
		p             *rtc.Session
		tag           int
		open          bool
		created, next time.Time
		servers       []webrtc.ICEServer
	}
	events := make(chan result, 64)
	peers := map[string]*peer{}
	tag := 0
	drop := func(id string) {
		p := peers[id]
		delete(peers, id)
		state.Close(id)
		if p != nil && p.p != nil {
			go p.p.Close()
		}
	}
	defer func() {
		for id := range peers {
			drop(id)
		}
	}()
	send := func(out []byte) error {
		t, done := context.WithTimeout(ctx, 3*time.Second)
		defer done()
		return ws.Write(t, websocket.MessageText, out)
	}
	open := func(sid string, sdp webrtc.SessionDescription, tag int) {
		var turn struct{ IceServers []webrtc.ICEServer }
		if err := c.post(ctx, "turn", Object{}, &turn); err != nil {
			turn.IceServers = nil
		}
		if ctx.Err() != nil {
			return
		}
		var answer rtc.Event
		emit := func(e rtc.Event) {
			if e.Op == "answer" {
				answer = e
				return
			}
			select {
			case events <- result{id: sid, tag: tag, e: e}:
			case <-ctx.Done():
			}
		}
		p, _ := rtc.Open(sid, sdp, turn.IceServers, false, emit)
		if ctx.Err() != nil {
			if p != nil {
				p.Close()
			}
			return
		}
		select {
		case events <- result{id: sid, tag: tag, peer: p, e: answer, built: true, servers: turn.IceServers}:
		case <-ctx.Done():
			if p != nil {
				p.Close()
			}
		}
	}
	tick := time.NewTicker(60 * time.Millisecond)
	defer tick.Stop()
	ping := time.NewTicker(18 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ping.C:
			if err := send([]byte("ping")); err != nil {
				return err
			}
		case m := <-input:
			switch m.Type {
			case "rtc":
				if len(m.From) != 24 || m.SDP.Type != webrtc.SDPTypeOffer || len(peers) >= 16 {
					continue
				}
				drop(m.From)
				tag++
				peers[m.From] = &peer{tag: tag, created: time.Now()}
				go open(m.From, m.SDP, tag)
			case "left":
				drop(m.Session)
			case "leases":
				select {
				case renew <- true:
				default:
				}
			case "revoked":
				return errors.New("device removed")
			}
		case r := <-events:
			p := peers[r.id]
			if p == nil || r.tag != p.tag {
				if r.peer != nil {
					go r.peer.Close()
				}
				continue
			}
			if r.built {
				if r.peer == nil || r.e.SDP == nil {
					drop(r.id)
					continue
				}
				p.p = r.peer
				p.servers = r.servers
				out, _ := json.Marshal(Object{"type": "rtc", "to": r.id, "sdp": r.e.SDP})
				if err := send(out); err != nil {
					return err
				}
				continue
			}
			switch r.e.Op {
			case "open":
				p.open = state.Open(r.id, "")
				if !p.open {
					drop(r.id)
				}
			case "camera":
				if p.open && p.p != nil {
					if respond := state.camera(r.id, "", r.e.Data, nil, p.servers); respond != nil {
						go func(peer *rtc.Session) {
							out, _ := json.Marshal(respond())
							_ = peer.Send(out)
						}(p.p)
					}
				}
			case "receive":
				if !p.open || p.p == nil {
					continue
				}
				out, _ := json.Marshal(state.Intent(r.id, "", r.e.Data))
				if p.p.Send(out) != nil {
					drop(r.id)
				}
			case "dropped":
				drop(r.id)
			}
		case <-tick.C:
			for sid, p := range peers {
				if !p.open || p.p == nil {
					if time.Since(p.created) > 20*time.Second {
						drop(sid)
					}
					continue
				}
				if time.Now().Before(p.next) {
					continue
				}
				packet, err := state.Packet(sid, "")
				if err == nil && packet["duck"].(Object)["feedback"] != true {
					p.next = time.Now().Add(480 * time.Millisecond)
				}
				b, _ := json.Marshal(packet)
				if err != nil || p.p.Send(b) != nil {
					drop(sid)
				}
			}
		}
	}
}
