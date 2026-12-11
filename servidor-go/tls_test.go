package main

import (
	"crypto/tls"
	"testing"
)

// El HTTPS local negocia el intercambio de claves híbrido post-cuántico con un cliente que lo admite.
func TestTLSPostCuantico(t *testing.T) {
	cert, err := certificadoLocal(t.TempDir(), []string{"127.0.0.1"})
	if err != nil {
		t.Fatal(err)
	}
	ln, err := tls.Listen("tcp", "127.0.0.1:0", configTLS(cert))
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		if c, err := ln.Accept(); err == nil {
			_ = c.(*tls.Conn).Handshake()
			c.Close()
		}
	}()

	conn, err := tls.Dial("tcp", ln.Addr().String(), &tls.Config{InsecureSkipVerify: true})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	estado := conn.ConnectionState()
	if estado.Version != tls.VersionTLS13 {
		t.Fatalf("versión TLS %x, se esperaba 1.3", estado.Version)
	}
	if estado.CurveID != tls.X25519MLKEM768 {
		t.Fatalf("intercambio de claves %v, se esperaba X25519MLKEM768", estado.CurveID)
	}
}

// Un cliente que no admite ML-KEM sigue pudiendo entrar (con X25519).
func TestTLSRespaldoClasico(t *testing.T) {
	cert, err := certificadoLocal(t.TempDir(), []string{"127.0.0.1"})
	if err != nil {
		t.Fatal(err)
	}
	ln, err := tls.Listen("tcp", "127.0.0.1:0", configTLS(cert))
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		if c, err := ln.Accept(); err == nil {
			_ = c.(*tls.Conn).Handshake()
			c.Close()
		}
	}()
	conn, err := tls.Dial("tcp", ln.Addr().String(), &tls.Config{InsecureSkipVerify: true, CurvePreferences: []tls.CurveID{tls.X25519}})
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
}
