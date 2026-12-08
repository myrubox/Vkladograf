package main

import (
	"fmt"
	"os"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: app data-dir")
		os.Exit(1)
	}
	if e := serve(os.Args[1], func(u string) error { fmt.Println(u); return nil }); e != nil {
		panic(e)
	}
}
