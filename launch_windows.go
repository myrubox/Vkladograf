package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"
)

func winMsg(s string) {
	cap, _ := syscall.UTF16PtrFromString("Вкладограф")
	p, _ := syscall.UTF16PtrFromString(s)
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(p)), uintptr(unsafe.Pointer(cap)), 0x30)
}
func edgePath() string {
	for _, v := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
		if root := os.Getenv(v); root != "" {
			p := filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe")
			if st, e := os.Stat(p); e == nil && !st.IsDir() {
				return p
			}
		}
	}
	if p, e := exec.LookPath("msedge.exe"); e == nil {
		return p
	}
	return ""
}
func launchEdge(ep, dir, u string) error {
	cmd := exec.Command(ep, "--app="+u, "--user-data-dir="+filepath.Join(dir, "WindowProfile"), "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--disable-sync", "--disable-extensions", "--window-size=1180,850")
	if err := cmd.Start(); err != nil {
		return err
	}
	// Edge may hand off the URL to an existing browser process and exit immediately.
	go func() { _ = cmd.Wait() }()
	return nil
}
func main() {
	dir, err := os.UserConfigDir()
	if err != nil {
		winMsg("Не удалось найти папку пользователя Windows.")
		return
	}
	dir = filepath.Join(dir, "Vkladograf", "Universal") // Preserve existing local data.
	ep := edgePath()
	if ep == "" {
		winMsg("Не найден Microsoft Edge, который нужен для окна Вкладографа.")
		return
	}
	state := filepath.Join(dir, "window-session.txt")
	n, _ := syscall.UTF16PtrFromString("Local\\VkladografDesktop-Universal")
	h, _, e := syscall.NewLazyDLL("kernel32.dll").NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(n)))
	if h == 0 {
		winMsg("Не удалось запустить Вкладограф.")
		return
	}
	defer syscall.CloseHandle(syscall.Handle(h))
	if errors.Is(e, syscall.Errno(183)) {
		for i := 0; i < 6; i++ {
			b, err := os.ReadFile(state)
			u := string(b)
			if err == nil && probeLocal(u) {
				if err = launchEdge(ep, dir, u); err != nil {
					winMsg(fmt.Sprintf("Не удалось открыть окно: %v", err))
				}
				return
			}
			time.Sleep(250 * time.Millisecond)
		}
		winMsg("Другая копия Вкладографа ещё закрывается или запущена старая версия. Закрой её и открой этот файл заново.")
		return
	}
	defer os.Remove(state)
	err = serve(dir, func(u string) error {
		w := &store{path: state}
		if err := w.write([]byte(u)); err != nil {
			return err
		}
		return launchEdge(ep, dir, u)
	})
	if err != nil {
		winMsg(fmt.Sprintf("Не удалось открыть Вкладограф: %v", err))
	}
}
