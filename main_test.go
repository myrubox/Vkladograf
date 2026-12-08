package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestCBRParsing(t *testing.T) {
	for _, tc := range []struct {
		html  string
		key   bool
		date  string
		value float64
	}{
		{"<table><tr><th>time</th><th>pct</th></tr><tr><td>08.12.2026</td><td>14,00</td></tr><tr><td>07.12.2026</td><td>14,50</td></tr></table>", true, "08.12.2026", 14},
		{"<tr><td>III.11.2026</td><td>&nbsp;13,3250&nbsp;</td></tr>", false, "III.11.2026", 13.325},
	} {
		got, err := parsePoint([]byte(tc.html), tc.key)
		if err != nil || got.Date != tc.date || got.Value != tc.value {
			t.Fatalf("%#v %v", got, err)
		}
	}
	if _, e := parsePoint([]byte("<tr><td>30.02.2026</td><td>14</td></tr>"), true); e == nil {
		t.Fatal("invalid date accepted")
	}
	if _, e := parsePoint([]byte("Access denied"), true); e == nil {
		t.Fatal("non-data accepted")
	}
}
func TestStorageAPI(t *testing.T) {
	s := &store{path: filepath.Join(t.TempDir(), "state.json"), seed: empty}
	var last atomic.Int64
	h := handler("127.0.0.1:1234", "token", s, &last, func() {})
	hit := func(method, path, body, rev, origin string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://127.0.0.1:1234/"+path, strings.NewReader(body))
		r.Header.Set("If-Match", rev)
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	g := hit("GET", "token/api/state", "", "", "")
	if g.Code != 200 || g.Body.String() != string(empty) {
		t.Fatal(g)
	}
	rev := g.Header().Get("ETag")
	body := `{"version":2,"deposits":[],"c":[],"active":"","quoteDate":"2027-02-01"}`
	if a := hit("GET", "wrong/api/state", "", "", ""); a.Code != 404 {
		t.Fatal(a)
	}
	if a := hit("PUT", "token/api/state", body, rev, "https://external.example"); a.Code != 403 {
		t.Fatal(a)
	}
	if a := hit("PUT", "token/api/state", "{}", rev, ""); a.Code != 400 {
		t.Fatal(a)
	}
	first := hit("PUT", "token/api/state", body, rev, "")
	if first.Code != 204 {
		t.Fatal(first)
	}
	if a := hit("PUT", "token/api/state", body, rev, ""); a.Code != 409 {
		t.Fatal(a)
	}
	body2 := strings.ReplaceAll(body, "2027-02-01", "2027-02-02")
	if a := hit("PUT", "token/api/state", body2, first.Header().Get("ETag"), ""); a.Code != 204 {
		t.Fatal(a)
	}
	reopened := &store{path: s.path, seed: empty}
	if data, e := reopened.read(); e != nil || string(data) != body2 {
		t.Fatalf("%q %v", data, e)
	}
}
func TestLiveCBR(t *testing.T) {
	if os.Getenv("TEST_CBR_LIVE") == "" {
		t.Skip("opt in")
	}
	for i := 0; i < 2; i++ {
		p, e := cbrFetch(context.Background(), i)
		if e != nil {
			t.Error(e)
			continue
		}
		t.Logf("%s %.4f", p.Date, p.Value)
	}
}

func TestServerKeepsRunningAfterLauncherReturns(t *testing.T) {
	dir := t.TempDir()
	ready := make(chan string, 1)
	done := make(chan error, 1)
	go func() { done <- serve(dir, func(u string) error { ready <- u; return nil }) }()
	var u string
	select {
	case u = <-ready:
	case err := <-done:
		t.Fatalf("startup: %v", err)
	case <-time.After(2 * time.Second):
		t.Fatal("no launcher URL")
	}
	time.Sleep(30 * time.Millisecond)
	if !probeLocal(u) || probeLocal("https://example.com/") {
		t.Fatal("local session validation")
	}
	client := &http.Client{Timeout: time.Second}
	r, err := client.Get(u)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 200 {
		t.Fatal(r.StatusCode)
	}
	r, err = client.Post(u+"api/quit", "application/octet-stream", nil)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("server did not stop")
	}
	if probeLocal(u) {
		t.Fatal("session should be stale")
	}
}
