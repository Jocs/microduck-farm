// Loopback SSH fixture. It does not invoke a shell or execute uploaded code.
// An exact match with the shipped transfer script and both checksums is required.
package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/crypto/ssh"
	"io"
	"microduckfarm.dev/bridge/internal/farm"
	"microduckfarm.dev/bridge/internal/install"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
)

type fixture struct {
	mu                       sync.Mutex
	config                   *ssh.ServerConfig
	root, template, password string
	size                     int
}

func (f *fixture) rotate() {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		panic("key generation")
	}
	signer, err := ssh.NewSignerFromKey(key)
	if err != nil {
		panic("test signer")
	}
	f.config = &ssh.ServerConfig{MaxAuthTries: 2, PasswordCallback: func(c ssh.ConnMetadata, b []byte) (*ssh.Permissions, error) {
		if string(b) != f.password {
			return nil, errors.New("refused")
		}
		return nil, nil
	}}
	f.config.AddHostKey(signer)
}
func main() {
	input := bufio.NewScanner(os.Stdin)
	if !input.Scan() || len(input.Text()) < 24 {
		panic("missing ephemeral password on stdin")
	}
	template, err := os.ReadFile("src/transfer.sh")
	if err != nil {
		panic("run in src-tauri")
	}
	root, err := os.MkdirTemp("", "farm-ssh-")
	if err != nil {
		panic("temporary directory")
	}
	defer os.RemoveAll(root)
	os.MkdirAll(filepath.Join(root, "etc/systemd/system"), 0755)
	os.WriteFile(filepath.Join(root, "calibration"), []byte("factory"), 0600)
	pkg, err := os.Stat("../artifacts/duck-bridge-linux-arm64.gz")
	if err != nil || pkg.Size() < 1 || pkg.Size() > 16<<20 {
		panic("missing bridge archive")
	}
	f := fixture{template: string(template), root: root, password: input.Text(), size: int(pkg.Size())}
	f.rotate()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		panic("loopback")
	}
	defer ln.Close()
	fmt.Println(ln.Addr().(*net.TCPAddr).Port)
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			f.mu.Lock()
			cfg := f.config
			f.mu.Unlock()
			go f.connect(conn, cfg)
		}
	}()
	for input.Scan() {
		if input.Text() == "rotate" {
			f.rotate()
			fmt.Println("rotated")
		} else {
			break
		}
	}
	b, _ := os.ReadFile(filepath.Join(root, "calibration"))
	if string(b) != "factory" {
		panic("calibration was modified")
	}
}
func (f *fixture) connect(conn net.Conn, cfg *ssh.ServerConfig) {
	defer conn.Close()
	remote, chans, reqs, err := ssh.NewServerConn(conn, cfg)
	if err != nil {
		return
	}
	defer remote.Close()
	go ssh.DiscardRequests(reqs)
	for incoming := range chans {
		if incoming.ChannelType() != "session" {
			incoming.Reject(ssh.UnknownChannelType, "session only")
			continue
		}
		ch, requests, err := incoming.Accept()
		if err != nil {
			return
		}
		for req := range requests {
			if req.Type != "exec" {
				req.Reply(false, nil)
				continue
			}
			var incoming struct{ Command string }
			if ssh.Unmarshal(req.Payload, &incoming) != nil {
				req.Reply(false, nil)
				break
			}
			req.Reply(true, nil)
			if remote.User() == "interrupt" {
				io.CopyN(io.Discard, ch, 32768)
				ch.Close()
				return
			}
			code := f.handle(ch, incoming.Command, remote.User())
			ch.SendRequest("exit-status", false, ssh.Marshal(struct{ Status uint32 }{uint32(code)}))
			break
		}
		ch.Close()
	}
}
func hash(b []byte) string { v := sha256.Sum256(b); return hex.EncodeToString(v[:]) }
func (f *fixture) handle(ch ssh.Channel, command, user string) int {
	archive := make([]byte, f.size)
	if _, err := io.ReadFull(ch, archive); err != nil {
		return 65
	}
	fmt.Fprintln(ch, "checking")
	gz, err := gzip.NewReader(bytes.NewReader(archive))
	if err != nil {
		return 65
	}
	b, err := io.ReadAll(io.LimitReader(gz, 64<<20))
	gz.Close()
	if err != nil || len(b) < 20 || string(b[:4]) != "\x7fELF" || b[18] != 183 {
		return 65
	}
	tpl := strings.NewReplacer("@IMAGE@", hash(b), "@ARCHIVE@", hash(archive), "@SIZE@", strconv.Itoa(f.size)).Replace(f.template)
	op := ""
	mode := "noninteractive"
	if user == "sudo" || user == "sudo-denied" {
		mode = "password"
	}
	for _, v := range []string{"probe", "install", "bind", "upgrade", "repair", "rollback", "uninstall", "recover"} {
		auth := mode
		if v == "probe" {
			auth = "noninteractive"
		}
		pilot := ""
		if runtime.GOOS == "darwin" && v == "upgrade" {
			pilot = "preserve"
		}
		if strings.NewReplacer("@OP@", v, "@AUTH@", auth, "@PILOT@", pilot).Replace(tpl) == command {
			op = v
			break
		}
	}
	if op == "" || user == "corrupt" {
		return 65
	}
	fmt.Fprintln(ch, "verified")
	i := install.Installer{Root: f.root, Systemctl: func(...string) error { return nil }}
	active := i.Version()
	i.Check = func(id farm.Identity) error {
		if user == "fail-start" && op == "upgrade" {
			user = "restored"
			return errors.New("injected startup interruption")
		}
		return id.Validate()
	}
	out := json.NewEncoder(ch)
	if op == "probe" {
		out.Encode(farm.Object{"os": "linux", "arch": "arm64", "firmware": "control.141", "app": "V377", "bridge": active, "active": active != "", "previous": i.Previous(), "freeMB": 1500, "systemd": 256, "motion": true, "phase": "Idle", "owner": "", "diagnostic": "", "privileged": user != "denied" && mode != "password", "sudoAvailable": user != "denied", "target": farm.Version, "supported": true})
		return 0
	}
	if user == "denied" {
		return 77
	}
	fmt.Fprintln(ch, "applying")
	if mode == "password" {
		// Exercise a split stderr prompt, EOF after one line, and a password
		// distinct from the ephemeral SSH login. Never print either secret.
		fmt.Fprint(ch.Stderr(), "[farm-")
		fmt.Fprint(ch.Stderr(), "sudo]")
		line, err := io.ReadAll(io.LimitReader(ch, 514))
		if err != nil || bytes.Count(line, []byte("\n")) != 1 {
			return 65
		}
		if string(line) != " sudo "+f.password+" $' \n" {
			fmt.Fprint(ch.Stderr(), "Sorry, try again.\n[farm-sudo]sudo: 1 incorrect password attempt\n")
			return 1
		}
		if user == "sudo-denied" {
			fmt.Fprintln(ch.Stderr(), "Sorry, user is not allowed to execute this command.")
			return 1
		}
	}
	if op == "bind" {
		id, err := install.ReadIdentity(filepath.Join(f.root, install.Identity))
		if err != nil {
			return 1
		}
		out.Encode(farm.Object{"id": id.ID(), "root": id.Root, "credential": id.Admin})
		return 0
	}
	status, err := i.Apply(op, bytes.NewReader(b), hash(b))
	if err != nil {
		fmt.Fprintln(ch.Stderr(), err)
		return 1
	}
	out.Encode(farm.Object{"message": status})
	return 0
}
