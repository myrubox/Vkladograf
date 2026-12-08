package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

//go:embed web/*
var assets embed.FS

const stateLimit = 2 << 20

var empty = []byte(`{"version":2,"active":"","deposits":[],"c":[]}`)
var cbrClient = &http.Client{Timeout: 9 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
	if len(via) > 3 || r.URL.Scheme != "https" || (r.URL.Hostname() != "www.cbr.ru" && r.URL.Hostname() != "cbr.ru") {
		return fmt.Errorf("неожиданный адрес источника")
	}
	return nil
}}
var cbrPages = [2]string{"https://www.cbr.ru/hd_base/keyrate/", "https://www.cbr.ru/statistics/avgprocstav/"}

type point struct {
	Date  string  `json:"date"`
	Value float64 `json:"value"`
}
type marketData struct {
	Key   *point `json:"key"`
	Bench *point `json:"bench"`
}

var tr = regexp.MustCompile(`(?is)<tr\b[^>]*>\s*<td\b[^>]*>(.*?)</td>\s*<td\b[^>]*>(.*?)</td>`)
var tags = regexp.MustCompile(`<[^>]*>`)
var keyDate = regexp.MustCompile(`^\d{2}\.\d{2}\.\d{4}$`)
var benchDate = regexp.MustCompile(`^(III|II|I)\.\d{2}\.\d{4}$`)

func parsePoint(page []byte, key bool) (*point, error) {
	for _, m := range tr.FindAllStringSubmatch(string(page), -1) {
		s := func(i int) string { return strings.TrimSpace(html.UnescapeString(tags.ReplaceAllString(m[i], ""))) }
		date := s(1)
		re := benchDate
		if key {
			re = keyDate
		}
		if !re.MatchString(date) {
			continue
		}
		if key {
			if _, err := time.Parse("02.01.2006", date); err != nil {
				continue
			}
		}
		val, err := strconv.ParseFloat(strings.ReplaceAll(s(2), ",", "."), 64)
		if err != nil || !(val >= 0 && val < 100) {
			continue
		}
		return &point{date, val}, nil
	}
	return nil, fmt.Errorf("страница ЦБ не вернула ожидаемую таблицу")
}
func cbrFetch(ctx context.Context, index int) (*point, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", cbrPages[index], nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "text/html")
	req.Header.Set("User-Agent", "Vkladograf/2.0 (desktop; on-demand rate lookup)")
	res, err := cbrClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("ЦБ: HTTP %d", res.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	return parsePoint(b, index == 0)
}

type store struct {
	mu   sync.Mutex
	path string
	seed []byte
}

func (s *store) read() ([]byte, error) {
	b, e := os.ReadFile(s.path)
	if os.IsNotExist(e) {
		return s.seed, nil
	}
	return b, e
}
func etag(b []byte) string { return fmt.Sprintf(`"%x"`, sha256.Sum256(b)) }
func (s *store) write(b []byte) error {
	if e := os.MkdirAll(filepath.Dir(s.path), 0700); e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(s.path), ".saving-")
	if e != nil {
		return e
	}
	name := f.Name()
	defer os.Remove(name)
	_, e = f.Write(b)
	if e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e == nil {
		e = ce
	}
	if e != nil {
		return e
	}
	return os.Rename(name, s.path)
}
func handler(host, token string, s *store, last *atomic.Int64, stop func()) http.Handler {
	prefix := "/" + token + "/"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || !strings.HasPrefix(r.URL.Path, prefix) {
			http.NotFound(w, r)
			return
		}
		origin := r.Header.Get("Origin")
		if (origin != "" && origin != "http://"+host) || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			http.Error(w, "Forbidden", 403)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		last.Store(time.Now().Unix())
		path := strings.TrimPrefix(r.URL.Path, prefix)
		if path == "api/state" {
			s.mu.Lock()
			defer s.mu.Unlock()
			b, e := s.read()
			if e != nil {
				http.Error(w, "Не удалось открыть хранилище", 500)
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("ETag", etag(b))
			w.Header().Set("X-Vkladograf-App", "Vkladograf")
			if r.Method == "GET" {
				w.Write(b)
				return
			}
			if r.Method != "PUT" {
				http.Error(w, "Method Not Allowed", 405)
				return
			}
			if r.Header.Get("If-Match") != etag(b) {
				http.Error(w, "Записи изменились в другом окне. Скачай резервную копию, затем открой приложение заново.", 409)
				return
			}
			next, err := io.ReadAll(http.MaxBytesReader(w, r.Body, stateLimit))
			var v struct {
				Version  int               `json:"version"`
				Deposits []json.RawMessage `json:"deposits"`
				C        []json.RawMessage `json:"c"`
			}
			if err != nil || json.Unmarshal(next, &v) != nil || v.Version != 2 || v.Deposits == nil || v.C == nil || len(v.Deposits) > 50 || len(v.C) > 50 {
				http.Error(w, "Некорректные данные", 400)
				return
			}
			if e = s.write(next); e != nil {
				http.Error(w, "Не удалось записать файл. Проверь доступ к папке приложения.", 500)
				return
			}
			w.Header().Set("ETag", etag(next))
			w.WriteHeader(204)
			return
		}
		if path == "api/market" && r.Method == "GET" {
			var v marketData
			var wg sync.WaitGroup
			wg.Add(2)
			go func() { defer wg.Done(); v.Key, _ = cbrFetch(r.Context(), 0) }()
			go func() { defer wg.Done(); v.Bench, _ = cbrFetch(r.Context(), 1) }()
			wg.Wait()
			freshKey, freshBench := v.Key != nil, v.Bench != nil
			s.mu.Lock()
			cache := &store{path: filepath.Join(filepath.Dir(s.path), "public-cbr.json"), seed: []byte("{}")}
			prior, e := cache.read()
			if e == nil {
				var old marketData
				if json.Unmarshal(prior, &old) == nil {
					if v.Key == nil {
						v.Key = old.Key
					}
					if v.Bench == nil {
						v.Bench = old.Bench
					}
				}
			}
			if freshKey || freshBench {
				if body, err := json.Marshal(v); err == nil {
					_ = cache.write(body)
				}
			}
			s.mu.Unlock()
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			json.NewEncoder(w).Encode(struct {
				marketData
				FreshKey   bool `json:"freshKey"`
				FreshBench bool `json:"freshBench"`
			}{v, freshKey, freshBench})
			return
		}
		if path == "api/ping" && r.Method == "GET" {
			w.Header().Set("X-Vkladograf-App", "Vkladograf")
			w.WriteHeader(204)
			return
		}
		if path == "api/quit" && r.Method == "POST" {
			w.WriteHeader(204)
			go stop()
			return
		}
		if r.Method != "GET" {
			http.Error(w, "Method Not Allowed", 405)
			return
		}
		if path == "" {
			path = "index.html"
		}
		mimes := map[string]string{"index.html": "text/html; charset=utf-8", "icon.svg": "image/svg+xml", "engine.js": "text/javascript; charset=utf-8", "model.js": "text/javascript; charset=utf-8", "app.js": "text/javascript; charset=utf-8"}
		mime := mimes[path]
		if mime == "" {
			http.NotFound(w, r)
			return
		}
		b, e := assets.ReadFile("web/" + path)
		if e != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", mime)
		w.Write(b)
	})
}

