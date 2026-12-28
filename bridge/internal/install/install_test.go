package install

import (
	"bytes"
	"errors"
	"io"
	"microduckfarm.dev/bridge/internal/farm"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func fixture(t *testing.T) (Installer, *int) {
	t.Helper()
	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, unitDir), 0755)
	n := 0
	return Installer{Root: root, Systemctl: func(args ...string) error { n++; return nil }, Check: func(id farm.Identity) error { return id.Validate() }}, &n
}
func TestInterruptedBadHashHealthyReuseRecoveryAndRemoval(t *testing.T) {
	i, n := fixture(t)
	calibration := i.path("/factory-calibration")
	os.WriteFile(calibration, []byte("factory"), 0600)
	b := []byte("fixture-one")
	if _, err := i.Apply("install", bytes.NewReader(b[:2]), digest(b)); err == nil || *n > 0 {
		t.Fatal("partial package activated")
	}
	if _, err := i.Apply("install", bytes.NewReader(b), digest(b)); err != nil {
		t.Fatal(err)
	}
	read := func() farm.Identity {
		v, err := ReadIdentity(i.path(Identity))
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	first := read()
	starts := *n
	if _, err := i.Apply("install", nil, ""); err != nil || *n != starts || first != read() {
		t.Fatal("existing service replaced")
	}
	denied := i
	denied.Systemctl = func(...string) error { return errors.New("access denied") }
	if _, err := denied.Apply("uninstall", nil, ""); err == nil || read() != first {
		t.Fatal("destructive action despite denial")
	}
	if _, err := i.Apply("recover", nil, ""); err != nil {
		t.Fatal(err)
	}
	recovered := read()
	if recovered.ID() != first.ID() || first.Admin == recovered.Admin {
		t.Error("manager rotation failed")
	}
	var cleared bool
	i.Unregister = func(id farm.Identity) error { cleared = id.ID() == first.ID(); return nil }
	for range 2 {
		if _, err := i.Apply("uninstall", nil, ""); err != nil {
			t.Fatal(err)
		}
	}
	if !cleared || i.current() != "" {
		t.Error("uninstall incomplete")
	}
	if _, err := os.Stat(i.path(Identity)); !os.IsNotExist(err) {
		t.Error("identity retained")
	}
	if _, err := i.Apply("install", bytes.NewReader(b), digest(b)); err != nil || first.ID() == read().ID() {
		t.Error("old authorization restored")
	}
	if s, _ := os.ReadFile(calibration); string(s) != "factory" {
		t.Error("factory files damaged")
	}
}
func TestUpgradeRollbackAndForeignUnits(t *testing.T) {
	i, _ := fixture(t)
	apply := func(op, payload string) error {
		var r io.Reader = bytes.NewBufferString(payload)
		_, e := i.Apply(op, r, digest([]byte(payload)))
		return e
	}
	if err := apply("install", "old"); err != nil {
		t.Fatal(err)
	}
	old := i.current()
	i.Check = func(farm.Identity) error {
		if i.current() != old {
			return errors.New("health failed")
		}
		return nil
	}
	if err := apply("upgrade", "new"); err == nil || !strings.Contains(err.Error(), "previous service restored") || i.current() != old {
		t.Fatal("rollback failed", err)
	}
	i.Check = func(farm.Identity) error { return nil }
	if err := apply("upgrade", "new"); err != nil || i.current() == old {
		t.Fatal(err)
	}
	if err := apply("rollback", ""); err != nil || i.current() != old {
		t.Fatal(err)
	}
	os.WriteFile(i.path(Base+"/"+other(old)+"/duck-bridge"), []byte("corrupted"), 0755)
	if err := apply("rollback", ""); err == nil || i.current() != old {
		t.Fatal("unverified rollback")
	}
	os.Remove(i.path(unitDir + first))
	os.WriteFile(i.path(unitDir+first), []byte("foreign"), 0644)
	if err := apply("repair", "repair"); err == nil {
		t.Fatal("overwrote another unit")
	}
}
func TestBothUnitsMustStartInOneTransaction(t *testing.T) {
	for _, inactive := range []string{first, second, ""} {
		i, _ := fixture(t)
		checked := false
		var calls []string
		i.Systemctl = func(args ...string) error {
			calls = append(calls, strings.Join(args, " "))
			if args[0] == "is-active" && args[len(args)-1] == inactive {
				return errors.New("not running")
			}
			return nil
		}
		i.Check = func(farm.Identity) error { checked = true; return nil }
		err := i.start(farm.Identity{})
		if (err == nil) != (inactive == "") || checked != (inactive == "") {
			t.Fatalf("unexpected startup after inactive %q: %v", inactive, err)
		}
		expect := []string{"daemon-reload", "enable " + first + " " + second, "stop " + second + " " + first,
			"reset-failed " + first + " " + second, "start " + first + " " + second, "is-active --quiet " + first}
		if inactive != first {
			expect = append(expect, "is-active --quiet "+second)
		}
		if strings.Join(calls, "\n") != strings.Join(expect, "\n") {
			t.Fatalf("unexpected jobs: %v", calls)
		}
	}
}

func TestRejectCorruptServiceAndVersionOnRollback(t *testing.T) {
	for _, name := range []string{first, second, "version", "sha256"} {
		i, n := fixture(t)
		for _, op := range []string{"install", "upgrade"} {
			if _, err := i.Apply(op, strings.NewReader(op), digest([]byte(op))); err != nil {
				t.Fatal(err)
			}
		}
		current, count := i.current(), *n
		if err := os.WriteFile(i.path(Base+"/"+other(current)+"/"+name), []byte("modified"), 0644); err != nil {
			t.Fatal(err)
		}
		if _, err := i.Apply("rollback", nil, ""); err == nil || i.current() != current || *n != count {
			t.Errorf("activated corrupt %s", name)
		}
	}
}

func TestRobotSocketPermissionStaysInMonitor(t *testing.T) {
	for _, groups := range []string{"other:x:42:\n", "other:x:42:\nrobot:x:333:\n"} {
		i, _ := fixture(t)
		if err := os.WriteFile(i.path("/etc/group"), []byte(groups), 0644); err != nil {
			t.Fatal(err)
		}
		if _, err := i.Apply("install", strings.NewReader("test"), digest([]byte("test"))); err != nil {
			t.Fatal(err)
		}
		for _, unit := range []string{first, second} {
			buf, err := os.ReadFile(i.path(Base + "/current/" + unit))
			want := unit == first && strings.Contains(groups, "robot:")
			if err != nil || strings.Contains(string(buf), "SupplementaryGroups=robot\n") != want {
				t.Fatalf("unexpected socket access on %s", unit)
			}
		}
	}
}

func TestMobileUpgradePreservesMacEnrollment(t *testing.T) {
	i, _ := fixture(t)
	pub := strings.Repeat("ab", 32)
	i.PilotKey = pub
	b := []byte("isolated fixture")
	for _, op := range []string{"install", "upgrade", "repair"} {
		if _, err := i.Apply(op, bytes.NewReader(b), digest(b)); err != nil {
			t.Fatal(err)
		}
		unit, err := os.ReadFile(i.path(Base + "/" + i.current() + "/" + second))
		if err != nil || !strings.Contains(string(unit), "Environment=FARM_PILOT_KEY="+pub+"\n") {
			t.Fatal(op)
		}
		i.PilotKey = "preserve"
	}
}
