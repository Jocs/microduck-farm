package zero

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestReferenceReadOnly(t *testing.T) {
	steps := make(chan string, 12)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Error("hardware write attempted")
		}
		steps <- r.URL.Path
		switch r.URL.Path {
		case "/health":
			fmt.Fprint(w, "{\"version\":\"V340\",\"ready\":true}")
		case "/hello":
			http.SetCookie(w, &http.Cookie{Name: "console", Value: "fixture", Path: "/"})
			fmt.Fprint(w, "{}")
		case "/skills":
			fmt.Fprint(w, "{\"skills\":[{\"name\":\"hello\"},{\"name\":\"private://bad\"}]}")
		case "/status":
			if _, err := r.Cookie("console"); err != nil {
				t.Error("hello session missing")
			}
			fmt.Fprint(w, "{\"online\":true,\"firmware\":\"control.128\",\"servo_sample_fresh\":true,\"servo_sample_age_ms\":66,\"servo_online\":15,\"servo_total\":15,\"battery_v\":7.49,\"hottest_servo_c\":52,\"cpu_percent\":42,\"imu_ready\":true,\"controlled\":false,\"physical_gamepad\":true,\"hostname\":\"private\",\"ips\":[\"192.0.2.1\"]}")
		default:
			t.Error("unexpected endpoint")
		}
	}))
	defer server.Close()
	p := newProbe(server.URL + "/")
	s := p.Sample(t.Context())
	if s.Version != "V340" || s.Firmware != "control.128" || s.External() != "GameSir" || s.Volts == nil || *s.Volts != 7.49 || s.Current == nil || *s.Current != 15 || len(s.Skills) != 1 || !s.Fresh || !strings.HasPrefix(s.Capabilities()["Motion"], "Disabled") {
		t.Fatalf("summary mismatch %+v", s)
	}
	p.Sample(t.Context())
	if len(steps) != 5 {
		t.Error("session or skills not cached")
	}
}
func TestMissingStaleAndDenial(t *testing.T) {
	for _, code := range []int{200, 401, 403, 404, 500, 307, 0, -1} {
		t.Run(fmt.Sprint(code), func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/status" {
					fmt.Fprint(w, "{\"ready\":true,\"version\":\"V377\"}")
					return
				}
				switch code {
				case 0:
					<-r.Context().Done()
				case -1:
					fmt.Fprint(w, strings.Repeat("x", limit+10))
				case 200:
					fmt.Fprint(w, "{\"online\":true,\"servo_sample_age_ms\":2000,\"servo_sample_fresh\":true,\"battery_v\":7.9,\"cpu_percent\":-10,\"servo_online\":15}")
				case 307:
					http.Redirect(w, r, "/never", code)
				default:
					w.WriteHeader(code)
				}
			}))
			defer srv.Close()
			ctx, cancel := context.WithTimeout(t.Context(), 140*time.Millisecond)
			defer cancel()
			s := newProbe(srv.URL + "/").Sample(ctx)
			if s.CPU != nil || s.Volts != nil || s.Current != nil || s.Fresh || s.External() != "Unknown owner" || (code != 200 && s.Problem == "") {
				t.Fatalf("invalid summary %+v", s)
			}
			if (code == 401 || code == 403) && !strings.Contains(s.Problem, "permission") {
				t.Error("permission mapping")
			}
		})
	}
}