var sessionURL = regexp.MustCompile(`^http://127[.]0[.]0[.]1:[0-9]{1,5}/[a-f0-9]{48}/$`)

func probeLocal(u string) bool {
	if !sessionURL.MatchString(u) {
		return false
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return false
	}
	port, err := strconv.Atoi(parsed.Port())
	if err != nil || port < 1 || port > 65535 {
		return false
	}
	transport := &http.Transport{DisableKeepAlives: true}
	client := &http.Client{Transport: transport, Timeout: 500 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	r, err := client.Get(u + "api/ping")
	if err != nil {
		return false
	}
	defer r.Body.Close()
	return r.StatusCode == http.StatusNoContent && r.Header.Get("X-Vkladograf-App") == "Vkladograf"
}
func serve(dir string, open func(string) error) error {
	s := &store{path: filepath.Join(dir, "portfolio.json"), seed: empty}
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		return e
	}
	host := l.Addr().String()
	b := make([]byte, 24)
	if _, e = rand.Read(b); e != nil {
		l.Close()
		return e
	}
	token := hex.EncodeToString(b)
	var last atomic.Int64
	last.Store(time.Now().Unix())
	done := make(chan struct{})
	var once sync.Once
	stop := func() { once.Do(func() { close(done) }) }
	srv := &http.Server{Handler: handler(host, token, s, &last, stop), ReadHeaderTimeout: 4 * time.Second, ReadTimeout: 12 * time.Second, WriteTimeout: 16 * time.Second, IdleTimeout: 30 * time.Second}
	served := make(chan error, 1)
	go func() { served <- srv.Serve(l) }()
	u := "http://" + host + "/" + token + "/"
	if !probeLocal(u) {
		srv.Close()
		return fmt.Errorf("локальное окно не получило ответ от приложения")
	}
	if e = open(u); e != nil {
		srv.Close()
		return e
	}
	tick := time.NewTicker(20 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-done:
		case e := <-served:
			return e
		case <-tick.C:
			if time.Now().Unix()-last.Load() < 900 {
				continue
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return srv.Shutdown(ctx)
	}
}
