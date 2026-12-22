// Native WebRTC transport for the standalone TypeScript simulator. JSON only on private pipes.
package main

import (
	"bufio"
	"encoding/json"
	"microduckfarm.dev/bridge/internal/rtc"
	"os"
	"sync"
	"time"
)

func main() {
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 65000), 2<<20)
	var mu sync.Mutex
	out := json.NewEncoder(os.Stdout)
	emit := func(m rtc.Event) {
		mu.Lock()
		defer mu.Unlock()
		if err := out.Encode(m); err != nil {
			os.Exit(1)
		}
	}
	sessions := map[string]*rtc.Session{}
	for in.Scan() {
		var msg rtc.Event
		if json.Unmarshal(in.Bytes(), &msg) != nil || len(msg.ID) > 64 {
			continue
		}
		p := sessions[msg.ID]
		switch msg.Op {
		case "offer":
			if msg.SDP == nil || len(sessions) >= 16 {
				continue
			}
			if p != nil {
				p.Close()
				delete(sessions, msg.ID)
			}
			peer, err := rtc.Open(msg.ID, *msg.SDP, nil, true, emit)
			if err == nil {
				sessions[msg.ID] = peer
			} else {
				emit(rtc.Event{Op: "failed", ID: msg.ID})
			}
		case "bye":
			if p != nil {
				delete(sessions, msg.ID)
				p.Close()
			}
		case "send":
			if p != nil {
				if err := p.Send(msg.Data); err != nil {
					emit(rtc.Event{Op: "backpressure", ID: msg.ID})
				}
			}
		case "frame":
			if p != nil && msg.Duration > 0 && msg.Duration <= 500 {
				if err := p.Frame(msg.Video, time.Duration(msg.Duration)*time.Millisecond); err != nil {
					emit(rtc.Event{Op: "frame-error", ID: msg.ID})
				}
			}
		}
	}
	for _, p := range sessions {
		p.Close()
	}
	if in.Err() != nil {
		os.Exit(1)
	}
}
